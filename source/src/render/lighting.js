// Shader patches that feed baked light into MeshStandardMaterial:
//   static world  -> lightmap            props/scenery -> light stored per vertex
//   moving things -> ambient cubes sampled from a probe texture by world position
import * as THREE from 'three';
import { patchMaterial, inject } from './patch.js';
import { LM_SCALE, PROBE_N } from '../sim/atlas.js';

export const shared = {
  probeTex: { value: null }, noise3: { value: null }, time: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) },
  vmProj: { value: new THREE.Matrix4() }
};

// Tiling 3D value noise (two octaves baked into R and G).
export function makeNoise3() {
  const N = 32, d = new Uint8Array(N * N * N * 2); let a = 1234567;
  const r = () => { a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff; return a / 0x7fffffff; };
  const grid = k => { const g = new Float32Array(k * k * k); for (let i = 0; i < g.length; i++) g[i] = r(); return (x, y, z) => { const fx = x * k / N, fy = y * k / N, fz = z * k / N, x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz), s = t => t * t * (3 - 2 * t), u = s(fx - x0), v = s(fy - y0), w = s(fz - z0), q = (i, j, l) => g[((z0 + l) % k) * k * k + ((y0 + j) % k) * k + (x0 + i) % k], m = (p, e, t) => p + (e - p) * t; return m(m(m(q(0, 0, 0), q(1, 0, 0), u), m(q(0, 1, 0), q(1, 1, 0), u), v), m(m(q(0, 0, 1), q(1, 0, 1), u), m(q(0, 1, 1), q(1, 1, 1), u), v), w); }; };
  const g1 = grid(4), g2 = grid(8), g3 = grid(16), h1 = grid(8), h2 = grid(16);
  for (let z = 0, i = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { d[i++] = 255 * (g1(x, y, z) * 0.55 + g2(x, y, z) * 0.3 + g3(x, y, z) * 0.15); d[i++] = 255 * (h1(x, y, z) * 0.6 + h2(x, y, z) * 0.4); }
  const t = new THREE.Data3DTexture(d, N, N, N); t.format = THREE.RGFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}

const SPEC = occ => `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
  radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * ${occ};
#endif`;

// kind: 'lightmap' | 'vertex'. o: { gain, layer2, soft, wall, nr (packed normal+roughness) }
export function staticLight(mat, kind, o = {}) {
  const key = `static-${kind}-${o.nr ? 1 : 0}${o.layer2 ? 1 : 0}${o.soft ? 1 : 0}${o.cloth ? 1 : 0}${o.grime ? 1 : 0}${o.sway ? 1 : 0}${o.tint ? 1 : 0}`;
  return patchMaterial(mat, key, s => {
    s.uniforms.uNoise3 = shared.noise3; s.uniforms.uGain = { value: new THREE.Vector3(...(o.gain || [1, 1, 1])) }; s.uniforms.uTime = shared.time; s.uniforms.uSunDir = shared.sunDir;
    if (o.layer2) { s.uniforms.uMap2 = { value: o.layer2.map }; s.uniforms.uNr2 = { value: o.layer2.nr }; s.uniforms.uGain2 = { value: new THREE.Vector3(...o.layer2.gain) }; s.uniforms.uScale2 = { value: o.layer2.scale }; }
    s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>
      varying vec3 vWorld; uniform float uTime;
      ${kind === 'lightmap' ? 'attribute float aBase; varying float vBase;' : 'attribute vec3 aLight; varying vec3 vLight;'}
      ${o.tint ? 'attribute vec3 aTint; varying vec3 vTint;' : ''}`);
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
      ${o.sway ? 'float swp = sin(uTime * 1.3 + position.x * 0.01) * 0.6 + sin(uTime * 2.9 + position.z * 0.03) * 0.4; transformed.x += swp * uv.x * 3.5; transformed.y += sin(uTime * 2.1 + position.x * 0.05) * uv.x * 1.2;' : ''}
      vWorld = transformed;
      ${kind === 'lightmap' ? 'vBase = aBase;' : 'vLight = aLight;'} ${o.tint ? 'vTint = aTint;' : ''}`);
    let f = inject(s.fragmentShader, '#include <common>', `#include <common>
      varying vec3 vWorld; uniform sampler3D uNoise3; uniform vec3 uGain, uSunDir;
      ${kind === 'lightmap' ? 'varying float vBase;' : 'varying vec3 vLight;'} ${o.tint ? 'varying vec3 vTint;' : ''}
      ${o.layer2 ? 'uniform sampler2D uMap2, uNr2; uniform vec3 uGain2; uniform float uScale2;' : ''}
      vec3 gBaked; vec4 gNr; float gMask = 0.0;`);
    f = inject(f, '#include <map_fragment>', `#include <map_fragment>
      vec2 nz = texture( uNoise3, vWorld * 0.0042 ).rg, nz2 = texture( uNoise3, vWorld * 0.021 ).rg;
      ${o.soft ? 'diffuseColor.rgb = mix( diffuseColor.rgb, texture2D( map, vMapUv * 0.37 + 0.31 ).rgb, 0.25 + 0.5 * nz2.r );' : ''}
      diffuseColor.rgb *= uGain ${o.tint ? '* vTint' : ''};
      ${o.layer2 ? `
        float hb2 = vWorld.y - vBase, m2 = nz.r * 0.75 + nz2.g * 0.38 + 0.20 * exp( - max( hb2, 0.0 ) / 46.0 );
        gMask = smoothstep( 0.690, 0.712, m2 ); float rim = smoothstep( 0.655, 0.70, m2 ) * ( 1.0 - gMask );
        vec2 uv2 = vMapUv * uScale2; diffuseColor.rgb = mix( diffuseColor.rgb * ( 1.0 - 0.30 * rim ), texture2D( uMap2, uv2 ).rgb * uGain2 * ( 0.72 + 0.28 * smoothstep( 0.712, 0.77, m2 ) ), gMask );` : ''}
      diffuseColor.rgb *= ( 0.80 + 0.42 * nz.r ) * ( 0.93 + 0.14 * nz2.g );
      ${o.grime && kind === 'lightmap' ? `float hb = vWorld.y - vBase; float gr = smoothstep( 52.0, 0.0, hb + ( nz2.r - 0.5 ) * 56.0 ); diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.60, 0.52, 0.43 ), gr * 0.72 );` : ''}`);
    if (o.nr) {
      f = inject(f, '#include <roughnessmap_fragment>', `gNr = texture2D( normalMap, vNormalMapUv );
        ${o.layer2 ? 'gNr = mix( gNr, texture2D( uNr2, vNormalMapUv * uScale2 ), gMask );' : ''}
        float roughnessFactor = clamp( roughness * ( 0.25 + 0.75 * gNr.b ), 0.06, 1.0 );`);
      f = inject(f, '#include <normal_fragment_maps>', `vec2 nxy = ( gNr.xy * 2.0 - 1.0 ) * normalScale; normal = normalize( tbn * vec3( nxy, sqrt( saturate( 1.0 - dot( nxy, nxy ) ) ) ) );`);
    }
    f = inject(f, '#include <lights_fragment_maps>', `
      ${kind === 'lightmap' ? 'gBaked = texture2D( lightMap, vLightMapUv ).rgb;' : 'gBaked = vLight;'} gBaked *= gBaked * ${LM_SCALE.toFixed(1)};
      #if defined( RE_IndirectDiffuse )
        irradiance += gBaked * PI;
      #endif
      ${o.cloth ? 'irradiance += directionalLights[0].color * 0.42 * saturate( - dot( geometryNormal, directionalLights[0].direction ) );' : ''}
      float occ = saturate( dot( gBaked, vec3( 0.42 ) ) * 1.5 );
      ${SPEC('occ')}`);
    s.fragmentShader = f;
  });
}

// For anything that moves. vm = first-person view model: own projection, squeezed into the front of the depth range.
export function probeLight(mat, { vm = false, rim = 0 } = {}) {
  return patchMaterial(mat, `probe-${vm ? 1 : 0}-${rim ? 1 : 0}`, s => {
    s.uniforms.uProbe = shared.probeTex; if (vm) s.uniforms.uVmProj = shared.vmProj;
    s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>\nvarying vec3 vProbeW; ${vm ? 'uniform mat4 uVmProj;' : ''}`);
    s.vertexShader = inject(s.vertexShader, '#include <project_vertex>', `#include <project_vertex>
      { vec4 pw = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        pw = instanceMatrix * pw;
      #endif
      vProbeW = ( modelMatrix * pw ).xyz; }
      ${vm ? 'gl_Position = uVmProj * mvPosition; gl_Position.z = - gl_Position.w + ( gl_Position.z + gl_Position.w ) * 0.04;' : ''}`);
    let f = inject(s.fragmentShader, '#include <common>', `#include <common>
      varying vec3 vProbeW; uniform highp sampler2DArray uProbe;
      vec3 probeFace( vec2 uv, float face, float h ) { vec3 a = texture( uProbe, vec3( uv, face ) ).rgb, b = texture( uProbe, vec3( uv, face + 6.0 ) ).rgb; a = mix( a, b, h ); return a * a * ${LM_SCALE.toFixed(1)}; }
      vec3 probeAmbient( vec3 n ) {
        vec2 uv = ( vProbeW.xz + 2048.0 ) / 4096.0; float fy = texture( uProbe, vec3( uv, 0.0 ) ).a * 512.0 - 256.0, h = saturate( ( vProbeW.y - fy - 34.0 ) / 70.0 ); vec3 q = n * n;
        return q.x * probeFace( uv, n.x > 0.0 ? 0.0 : 1.0, h ) + q.y * probeFace( uv, n.y > 0.0 ? 2.0 : 3.0, h ) + q.z * probeFace( uv, n.z > 0.0 ? 4.0 : 5.0, h );
      }`);
    f = inject(f, '#include <lights_fragment_maps>', `
      vec3 wn = normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz ), gBaked = probeAmbient( wn );
      #if defined( RE_IndirectDiffuse )
        irradiance += gBaked * PI;
      #endif
      float occ = saturate( dot( gBaked, vec3( 0.42 ) ) * 1.6 );
      ${SPEC('occ')}`);
    s.fragmentShader = f;
  });
}

// Probe data -> 2D array texture: 6 cube faces at two heights. Cells inside walls borrow from their neighbours.
export function makeProbeTexture(cols, probes) {
  const N = PROBE_N, d = new Uint8Array(N * N * 12 * 4), ok = new Uint8Array(N * N); let p = 0;
  for (let c = 0; c < N * N; c++) { if (cols[c] > 9e5) continue; ok[c] = 1; for (let h = 0; h < 2; h++, p += 18) for (let f = 0; f < 6; f++) { const o = ((h * 6 + f) * N * N + c) * 4; d[o] = probes[p + f * 3]; d[o + 1] = probes[p + f * 3 + 1]; d[o + 2] = probes[p + f * 3 + 2]; d[o + 3] = (cols[c] + 256) / 2; } }
  for (let it = 0; it < 6; it++) { const add = []; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const c = j * N + i; if (ok[c]) continue; const src = []; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < N && y < N && ok[y * N + x]) src.push(y * N + x); } if (src.length) add.push([c, src]); } for (const [c, src] of add) { for (let l = 0; l < 12; l++) for (let k = 0; k < 4; k++) { let v = 0; for (const q of src) v += d[(l * N * N + q) * 4 + k]; d[(l * N * N + c) * 4 + k] = v / src.length; } ok[c] = 1; } }
  const t = new THREE.DataArrayTexture(d, N, N, 12); t.format = THREE.RGBAFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}
