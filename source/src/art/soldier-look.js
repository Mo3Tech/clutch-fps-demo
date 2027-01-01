// Decodes the baked soldiers (assets/soldier/*.bin, made by tools/bake-soldier.mjs) and builds their materials.
// One atlas per team holds the body and three heads. A variant picks a head and tints clothes, headgear and skin.
import * as THREE from 'three';
import { patchMaterial, inject } from '../render/patch.js';
import ctData from '../../assets/soldier/ct.bin';
import tData from '../../assets/soldier/t.bin';

const SETS = {}, GEO = {};
let weave = null;

// head index and linear tints for [top, trousers, headgear or scarf, skin]
const VARIANTS = {
  CT: [
    { head: 0, top: [1, 1, 1], pants: [1, 1, 1], gear: [1, 1, 1], skin: [1, 1, 1] },
    { head: 1, top: [0.86, 0.9, 0.95], pants: [0.9, 0.92, 0.95], gear: [0.8, 0.85, 0.95], skin: [0.62, 0.52, 0.46] },
    { head: 2, top: [1.08, 1.06, 1.0], pants: [1.1, 1.06, 1.0], gear: [1.5, 1.7, 2.3], skin: [1.12, 1.08, 1.05] },
    { head: 0, top: [0.9, 1.0, 1.12], pants: [0.85, 0.9, 1.0], gear: [1.9, 1.75, 1.5], skin: [0.42, 0.33, 0.28] },
    { head: 1, top: [1.15, 1.12, 1.05], pants: [1.0, 1.0, 1.0], gear: [1.25, 1.3, 1.4], skin: [0.95, 0.9, 0.85] }
  ],
  T: [
    { head: 0, top: [1, 1, 1], pants: [1, 1, 1], gear: [1, 1, 1], skin: [1, 1, 1] },
    { head: 1, top: [0.78, 0.8, 0.68], pants: [0.95, 0.95, 0.95], gear: [0.7, 0.7, 0.75], skin: [0.72, 0.64, 0.58] },
    { head: 2, top: [1.22, 1.14, 1.0], pants: [0.72, 0.72, 0.7], gear: [0.55, 0.52, 0.55], skin: [1.12, 1.1, 1.08] },
    { head: 0, top: [0.92, 0.8, 0.66], pants: [1.1, 1.05, 0.98], gear: [2.5, 0.45, 0.36], skin: [0.8, 0.72, 0.66] },
    { head: 2, top: [0.8, 0.88, 0.75], pants: [1.05, 1.02, 0.95], gear: [0.75, 0.9, 0.85], skin: [0.5, 0.42, 0.38] }
  ]
};

async function inflate(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}
async function pixels(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0); bmp.close();
  return g.getImageData(0, 0, c.width, c.height);
}
function texture(data, w, h, srgb) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true; return t;
}
// n = normal x | normal y side by side. s = six half-size grey images in a 2 x 3 grid: AO, roughness, four tint masks.
function unpack(n, s) {
  const W = n.width >> 1, H = n.height, w = s.width >> 1, h = Math.floor(s.height / 3), N = n.data, S = s.data, d = new Uint8Array(W * H * 4), k = new Uint8Array(w * h * 4);
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1.001, Math.max(0, (y + 0.5) / 2 - 0.5)), y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4, fx = Math.min(w - 1.001, Math.max(0, (x + 0.5) / 2 - 0.5)), x0 = fx | 0, tx = fx - x0, a = (y0 * w * 2 + x0) * 4, b = a + w * 8;
      const up = q => (S[a + q] * (1 - tx) + S[a + q + 4] * tx) * (1 - ty) + (S[b + q] * (1 - tx) + S[b + q + 4] * tx) * ty;
      d[o] = N[(y * W * 2 + x) * 4]; d[o + 1] = N[(y * W * 2 + W + x) * 4]; d[o + 2] = up(0); d[o + 3] = up(w * 4);
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) k[(y * w + x) * 4 + c] = S[((((c >> 1) + 1) * h + y) * w * 2 + (c & 1) * w + x) * 4];
  return [texture(d, W, H), texture(k, w, h)];
}
async function decode(bytes) {
  const hl = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + hl))); let at = 4 + hl;
  const take = n => bytes.subarray(at, (at += n)), mesh = take(head.mesh), tex = head.tex.map(take);
  const [m, colour, packed, mask] = await Promise.all([inflate(mesh), pixels(tex[0]), pixels(tex[1]), pixels(tex[2])]), n = head.nv; let p = 0;
  const un16 = (out, c) => { for (let k = 0; k < c; k++) { let v = 0; for (let i = 0; i < n; i++) { const z = m[p + n + i] | (m[p + i] << 8); v = (v + ((z >>> 1) ^ -(z & 1))) & 65535; out[i * c + k] = v; } p += 2 * n; } return out; };
  const pos16 = un16(new Uint16Array(n * 3), 3), uv = un16(new Uint16Array(n * 2), 2), pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4);
  for (let i = 0; i < n * 3; i++) pos[i] = head.lo[i % 3] + pos16[i] / 65535 * (head.hi[i % 3] - head.lo[i % 3]);
  const o = new Int8Array(n * 2); for (let k = 0; k < 2; k++) { let v = 0; for (let i = 0; i < n; i++) { v = (v + m[p++]) & 255; o[i * 2 + k] = v; } }
  for (let i = 0; i < n; i++) { let x = o[i * 2] / 127, y = o[i * 2 + 1] / 127; const z = 1 - Math.abs(x) - Math.abs(y); if (z < 0) { const a = (1 - Math.abs(y)) * (x < 0 ? -1 : 1), b = (1 - Math.abs(x)) * (y < 0 ? -1 : 1); x = a; y = b; } const l = 127 / Math.hypot(x, y, z); nor[i * 4] = x * l; nor[i * 4 + 1] = y * l; nor[i * 4 + 2] = z * l; }
  for (const a of [si, sw]) for (let k = 0; k < 4; k++) for (let i = 0; i < n; i++) a[i * 4 + k] = m[p++];
  const sets = head.idx.map(c => { const r = new Uint16Array(c); let v = 0; for (let i = 0; i < c; i++) { const z = m[p + c + i] | (m[p + i] << 8); v = (v + ((z >>> 1) ^ -(z & 1))) & 65535; r[i] = v; } p += 2 * c; return r; });
  const attr = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 4, true), uv: new THREE.BufferAttribute(uv, 2, true), skinIndex: new THREE.BufferAttribute(si, 4), skinWeight: new THREE.BufferAttribute(sw, 4, true) };
  const [nr, mk] = unpack(packed, mask);
  return { attr, sets, map: texture(new Uint8Array(colour.data.buffer), colour.width, colour.height, true), packed: nr, mask: mk };
}

// Tiling fabric bump (plain weave with irregular threads): xy = normal, z = brightness
function makeWeave() {
  const N = 128, h = new Float32Array(N * N), d = new Uint8Array(N * N * 4); let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, T = 16, ja = Array.from({ length: T }, r), jb = Array.from({ length: T }, r);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = x / N * T, v = y / N * T, a = Math.abs(Math.sin(u * Math.PI)), b = Math.abs(Math.sin(v * Math.PI)), over = (Math.floor(u) + Math.floor(v)) & 1; h[y * N + x] = (over ? a * (0.75 + 0.25 * b) + ja[u | 0] * 0.25 : b * (0.75 + 0.25 * a) + jb[v | 0] * 0.25) + r() * 0.12; }
  const g = (x, y) => h[((y + N) % N) * N + (x + N) % N];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = (y * N + x) * 4; d[o] = 128 + (g(x - 1, y) - g(x + 1, y)) * 60; d[o + 1] = 128 + (g(x, y - 1) - g(x, y + 1)) * 60; d[o + 2] = Math.min(255, 110 + g(x, y) * 120); d[o + 3] = 255; }
  const t = texture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}

export async function loadLook() {
  weave = makeWeave(); const [ct, t] = await Promise.all([decode(ctData), decode(tData)]); SETS.CT = ct; SETS.T = t;
}

export function makeGeometry(team, variant) {
  const h = VARIANTS[team][variant].head, key = team + h; if (GEO[key]) return GEO[key]; const s = SETS[team];
  return (GEO[key] = [0, 4].map(o => {
    const a = s.sets[o], b = s.sets[o + 1 + h], idx = new Uint16Array(a.length + b.length); idx.set(a); idx.set(b, a.length);
    const g = new THREE.BufferGeometry(); for (const k in s.attr) g.setAttribute(k, s.attr[k]); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 36, 0), 52); return g;
  }));
}

export function makeMaterial(team, variant) {
  const s = SETS[team], v = VARIANTS[team][variant], tint = k => ({ value: new THREE.Vector3(...v[k]) });
  const m = new THREE.MeshStandardMaterial({ map: s.map, roughness: 1, metalness: 0 }); m.name = 'soldier-' + team + variant;
  return patchMaterial(m, 'soldier', sh => {
    Object.assign(sh.uniforms, { uPacked: { value: s.packed }, uMask: { value: s.mask }, uWeave: { value: weave }, uTop: tint('top'), uPants: tint('pants'), uGear: tint('gear'), uSkin: tint('skin') });
    sh.vertexShader = inject(sh.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vTanV; varying vec3 vBindP; varying vec3 vBindN;');
    // the tangent is a fixed function of the bind-pose normal; the baker used the same one
    sh.vertexShader = inject(sh.vertexShader, '#include <skinnormal_vertex>', `vBindP = position; vBindN = objectNormal;
      vec3 tb = normalize( vec3( objectNormal.z + 1e-4, 0.0, - objectNormal.x ) );
      #include <skinnormal_vertex>
      #ifdef USE_SKINNING
        tb = ( skinMatrix * vec4( tb, 0.0 ) ).xyz;
      #endif
      vTanV = normalMatrix * tb;`);
    let f = inject(sh.fragmentShader, '#include <common>', `#include <common>
      varying vec3 vTanV; varying vec3 vBindP; varying vec3 vBindN; uniform sampler2D uPacked, uMask, uWeave; uniform vec3 uTop, uPants, uGear, uSkin; vec4 gPack; vec3 gWeave; float gCloth;`);
    f = inject(f, '#include <map_fragment>', `
      vec3 base = texture2D( map, vMapUv ).rgb; gPack = texture2D( uPacked, vMapUv ); vec4 mk = texture2D( uMask, vMapUv );
      base *= mix( vec3( 1.0 ), uTop, mk.r ) * mix( vec3( 1.0 ), uPants, mk.g ) * mix( vec3( 1.0 ), uGear, mk.b ) * mix( vec3( 1.0 ), uSkin, mk.a );
      // fabric threads, only close up: one sample along the dominant axis of the bind pose
      vec3 an = abs( vBindN ); vec2 wu = an.z > max( an.x, an.y ) ? vBindP.xy : an.x > an.y ? vBindP.zy : vBindP.xz;
      vec3 dpx = dFdx( vBindP ), dpy = dFdy( vBindP ); float px = sqrt( max( dot( dpx, dpx ), dot( dpy, dpy ) ) );
      gCloth = smoothstep( 0.66, 0.84, gPack.a ) * ( 1.0 - mk.a );
      float wf = gCloth * ( 1.0 - smoothstep( 0.03, 0.11, px ) ); gWeave = vec3( 0.0, 0.0, 1.0 );
      if ( wf > 0.0 ) { vec3 w = textureLod( uWeave, wu * 0.62, clamp( log2( px * 0.62 * 128.0 ), 0.0, 7.0 ) ).rgb; gWeave = vec3( ( w.xy * 2.0 - 1.0 ) * wf, mix( 1.0, 0.72 + 0.5 * w.z, wf ) ); }
      diffuseColor.rgb *= base * gWeave.z;`);
    f = inject(f, '#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( gPack.a, 0.05, 1.0 );');
    f = inject(f, '#include <normal_fragment_maps>', `
      vec2 nd = gPack.xy * 2.0 - 1.003922; vec3 tv = normalize( vTanV - normal * dot( normal, vTanV ) + 1e-5 ), bv = cross( normal, tv );
      nd += gWeave.xy * 0.45; normal = normalize( tv * nd.x + bv * nd.y + normal * sqrt( max( 0.02, 1.0 - dot( gPack.xy * 2.0 - 1.003922, gPack.xy * 2.0 - 1.003922 ) ) ) );`);
    f = inject(f, '#include <aomap_fragment>', `
      float ambientOcclusion = gPack.b; reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
      reflectedLight.indirectSpecular *= computeSpecularOcclusion( saturate( dot( normal, normalize( vViewPosition ) ) ), ambientOcclusion, material.roughness );
      reflectedLight.directDiffuse *= 0.55 + 0.45 * smoothstep( 0.0, 0.5, ambientOcclusion ); reflectedLight.directSpecular *= smoothstep( 0.0, 0.45, ambientOcclusion );`);
    sh.fragmentShader = f;
  });
}
