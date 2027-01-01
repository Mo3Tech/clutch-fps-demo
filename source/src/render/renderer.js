// Frame pipeline: shadow map -> HDR scene with MSAA -> soft effects (smoke) at half size -> bloom -> tone-mapped output.
import * as THREE from 'three';
import { shared, makeNoise3 } from './lighting.js';

const SKY = `
  vec3 skyColor( vec3 d ) { float t = max( d.y, 0.0 ), h = pow( 1.0 - t, 3.2 ); return vec3( 0.42 + 0.62 * h, 0.66 + 0.46 * h, 1.12 + 0.10 * h ) * vec3( 0.86, 0.9, 1.0 ); }`;
const FS_VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

export const QUALITY = {
  low: { shadow: 2048, samples: 0, scale: 0.8, aniso: 2, bloom: true }, medium: { shadow: 3072, samples: 2, scale: 1, aniso: 4, bloom: true }, high: { shadow: 4096, samples: 4, scale: 1, aniso: 8, bloom: true }
};

export class Renderer {
  constructor(canvas, quality = 'high') {
    this.q = { ...QUALITY[quality] };
    const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.info.autoReset = false; r.setPixelRatio(1); r.autoClear = false;
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(73.74, 16 / 9, 2, 9000); this.camera.rotation.order = 'YXZ'; this.scene.add(this.camera);
    shared.noise3.value = makeNoise3();
    this.sun = new THREE.DirectionalLight(new THREE.Color(1, 0.9, 0.74), 10); this.scene.add(this.sun, this.sun.target);
    this.fx = new THREE.Scene();                                       // half-size soft pass, filled by effects.js
    this.look = { exposure: 0.62, flash: 0, hurt: 0, dead: 0, scope: 0, vignette: 0.28 };
    this._sky(); this._post(); this.setSize(canvas.clientWidth || innerWidth, canvas.clientHeight || innerHeight);
  }

  setSun(dir) {
    const d = new THREE.Vector3(...dir), L = this.sun, s = L.shadow; shared.sunDir.value.copy(d); this.skyMat.uniforms.uSun.value.copy(d);
    L.position.copy(d).multiplyScalar(4000); L.target.position.set(0, 0, 0); L.castShadow = true; s.mapSize.set(this.q.shadow, this.q.shadow); s.radius = 1.6; s.bias = -0.00025; s.normalBias = 1.1;
    const v = new THREE.Matrix4().lookAt(L.position, L.target.position, new THREE.Vector3(0, 1, 0)).invert(), b = new THREE.Box3(), p = new THREE.Vector3();
    for (const x of [-1920, 1920]) for (const y of [-100, 330]) for (const z of [-2000, 2000]) b.expandByPoint(p.set(x, y, z).applyMatrix4(v));
    const c = s.camera; c.left = b.min.x; c.right = b.max.x; c.bottom = b.min.y; c.top = b.max.y; c.near = 500; c.far = 7500; c.updateProjectionMatrix(); L.updateMatrixWorld(); L.target.updateMatrixWorld();
  }

  _sky() {
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: true, uniforms: { uSun: { value: new THREE.Vector3(0, 1, 0) }, uNoise3: shared.noise3, uTime: shared.time, uEnv: { value: 0 } },
      vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4( mat3( modelViewMatrix ) ) * vec4( position, 1.0 ); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform vec3 uSun; uniform highp sampler3D uNoise3; uniform float uTime, uEnv; ${SKY}
        float cl( vec2 p ) { vec3 q = vec3( p, uTime * 0.0006 ); return texture( uNoise3, q * 0.5 ).r * 0.5 + texture( uNoise3, q * 1.3 + 0.3 ).r * 0.27 + texture( uNoise3, q * 3.1 ).g * 0.14 + texture( uNoise3, q * 7.3 ).g * 0.09; }
        void main() { vec3 d = normalize( vD ); vec3 c = skyColor( d ); float s = max( dot( d, uSun ), 0.0 );
          c += vec3( 1.0, 0.78, 0.5 ) * ( pow( s, 24.0 ) * 0.35 + pow( s, 400.0 ) * 1.6 );
          if ( d.y > 0.02 ) { vec2 p = d.xz / ( d.y + 0.16 ) * 0.62; float n = cl( p ), m = smoothstep( 0.50, 0.72, n ), l = cl( p + uSun.xz * 0.05 ); vec3 w = mix( vec3( 1.55, 1.48, 1.4 ), vec3( 0.78, 0.86, 1.0 ), smoothstep( 0.0, 0.16, l - 0.50 ) * 0.6 ); c = mix( c, w, m * 0.85 * smoothstep( 0.02, 0.20, d.y ) ); }
          if ( uEnv > 0.5 ) { c = mix( c, vec3( 0.78, 0.6, 0.42 ), smoothstep( 0.04, -0.08, d.y ) ); } else c += vec3( 60.0, 50.0, 36.0 ) * smoothstep( 0.99988, 0.99995, s );
          gl_FragColor = vec4( c, 1.0 ); }`
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), this.skyMat); this.sky.frustumCulled = false; this.sky.renderOrder = 50; this.scene.add(this.sky);
  }
  makeEnvironment() { // blurred sky for reflections only (diffuse light is baked)
    const p = new THREE.PMREMGenerator(this.r), s = new THREE.Scene(), m = this.skyMat.clone(); m.uniforms.uSun = this.skyMat.uniforms.uSun; m.uniforms.uNoise3 = shared.noise3; m.uniforms.uTime = shared.time; m.uniforms.uEnv = { value: 1 };
    const q = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), m); q.frustumCulled = false; s.add(q); this.scene.environment = p.fromScene(s, 0, 0.1, 100).texture; p.dispose();
  }

  _post() {
    this.tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))); this.tri.frustumCulled = false; this.postScene = new THREE.Scene(); this.postScene.add(this.tri); this.postCam = new THREE.Camera();
    const M = (frag, u) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    this.mDown = M(`varying vec2 vUv; uniform sampler2D tex; uniform vec2 px; uniform float first;
      vec3 s( float x, float y ) { return texture2D( tex, vUv + px * vec2( x, y ) ).rgb; }
      void main() { vec3 a = s( -1., -1. ), b = s( 1., -1. ), c = s( -1., 1. ), d = s( 1., 1. ); vec3 r = s( 0., 0. ) * 0.25 + ( a + b + c + d ) * 0.125 + ( s( -2., 0. ) + s( 2., 0. ) + s( 0., -2. ) + s( 0., 2. ) ) * 0.0625;
        if ( first > 0.5 ) { r = min( r, vec3( 24.0 ) ); float l = max( r.r, max( r.g, r.b ) ); r *= smoothstep( 1.5, 5.0, l ); } gl_FragColor = vec4( r, 1.0 ); }`, { tex: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.mUp = M(`varying vec2 vUv; uniform sampler2D tex, add; uniform vec2 px;
      void main() { vec3 r = vec3( 0.0 ); for ( int y = -1; y <= 1; y ++ ) for ( int x = -1; x <= 1; x ++ ) r += texture2D( tex, vUv + px * vec2( x, y ) ).rgb * ( x == 0 ? 2.0 : 1.0 ) * ( y == 0 ? 2.0 : 1.0 ); gl_FragColor = vec4( texture2D( add, vUv ).rgb + r / 16.0 * 0.85, 1.0 ); }`, { tex: { value: null }, add: { value: null }, px: { value: new THREE.Vector2() } });
    this.mFinal = M(`varying vec2 vUv; uniform sampler2D tScene, tBloom, tFx; uniform vec2 px; uniform float exposure, flash, hurt, dead, vignette, time, hasFx; uniform vec3 flashTint;
      vec3 aces( vec3 v ) { v = mat3( 0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777 ) * v; vec3 a = v * ( v + 0.0245786 ) - 0.000090537, b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081; return clamp( mat3( 1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602 ) * ( a / b ), 0.0, 1.0 ); }
      float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) + time ) * 43758.5453 ); }
      void main() {
        vec3 c = texture2D( tScene, vUv ).rgb;
        // light sharpening, done on tonemapped-ish values so bright edges do not ring
        vec3 n = texture2D( tScene, vUv + vec2( 0., px.y ) ).rgb, s = texture2D( tScene, vUv - vec2( 0., px.y ) ).rgb, e = texture2D( tScene, vUv + vec2( px.x, 0. ) ).rgb, w = texture2D( tScene, vUv - vec2( px.x, 0. ) ).rgb;
        vec3 k = c / ( 1.0 + c ), b4 = ( n / ( 1.0 + n ) + s / ( 1.0 + s ) + e / ( 1.0 + e ) + w / ( 1.0 + w ) ) * 0.25; k = clamp( k + ( k - b4 ) * 0.35, 0.0, 0.985 ); c = k / ( 1.0 - k );
        if ( hasFx > 0.5 ) { vec4 f = texture2D( tFx, vUv ); c = c * ( 1.0 - f.a ) + f.rgb; }
        c += texture2D( tBloom, vUv ).rgb * 0.055;
        c *= exposure; vec2 q = vUv - 0.5; c *= 1.0 - vignette * dot( q, q ) * 1.7;
        c = aces( c * 1.55 );
        float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); c = mix( vec3( l ), c, 1.10 - dead * 0.75 );
        c = mix( c, c * vec3( 1.03, 1.0, 0.955 ), 0.6 );
        c = mix( c, vec3( 0.55, 0.02, 0.0 ), hurt * smoothstep( 0.12, 0.62, dot( q, q ) * 1.6 ) * 0.7 );
        c = pow( max( c, 0.0 ), vec3( 1.0 / 2.2 ) ); c = mix( c, flashTint, flash ); c += ( hash( gl_FragCoord.xy ) - 0.5 ) / 255.0 * 1.5;
        gl_FragColor = vec4( c, 1.0 ); }`, { tScene: { value: null }, tBloom: { value: null }, tFx: { value: null }, px: { value: new THREE.Vector2() }, exposure: { value: 1 }, flash: { value: 0 }, flashTint: { value: new THREE.Vector3(1, 1, 1) }, hurt: { value: 0 }, dead: { value: 0 }, vignette: { value: 0.3 }, time: { value: 0 }, hasFx: { value: 0 } });
  }

  setSize(w, h) {
    this.w = w; this.h = h; const s = this.q.scale, W = Math.max(64, Math.round(w * s)), H = Math.max(64, Math.round(h * s)); this.r.setSize(w, h, false); for (const k of ['rt', 'rtFx']) this[k]?.dispose(); for (const b of this.bloom || []) b.dispose();
    const hf = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false };
    this.rt = new THREE.WebGLRenderTarget(W, H, { ...hf, samples: this.q.samples, depthBuffer: true, depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType) }); this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    this.rtFx = new THREE.WebGLRenderTarget(W >> 1, H >> 1, { ...hf, depthBuffer: false }); this.bloom = [];
    for (let i = 1; i <= 5; i++) this.bloom.push(new THREE.WebGLRenderTarget(Math.max(4, W >> i), Math.max(4, H >> i), { ...hf, depthBuffer: false })); this.bloomUp = this.bloom.slice(0, 4).map(b => new THREE.WebGLRenderTarget(b.width, b.height, { ...hf, depthBuffer: false }));
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); const vm = new THREE.PerspectiveCamera(50, w / h, 0.5, 300); vm.updateProjectionMatrix(); shared.vmProj.value.copy(vm.projectionMatrix);
  }
  _pass(mat, target) { this.tri.material = mat; this.r.setRenderTarget(target); this.r.render(this.postScene, this.postCam); }

  render(dt) {
    const r = this.r, L = this.look; shared.time.value += dt; r.info.reset(); this.sky.position.copy(this.camera.position);
    r.setRenderTarget(this.rt); r.clear(true, true, false); r.render(this.scene, this.camera);
    const fx = this.fx.children.some(c => c.visible); if (fx) { r.setRenderTarget(this.rtFx); r.setClearColor(0x000000, 0); r.clear(true, false, false); r.render(this.fx, this.camera); }
    const d = this.mDown.uniforms; let src = this.rt; for (let i = 0; i < this.bloom.length; i++) { d.tex.value = src.texture; d.px.value.set(1 / src.width, 1 / src.height); d.first.value = i === 0 ? 1 : 0; this._pass(this.mDown, this.bloom[i]); src = this.bloom[i]; }
    for (let i = this.bloomUp.length - 1; i >= 0; i--) { const u = this.mUp.uniforms; u.tex.value = src.texture; u.px.value.set(1 / src.width, 1 / src.height); u.add.value = this.bloom[i].texture; this._pass(this.mUp, this.bloomUp[i]); src = this.bloomUp[i]; }
    const f = this.mFinal.uniforms; f.tScene.value = this.rt.texture; f.tBloom.value = this.bloomUp[0].texture; f.tFx.value = this.rtFx.texture; f.hasFx.value = fx ? 1 : 0; f.px.value.set(1 / this.rt.width, 1 / this.rt.height); f.exposure.value = L.exposure; f.flash.value = L.flash; f.hurt.value = L.hurt; f.dead.value = L.dead; f.vignette.value = L.vignette; f.time.value = (shared.time.value * 7.13) % 50;
    this._pass(this.mFinal, null);
  }
}
