// Everything short-lived: dust, sparks, blood, tracers, fire, volumetric smoke, explosions, bullet holes, shell casings, light flashes.
import * as THREE from 'three';
import { shared, probeLight } from './lighting.js';
import { LM_SCALE, PROBE_N, PROBE_CELL } from '../sim/atlas.js';
import { SMOKE_N, SMOKE_CELL, SMOKE_TIME } from '../sim/game.js';
import { SHOT, PLAYER, Trace } from '../sim/level.js';

const S = 22; // floats per particle: x y z vx vy vz size grow life age drag grav r g b a type rot rotv seed stretch fade
const PUFF = 0, FLAME = 1, SPARK = 2, CHIP = 3, STAR = 4, GLOW = 5;

const VERT = `
  attribute vec4 iPos, iVel, iCol, iMisc; varying vec2 vP; varying vec4 vCol; varying vec4 vM; varying float vZ, vS;
  void main() {
    vec2 c = position.xy; vP = c; vCol = iCol; vM = iMisc; vS = iPos.w; vec3 wp;
    vec4 mv = viewMatrix * vec4( iPos.xyz, 1.0 );
    if ( iVel.w > 0.0 ) { vec3 v = ( viewMatrix * vec4( iVel.xyz, 0.0 ) ).xyz; vec3 a = normalize( v ), side = normalize( cross( a, normalize( mv.xyz ) ) ); mv.xyz += a * c.y * iVel.w + side * c.x * iPos.w; }
    else { float s = sin( iMisc.y ), k = cos( iMisc.y ); mv.xy += mat2( k, s, -s, k ) * c * iPos.w; }
    vZ = - mv.z; gl_Position = projectionMatrix * mv;
  }`;
const SOFT_FRAG = `
  uniform sampler2D tDepth; uniform vec2 uRes, uNF; uniform highp sampler3D uNoise3; varying vec2 vP; varying vec4 vCol, vM; varying float vZ, vS;
  float linZ( float d ) { return 2.0 * uNF.x * uNF.y / ( uNF.y + uNF.x - ( 2.0 * d - 1.0 ) * ( uNF.y - uNF.x ) ); }
  void main() {
    float sz = linZ( texture2D( tDepth, gl_FragCoord.xy / uRes ).r ), soft = clamp( ( sz - vZ ) / ( vS * 0.55 + 1.0 ), 0.0, 1.0 ) * clamp( ( vZ - 6.0 ) / 24.0, 0.0, 1.0 ); if ( soft <= 0.0 ) discard;
    float r = length( vP ), n = texture( uNoise3, vec3( vP * 0.17 + vM.z, vM.z * 5.0 + vM.w * 0.22 ) ).r, n2 = texture( uNoise3, vec3( vP * 0.42 - vM.z, vM.z * 2.0 - vM.w * 0.4 ) ).g, k = n * 0.62 + n2 * 0.38;
    if ( vM.x < 0.5 ) { float a = smoothstep( 1.0, 0.25, r + ( k - 0.5 ) * 1.5 ) * vCol.a * soft; float sh = 0.82 + 0.36 * ( k - 0.3 ) + vP.y * 0.1; gl_FragColor = vec4( vCol.rgb * sh * a, a ); }
    else if ( vM.x < 1.5 ) { vec2 q = vP; q.y += ( n2 - 0.5 ) * 0.7; float a = smoothstep( 0.95, 0.15, length( q * vec2( 1.25, 1.0 ) ) + ( k - 0.5 ) * 1.9 ); float h = a * ( 1.0 - vM.w * 0.55 ); vec3 c = mix( vec3( 1.9, 0.32, 0.04 ), vec3( 6.2, 3.3, 0.9 ), smoothstep( 0.25, 0.85, h ) ); a *= vCol.a * soft; gl_FragColor = vec4( c * vCol.rgb * a, a * 0.35 ); }
    else { float a = pow( max( 0.0, 1.0 - r ), 2.0 ) * vCol.a * soft; gl_FragColor = vec4( vCol.rgb * a, 0.0 ); }
  }`;
const HARD_FRAG = `
  varying vec2 vP; varying vec4 vCol, vM; varying float vZ, vS;
  float h( float x ) { return fract( sin( x * 91.7 ) * 43758.5 ); }
  void main() {
    float a; vec3 c = vCol.rgb;
    if ( vM.x < 2.5 ) { a = ( 1.0 - abs( vP.x ) ) * smoothstep( 1.0, 0.2, abs( vP.y ) ); a *= a; gl_FragColor = vec4( c * a * vCol.a, 0.0 ); }
    else if ( vM.x < 3.5 ) { if ( abs( vP.x ) > 0.3 + 0.5 * h( vM.z ) || abs( vP.y ) > 0.35 + 0.5 * h( vM.z + 3.0 ) ) discard; gl_FragColor = vec4( c * ( 0.8 + 0.3 * vP.y ) * vCol.a, vCol.a ); }
    else { float r = length( vP ), t = atan( vP.y, vP.x ), sp = 0.45 + 0.3 * sin( t * 4.0 + vM.z * 20.0 ) + 0.22 * sin( t * 7.0 + vM.z * 50.0 ); a = smoothstep( sp, 0.0, r ) * 1.0 + smoothstep( 0.32, 0.0, r ) * 1.6 + smoothstep( 1.0, 0.0, r ) * 0.12; gl_FragColor = vec4( c * a * vCol.a, 0.0 ); }
  }`;
const PREMUL = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };

class Particles {
  constructor(max, mat) {
    this.max = max; this.n = 0; this.d = new Float32Array(max * S); const g = this.g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = {}; for (const k of ['iPos', 'iVel', 'iCol', 'iMisc']) { const b = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, b); this.a[k] = b; }
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.order = new Uint16Array(max); this.key = new Float32Array(max);
  }
  add(type, x, y, z, vx, vy, vz, size, grow, life, r, g, b, a, o = {}) {
    if (this.n >= this.max) { this.n--; } const k = this.n++ * S, d = this.d;
    d[k] = x; d[k + 1] = y; d[k + 2] = z; d[k + 3] = vx; d[k + 4] = vy; d[k + 5] = vz; d[k + 6] = size; d[k + 7] = grow; d[k + 8] = life; d[k + 9] = o.age || 0; d[k + 10] = o.drag || 0; d[k + 11] = o.grav || 0; d[k + 12] = r; d[k + 13] = g; d[k + 14] = b; d[k + 15] = a; d[k + 16] = type; d[k + 17] = Math.random() * 6.28; d[k + 18] = o.spin ?? (Math.random() - 0.5) * 1.2; d[k + 19] = Math.random(); d[k + 20] = o.stretch || 0; d[k + 21] = o.fade ?? 0.12;
  }
  update(dt, cam, sorted) {
    const d = this.d; for (let i = 0; i < this.n; i++) { const k = i * S; d[k + 9] += dt; if (d[k + 9] >= d[k + 8]) { this.n--; d.copyWithin(k, this.n * S, this.n * S + S); i--; continue; } const q = Math.exp(-d[k + 10] * dt); d[k + 4] -= d[k + 11] * dt; d[k + 3] *= q; d[k + 4] *= q; d[k + 5] *= q; d[k] += d[k + 3] * dt; d[k + 1] += d[k + 4] * dt; d[k + 2] += d[k + 5] * dt; d[k + 6] += d[k + 7] * dt; d[k + 17] += d[k + 18] * dt; }
    const n = this.n; this.mesh.visible = n > 0; this.g.instanceCount = n; if (!n) return; const ord = this.order, P = this.a.iPos.array, V = this.a.iVel.array, C = this.a.iCol.array, M = this.a.iMisc.array;
    for (let i = 0; i < n; i++) ord[i] = i; if (sorted) { const e = cam.matrixWorldInverse.elements; for (let i = 0; i < n; i++) { const k = i * S; this.key[i] = e[2] * d[k] + e[6] * d[k + 1] + e[10] * d[k + 2]; } const key = this.key; for (let i = 1; i < n; i++) { const v = ord[i], kv = key[v]; let j = i - 1; while (j >= 0 && key[ord[j]] > kv) { ord[j + 1] = ord[j]; j--; } ord[j + 1] = v; } }
    for (let i = 0; i < n; i++) { const k = ord[i] * S, o = i * 4, t = d[k + 9] / d[k + 8], f = d[k + 21], a = d[k + 15] * (t < f ? t / f : Math.pow(1 - (t - f) / (1 - f), d[k + 16] > 1.5 ? 0.6 : 1.2)); P[o] = d[k]; P[o + 1] = d[k + 1]; P[o + 2] = d[k + 2]; P[o + 3] = d[k + 6]; V[o] = d[k + 3]; V[o + 1] = d[k + 4]; V[o + 2] = d[k + 5]; V[o + 3] = d[k + 20]; C[o] = d[k + 12]; C[o + 1] = d[k + 13]; C[o + 2] = d[k + 14]; C[o + 3] = a; M[o] = d[k + 16]; M[o + 1] = d[k + 17]; M[o + 2] = d[k + 19]; M[o + 3] = t * d[k + 8]; if (d[k + 16] === FLAME) M[o + 3] = t; }
    for (const k in this.a) { this.a[k].clearUpdateRanges(); this.a[k].addUpdateRange(0, n * 4); this.a[k].needsUpdate = true; }
  }
}

const DUST = { stone: [0.72, 0.6, 0.44], sand: [0.68, 0.5, 0.33], wood: [0.42, 0.29, 0.17], metal: [0.35, 0.34, 0.32], tile: [0.7, 0.66, 0.58], cloth: [0.5, 0.46, 0.4], glass: [0.6, 0.66, 0.7] };
const R = (a = 1, b) => b === undefined ? (Math.random() - 0.5) * 2 * a : a + Math.random() * (b - a);

export class Effects {
  constructor(renderer, level, baked, { shells = null } = {}) {
    this.R = renderer; this.level = level; this.baked = baked; this.t = new Trace(); this.time = 0;
    const U = this.uni = { tDepth: { value: null }, uRes: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2(2, 9000) }, uNoise3: shared.noise3 };
    this.soft = new Particles(900, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: SOFT_FRAG, uniforms: U, depthTest: false, ...PREMUL })); this.hard = new Particles(700, new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: HARD_FRAG, depthTest: true, ...PREMUL }));
    this.soft.mesh.renderOrder = 10; this.hard.mesh.renderOrder = 80; renderer.fx.add(this.soft.mesh); renderer.scene.add(this.hard.mesh);
    this.flash = new THREE.PointLight(0xffc68c, 0, 900, 2); this.glow = new THREE.PointLight(0xff8a3c, 0, 700, 2); this.flash.position.set(0, -900, 0); this.glow.position.set(0, -900, 0); renderer.scene.add(this.flash, this.glow); this.flashT = 0; this.flashPow = 0; this.flashLen = 0.06;
    this._decals(); this.smokes = new Map(); this.fires = new Map(); this.shake = 0; this._shells(shells);
  }
  ambient(x, y, z) { // baked light at a point, linear RGB
    const b = this.baked, i = Math.max(0, Math.min(PROBE_N - 1, Math.floor((x + 2048) / PROBE_CELL))), j = Math.max(0, Math.min(PROBE_N - 1, Math.floor((z + 2048) / PROBE_CELL))), o = ((2) * PROBE_N * PROBE_N + j * PROBE_N + i) * 4, d = b.image.data, f = k => (d[o + k] / 255) ** 2 * LM_SCALE; return [f(0), f(1), f(2)];
  }
  sunAt(x, y, z) { const s = shared.sunDir.value; return this.level.clear(x, y + 2, z, x + s.x * 1800, y + s.y * 1800, z + s.z * 1800, SHOT) ? 1 : 0; }
  lit(x, y, z, c) { const a = this.ambient(x, y, z), s = this.sunAt(x, y, z) * 1.1; return [c[0] * (a[0] * 1.3 + s), c[1] * (a[1] * 1.3 + s * 0.9), c[2] * (a[2] * 1.3 + s * 0.74)]; }
  light(x, y, z, power, len, color = 0xffc68c) { const now = this.flashPow * Math.max(0, 1 - this.flashT / this.flashLen); if (now > power) return; this.flash.position.set(x, y, z); this.flash.color.setHex(color); this.flashPow = power; this.flashLen = len; this.flashT = 0; }

  // ---------- guns ----------
  muzzle(x, y, z, dx, dy, dz, { size = 9, own = false, silenced = false } = {}) {
    // the light sits well ahead of the barrel so it brightens the surroundings, not the gun and gloves
    if (!silenced) { const k = own ? 0.5 : 1, q = size * k, b = own ? 0.55 : 1; this.hard.add(STAR, x + dx * q * 0.4, y + dy * q * 0.4, z + dz * q * 0.4, 0, 0, 0, q * R(0.8, 1.15), 20, 0.034, 9 * b, 5.4 * b, 2.5 * b, 1, { fade: 0.01 }); this.hard.add(SPARK, x + dx * q * 1.1, y + dy * q * 1.1, z + dz * q * 1.1, dx * 10, dy * 10, dz * 10, q * 0.26, 0, 0.03, 8 * b, 4.6 * b, 1.9 * b, 1, { stretch: q * 1.2, fade: 0.01 }); const f = own ? 46 : 14; this.light(x + dx * f, y + dy * f + 8, z + dz * f, 9000, 0.05); }
    const c = this.lit(x, y, z, [0.55, 0.54, 0.52]); for (let i = 0; i < (silenced ? 2 : 1); i++) this.soft.add(PUFF, x + dx * 6, y + dy * 6, z + dz * 6, dx * R(30, 90) + R(8), dy * 50 + R(8) + 10, dz * R(30, 90) + R(8), size * 0.35, 26, R(0.35, 0.6), ...c, own ? 0.08 : 0.16, { drag: 3 });
  }
  tracer(x0, y0, z0, x1, y1, z1, bright = 1, own = false) { if (own) { const a = x1 - x0, b = y1 - y0, c = z1 - z0, l = Math.hypot(a, b, c); if (l < 420) return; const k = 210 / l; x0 += a * k; y0 += b * k; z0 += c * k; } const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, l = Math.hypot(dx, dy, dz); if (l < 160) return; const sp = 11000, len = Math.min(l * 0.3, 190), k = sp / l; this.hard.add(SPARK, x0 + dx / l * len, y0 + dy / l * len, z0 + dz / l * len, dx * k, dy * k, dz * k, own ? 0.5 : 0.7, 0, Math.max(0.016, (l - len * 1.6) / sp), 7 * bright, 4.6 * bright, 2 * bright, 1, { stretch: len * 0.5, fade: 0.01 }); }
  impact(x, y, z, nx, ny, nz, surf, { exit = false, knife = false } = {}) {
    const c = DUST[surf] || DUST.stone, l = this.lit(x + nx * 4, y + ny * 4, z + nz * 4, c), n = knife ? 1 : 3;
    for (let i = 0; i < n; i++) this.soft.add(PUFF, x + nx * 2, y + ny * 2, z + nz * 2, nx * R(25, 95) + R(16), ny * R(25, 95) + R(10, 26), nz * R(25, 95) + R(16), R(2, 4), R(16, 34), R(0.45, 1.0), ...l, surf === 'metal' ? 0.16 : 0.42, { drag: 3.4, grav: 20 });
    for (let i = 0; i < (surf === 'metal' ? 2 : 6); i++) this.hard.add(CHIP, x + nx, y + ny, z + nz, nx * R(60, 190) + R(70), ny * R(60, 190) + R(20, 110), nz * R(60, 190) + R(70), R(0.4, 1.1), 0, R(0.35, 0.8), l[0] * 0.8, l[1] * 0.8, l[2] * 0.8, 1, { grav: 620, spin: R(14), fade: 0.01 });
    if (surf === 'metal' || surf === 'stone' && Math.random() < 0.35) for (let i = 0; i < (surf === 'metal' ? 7 : 2); i++) { const v = [nx * R(80, 260) + R(150), ny * R(80, 260) + R(150), nz * R(80, 260) + R(150)]; this.hard.add(SPARK, x + nx, y + ny, z + nz, ...v, 0.32, 0, R(0.1, 0.28), 9, 5, 1.8, 1, { stretch: R(2.5, 6), grav: 500, fade: 0.01 }); }
    if (surf !== 'glass' || true) this.decal(x, y, z, nx, ny, nz, knife ? 3 : 0, knife ? 5 : exit ? R(3, 4) : R(1.9, 2.7));
  }
  blood(x, y, z, dx, dy, dz, head) {
    const l = this.lit(x, y, z, [0.34, 0.012, 0.01]); for (let i = 0; i < (head ? 6 : 4); i++) this.soft.add(PUFF, x, y, z, dx * R(20, 110) + R(28), dy * 50 + R(28) + 8, dz * R(20, 110) + R(28), R(2, 4), R(12, 30), R(0.25, 0.55), ...l, 0.62, { drag: 4, grav: 90 });
    for (let i = 0; i < (head ? 9 : 5); i++) this.hard.add(CHIP, x, y, z, dx * R(40, 200) + R(70), dy * 90 + R(20, 120), dz * R(40, 200) + R(70), R(0.35, 0.8), 0, R(0.3, 0.7), l[0], l[1], l[2], 1, { grav: 640, fade: 0.01 });
    this.level.trace(this.t, x, y, z, x + dx * 130, y + dy * 130 - 22, z + dz * 130, 0, 0, 0, SHOT); if (this.t.fraction < 1) this.decal(this.t.x, this.t.y, this.t.z, this.t.nx, this.t.ny, this.t.nz, 1, R(7, head ? 17 : 12)); this.level.trace(this.t, x + dx * 14, y, z + dz * 14, x + dx * 26 + R(10), y - 90, z + dz * 26 + R(10), 0, 0, 0, SHOT); if (this.t.fraction < 1 && Math.random() < 0.6) this.decal(this.t.x, this.t.y, this.t.z, this.t.nx, this.t.ny, this.t.nz, 1, R(4, 9));
  }
  helmetSpark(x, y, z) { for (let i = 0; i < 9; i++) this.hard.add(SPARK, x, y, z, R(210), R(40, 220), R(210), 0.35, 0, R(0.1, 0.25), 9, 6, 2.6, 1, { stretch: R(3, 7), grav: 500, fade: 0.01 }); }

  // ---------- explosions ----------
  explosion(x, y, z, k = 1) {
    this.light(x, y + 34, z, 130000 * k * k, 0.26 * Math.sqrt(k)); const l = this.lit(x, y + 40, z, [0.3, 0.27, 0.23]), q = Math.sqrt(k);
    this.soft.add(GLOW, x, y + 12, z, 0, 0, 0, 120 * k, 500, 0.11, 22, 13, 6, 1, { fade: 0.01 });
    for (let i = 0; i < 15; i++) { const a = R(3.15), e = R(0, 1.3), v = R(60, 330) * q; this.soft.add(FLAME, x, y + 10, z, Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v, Math.sin(a) * Math.cos(e) * v, R(12, 24) * k, 90 * q, R(0.22, 0.48) * q, 1.5, 1.3, 1.1, 1, { drag: 5, fade: 0.02 }); }
    for (let i = 0; i < 22; i++) { const a = R(3.15), e = R(0, 1.2), v = R(50, 270) * q; this.soft.add(PUFF, x + R(14), y + 12 + R(8), z + R(14), Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v + 30, Math.sin(a) * Math.cos(e) * v, R(14, 26) * k, R(22, 52) * q, R(1.2, 2.8) * q, ...l, 0.6, { drag: 2.8, grav: -14, fade: 0.05 }); }
    for (let i = 0; i < 40; i++) { const a = R(3.15), e = R(0.05, 1.4), v = R(300, 1100) * q; this.hard.add(SPARK, x, y + 8, z, Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v, Math.sin(a) * Math.cos(e) * v, 0.6, 0, R(0.2, 0.7), 10, 5.5, 2, 1, { stretch: R(5, 15), grav: 700, drag: 1.5, fade: 0.01 }); }
    for (let i = 0; i < 24; i++) { const a = R(3.15), e = R(0.3, 1.4), v = R(150, 520) * q; this.hard.add(CHIP, x, y + 6, z, Math.cos(a) * Math.cos(e) * v, Math.sin(e) * v, Math.sin(a) * Math.cos(e) * v, R(0.7, 2), 0, R(0.6, 1.3), l[0], l[1], l[2], 1, { grav: 700, spin: R(14), fade: 0.01 }); }
    this.level.trace(this.t, x, y + 10, z, x, y - 70, z, 0, 0, 0, SHOT); if (this.t.fraction < 1) this.decal(this.t.x, this.t.y, this.t.z, this.t.nx, this.t.ny, this.t.nz, 2, 62 * k);
  }
  bang(x, y, z) { this.light(x, y, z, 260000, 0.14, 0xffffff); this.soft.add(GLOW, x, y, z, 0, 0, 0, 90, 900, 0.12, 40, 38, 34, 1, { fade: 0.01 }); const l = this.lit(x, y, z, [0.8, 0.8, 0.8]); for (let i = 0; i < 8; i++) this.soft.add(PUFF, x, y, z, R(90), R(90), R(90), 8, 46, R(0.6, 1.3), ...l, 0.3, { drag: 3 }); for (let i = 0; i < 16; i++) this.hard.add(SPARK, x, y, z, R(600), R(600), R(600), 0.5, 0, R(0.1, 0.3), 12, 11, 9, 1, { stretch: 7, grav: 500, fade: 0.01 }); }

  // ---------- smoke grenades: ray-marched volume fed by the simulation's flood fill ----------
  addSmoke(s) {
    const N = SMOKE_N, data = new Uint8Array(N * N * N), tex = new THREE.Data3DTexture(data, N, N, N); tex.format = THREE.RedFormat; tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.unpackAlignment = 1; tex.needsUpdate = true; const size = N * SMOKE_CELL, a = this.ambient(s.x, s.y, s.z); let sun = 0; for (let i = 0; i < 12; i++) sun += this.sunAt(s.x + R(110), s.y + R(20, 110), s.z + R(110)) / 12;
    const m = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthTest: false, ...PREMUL, uniforms: { ...this.uni, uVol: { value: tex }, uC: { value: new THREE.Vector3(s.x, s.y, s.z) }, uSize: { value: size }, uFade: { value: 1 }, uAmb: { value: new THREE.Vector3(...a) }, uSun: { value: sun }, uDir: shared.sunDir, uTime: shared.time, uFwd: { value: new THREE.Vector3() }, uHole: { value: [new THREE.Vector4(), new THREE.Vector4()] } },
      vertexShader: 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vW; uniform sampler2D tDepth; uniform vec2 uRes, uNF; uniform highp sampler3D uNoise3, uVol; uniform vec3 uC, uAmb, uDir, uFwd; uniform float uSize, uFade, uSun, uTime; uniform vec4 uHole[2];
        float linZ( float d ) { return 2.0 * uNF.x * uNF.y / ( uNF.y + uNF.x - ( 2.0 * d - 1.0 ) * ( uNF.y - uNF.x ) ); }
        float dens( vec3 p ) { vec3 q = ( p - uC ) / uSize + 0.5 + 0.5 / ${N}.0; float v = texture( uVol, q ).r; if ( v < 0.01 ) return 0.0; for ( int i = 0; i < 2; i ++ ) v *= mix( 1.0, smoothstep( 70.0, 135.0, distance( p, uHole[i].xyz ) ), uHole[i].w ); float n = texture( uNoise3, p * 0.0062 + vec3( 0.0, - uTime * 0.018, uTime * 0.01 ) ).r, n2 = texture( uNoise3, p * 0.021 + uTime * 0.02 ).g; return smoothstep( 0.30, 0.72, v * 1.18 + ( n - 0.5 ) * 0.55 + ( n2 - 0.5 ) * 0.34 - ( 1.0 - uFade ) * 1.1 ); }
        void main() {
          vec3 d = normalize( vW - cameraPosition ), lo = uC - uSize * 0.5, hi = uC + uSize * 0.5, i0 = ( lo - cameraPosition ) / d, i1 = ( hi - cameraPosition ) / d, a = min( i0, i1 ), b = max( i0, i1 ); float t0 = max( max( a.x, a.y ), max( a.z, 0.0 ) ), t1 = min( b.x, min( b.y, b.z ) ), sz = linZ( texture2D( tDepth, gl_FragCoord.xy / uRes ).r ) / max( 0.05, dot( d, uFwd ) ); t1 = min( t1, sz ); if ( t1 <= t0 ) discard;
          float st = max( 7.0, ( t1 - t0 ) / 30.0 ), t = t0 + st * fract( sin( dot( gl_FragCoord.xy, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), T = 1.0; vec3 c = vec3( 0.0 );
          for ( int i = 0; i < 30; i ++ ) { if ( t > t1 || T < 0.02 ) break; vec3 p = cameraPosition + d * t; float v = dens( p ); if ( v > 0.01 ) { float e = exp( - v * st * 0.062 ), sh = texture( uVol, ( p + uDir * 34.0 - uC ) / uSize + 0.5 ).r + texture( uVol, ( p + uDir * 80.0 - uC ) / uSize + 0.5 ).r, k = exp( - sh * 1.35 ); vec3 L = uAmb * ( 0.9 + 0.35 * clamp( ( p.y - uC.y ) / 90.0, -1.0, 1.0 ) ) + vec3( 1.5, 1.34, 1.1 ) * uSun * ( 0.18 + 0.95 * k ); c += T * ( 1.0 - e ) * L * vec3( 0.80, 0.80, 0.81 ); T *= e; } t += st; }
          gl_FragColor = vec4( c, 1.0 - T ); }`
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), m); mesh.position.set(s.x, s.y, s.z); mesh.renderOrder = 5; mesh.updateMatrixWorld(); this.R.fx.add(mesh); this.smokes.set(s.key, { s, mesh, tex, data, settled: false });
  }
  removeSmoke(key) { const q = this.smokes.get(key); if (!q) return; this.R.fx.remove(q.mesh); q.mesh.geometry.dispose(); q.mesh.material.dispose(); q.tex.dispose(); this.smokes.delete(key); }
  addFire(f) { this.fires.set(f.key, { f, acc: 0 }); this.level.trace(this.t, f.x, f.y + 10, f.z, f.x, f.y - 30, f.z, 0, 0, 0, SHOT); this.decal(f.x, f.y + 0.1, f.z, 0, 1, 0, 2, 90); this.light(f.x, f.y + 40, f.z, 60000, 0.3); for (let i = 0; i < 14; i++) this.hard.add(SPARK, f.x, f.y + 8, f.z, R(320), R(80, 380), R(320), 0.5, 0, R(0.3, 0.7), 10, 5, 1.5, 1, { stretch: 5, grav: 600, fade: 0.01 }); }

  // ---------- decals ----------
  _decals() {
    const N = 420, g = new THREE.PlaneGeometry(2, 2); this.dec = { n: 0, at: 0, max: N, info: new THREE.InstancedBufferAttribute(new Float32Array(N * 2), 2) }; g.setAttribute('aInfo', this.dec.info);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor, uniforms: { uNoise3: shared.noise3 },
      vertexShader: 'attribute vec2 aInfo; varying vec2 vP, vI; void main() { vP = position.xy; vI = aInfo; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4( position, 1.0 ); }',
      fragmentShader: `varying vec2 vP, vI; uniform highp sampler3D uNoise3; void main() { float r = length( vP ), n = texture( uNoise3, vec3( vP * 0.24 + vI.y, vI.y * 7.0 ) ).g, n2 = texture( uNoise3, vec3( vP * 0.6 - vI.y, vI.y * 3.0 ) ).g; vec3 c = vec3( 1.0 );
        if ( vI.x < 0.5 ) { float h = smoothstep( 0.34, 0.20, r ), rim = smoothstep( 0.95, 0.35, r + ( n2 - 0.5 ) * 0.9 ); c = mix( vec3( 1.0 ), vec3( 1.28, 1.24, 1.18 ) * ( 0.75 + 0.4 * n ), rim * 0.75 ); c = mix( c, vec3( 0.07 ), h ); }
        else if ( vI.x < 1.5 ) { float a = smoothstep( 0.62, 0.52, r * 0.75 + ( n - 0.5 ) * 1.3 + ( n2 - 0.5 ) * 0.5 ); c = mix( c, vec3( 0.42, 0.045, 0.035 ), a * 0.9 * smoothstep( 1.0, 0.8, r ) ); }
        else if ( vI.x < 2.5 ) { float a = smoothstep( 1.0, 0.1, r + ( n - 0.5 ) * 0.8 ); c = mix( c, vec3( 0.13, 0.115, 0.10 ), a * 0.85 ); }
        else { float a = smoothstep( 0.12, 0.03, abs( vP.y + ( n2 - 0.5 ) * 0.12 ) ) * smoothstep( 1.0, 0.6, abs( vP.x ) ); c = mix( c, vec3( 0.25 ), a ); } gl_FragColor = vec4( c, 1.0 ); }`
    });
    const k = this.dec.mesh = new THREE.InstancedMesh(g, m, N); k.instanceMatrix.setUsage(THREE.DynamicDrawUsage); k.count = 0; k.frustumCulled = false; k.renderOrder = 20; this.R.scene.add(k); this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._n = new THREE.Vector3(); this._s = new THREE.Vector3(); this._q2 = new THREE.Quaternion();
  }
  decal(x, y, z, nx, ny, nz, type, size) { const D = this.dec, i = D.at; D.at = (D.at + 1) % D.max; D.n = Math.min(D.max, D.n + 1); this._q.setFromUnitVectors(this._v.set(0, 0, 1), this._n.set(nx, ny, nz)); this._q2.setFromAxisAngle(this._v.set(0, 0, 1), Math.random() * 6.28); this._q.multiply(this._q2); this._m.compose(this._v.set(x + nx * 0.12, y + ny * 0.12, z + nz * 0.12), this._q, this._s.set(size, size, size)); D.mesh.setMatrixAt(i, this._m); D.info.setXY(i, type, Math.random()); D.mesh.count = D.n; D.mesh.instanceMatrix.needsUpdate = true; D.info.needsUpdate = true; }
  clearRound() { this.dec.n = this.dec.at = this.dec.mesh.count = 0; for (const k of [...this.smokes.keys()]) this.removeSmoke(k); this.fires.clear(); this.soft.n = this.hard.n = 0; for (const q of Object.values(this.shell)) q.n = 0; }

  // ---------- shell casings ----------
  _shells(geo) { this.shell = {}; if (!geo) return; const mat = probeLight(new THREE.MeshStandardMaterial({ vertexColors: true, color: new THREE.Color(1.35, 1.35, 1.35), metalness: 0.9, roughness: 0.3 })), red = probeLight(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.1, roughness: 0.45 })); for (const k in geo) { const m = new THREE.InstancedMesh(geo[k], k === 'shotgun' ? red : mat, 40); m.count = 0; m.frustumCulled = false; m.castShadow = false; this.R.scene.add(m); this.shell[k] = { m, n: 0, at: 0, l: Array.from({ length: 40 }, () => ({ life: 0, e: new THREE.Euler(), v: [0, 0, 0], p: [0, 0, 0], w: [0, 0], floor: -999 })) }; } }
  eject(kind, x, y, z, vx, vy, vz, scale = 1) { const q = this.shell[kind]; if (!q) return; const s = q.l[q.at]; q.at = (q.at + 1) % 40; q.n = Math.min(40, q.n + 1); s.life = 5; s.p[0] = x; s.p[1] = y; s.p[2] = z; s.v[0] = vx; s.v[1] = vy; s.v[2] = vz; s.w[0] = R(18); s.w[1] = R(18); s.scale = scale; s.b = 0; s.e.set(R(3), R(3), R(3)); this.level.trace(this.t, x, y, z, x + vx * 0.4, y - 180, z + vz * 0.4, 0, 0, 0, PLAYER); s.floor = this.t.fraction < 1 ? this.t.y + 0.25 : -999; }

  update(dt, cam, time) {
    this.time = time; const U = this.uni, rt = this.R.rtFx; U.tDepth.value = this.R.rt.depthTexture; U.uRes.value.set(rt.width, rt.height); U.uNF.value.set(cam.near, cam.far);
    this.flashT += dt; this.flash.intensity = this.flashPow * Math.max(0, 1 - this.flashT / this.flashLen); this.shake = Math.max(0, this.shake - dt * 1.6);
    for (const q of this.smokes.values()) {
      const s = q.s, age = time - s.at, u = q.mesh.material.uniforms; if (!q.settled) { const b = s.born, d = q.data; for (let i = 0; i < d.length; i++) d[i] = b[i] < 0 ? 0 : Math.min(255, (time - b[i]) / 0.45 * 255); q.tex.needsUpdate = true; if (age > 3.2) q.settled = true; }
      u.uFade.value = Math.min(1, Math.max(0, (SMOKE_TIME - age) / 2.6)); cam.getWorldDirection(u.uFwd.value); let h = 0; for (const o of s.holes) { const a = time - o.t; if (a < 3 && h < 2) u.uHole.value[h++].set(o.x, o.y, o.z, a < 0.1 ? a * 10 : Math.max(0, 1 - (a - 0.6) / 2.4)); } while (h < 2) u.uHole.value[h++].w = 0;
    }
    let gx = 0, gp = 0; for (const [k, q] of this.fires) {
      const f = q.f, age = time - f.at, left = f.until - time; if (left < 0) { this.fires.delete(k); continue; } q.acc += dt * f.pts.length * 7 * Math.min(1, left / 0.8); while (q.acc > 1) { q.acc--; const p = f.pts[(Math.random() * f.pts.length) | 0]; if (p.r > age * 130 + 20) continue; this.soft.add(FLAME, p.x + R(13), p.y + R(3, 9), p.z + R(13), R(8), R(34, 80), R(8), R(9, 15), 5, R(0.45, 0.85), 1, 1, 1, 0.95, { drag: 0.6, fade: 0.18 }); if (Math.random() < 0.13) { const c = this.lit(p.x, p.y + 50, p.z, [0.16, 0.15, 0.14]); this.soft.add(PUFF, p.x + R(10), p.y + 38, p.z + R(10), R(12), R(40, 70), R(12), 10, 20, R(1, 1.9), ...c, 0.26, { drag: 0.5 }); } if (Math.random() < 0.12) this.hard.add(SPARK, p.x + R(10), p.y + 10, p.z + R(10), R(30), R(60, 170), R(30), 0.35, 0, R(0.4, 1), 9, 4, 1, 1, { stretch: 1.6, grav: -20, fade: 0.05 }); }
      const d = cam.position.distanceTo(this._v.set(f.x, f.y, f.z)), pw = 21000 * Math.min(1, age * 3) * Math.min(1, left) * (0.85 + 0.15 * Math.sin(time * 31) * Math.sin(time * 17.3)); if (!gp || d < gx) { gx = d; gp = pw; this.glow.position.set(f.x, f.y + 34, f.z); }
    }
    this.glow.intensity = gp;
    for (const k in this.shell) { const q = this.shell[k]; let c = 0; for (let i = 0; i < q.n; i++) { const s = q.l[i]; if (s.life > 0) { s.life -= dt; if (s.b < 3) { s.v[1] -= 700 * dt; for (let j = 0; j < 3; j++) s.p[j] += s.v[j] * dt; s.e.x += s.w[0] * dt; s.e.z += s.w[1] * dt; if (s.p[1] < s.floor) { s.p[1] = s.floor; s.v[1] *= -0.36; s.v[0] *= 0.5; s.v[2] *= 0.5; s.w[0] *= 0.5; s.b++; if (s.b === 1) this.onShell?.(s.p[0], s.p[1], s.p[2]); if (s.b === 3) { s.e.x = 0; s.e.z = Math.PI / 2; } } } } const z = s.life > 0 ? s.scale : 0; this._m.compose(this._v.set(s.p[0], s.p[1], s.p[2]), this._q.setFromEuler(s.e), this._s.set(z, z, z)); q.m.setMatrixAt(i, this._m); c = i + 1; } q.m.count = c; if (c) q.m.instanceMatrix.needsUpdate = true; }
    this.soft.update(dt, cam, true); this.hard.update(dt, cam, false);
  }
}
