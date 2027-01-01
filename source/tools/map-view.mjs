// Prints map statistics and draws a top-down picture: node map-view.mjs out.png [--nav]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildMap } from '../src/sim/map.js';
import { Trace, PLAYER } from '../src/sim/level.js';

export function writePNG(file, w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); const o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE((c ^ 0xFFFFFFFF) >>> 0, 4 + b.length); return o; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 7 })), chunk('IEND', Buffer.alloc(0))]));
}

const t0 = performance.now(), map = buildMap(), L = map.level, ms = performance.now() - t0;
let area = 0; const byMat = {};
for (const f of L.faces) { let s = [0, 0, 0]; for (let i = 1; i + 1 < f.v.length; i++) { const a = f.v[0], b = f.v[i], c = f.v[i + 1], u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]); s[0] += u[1] * w[2] - u[2] * w[1]; s[1] += u[2] * w[0] - u[0] * w[2]; s[2] += u[0] * w[1] - u[1] * w[0]; } const A = Math.hypot(...s) / 2; if (f.texel < 40) area += A; byMat[f.mat] = (byMat[f.mat] || 0) + 1; }
console.log(`built in ${ms.toFixed(0)} ms  brushes ${L.brushes.length}  faces ${L.faces.length} (culled ${map.culled})  meshes ${map.meshes.length}  props ${map.props.length}  lit area ${(area / 1e6).toFixed(1)}M sq units = ${(area / 64 / 1e6).toFixed(2)}M texels at 8u`);
console.log(byMat);
const N = 1024, rgb = new Uint8Array(N * N * 3), t = new Trace();
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -2048 + (i + 0.5) * 4, z = -2048 + (j + 0.5) * 4; let c = [26, 28, 34];
  // start under ceilings: drop a ray from 130 above the lowest plausible floor
  for (const y of [226, 130, 34]) { if (L.inside(x, y, z, PLAYER)) continue; L.trace(t, x, y, z, x, -400, z, 0, 0, 0, PLAYER); if (t.fraction < 1) { const h = t.y, k = 90 + (h + 96) * 0.55; c = t.brush.mat.startsWith('floor') ? [k, k * 0.92, k * 0.72] : [Math.min(255, k * 0.6), Math.min(255, k * 0.75), Math.min(255, k * 1.2)]; if (L.inside(x, h + 150, z, PLAYER)) c = c.map(v => v * 0.6); } break; }
  rgb.set(c.map(v => Math.max(0, Math.min(255, v))), (j * N + i) * 3);
}
const dot = (x, z, c, r = 3) => { const i = Math.round((x + 2048) / 4), j = Math.round((z + 2048) / 4); for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (i + b >= 0 && j + a >= 0 && i + b < N && j + a < N) rgb.set(c, ((j + a) * N + i + b) * 3); };
for (const s of map.spawns.T) dot(s.x, s.z, [255, 190, 40]); for (const s of map.spawns.CT) dot(s.x, s.z, [80, 150, 255]);
for (const k of ['A', 'B']) { const q = map.sites[k].zone; for (let u = 0; u <= 60; u++) { const x = q[0] + (q[2] - q[0]) * u / 60, z = q[1] + (q[3] - q[1]) * u / 60; dot(x, q[1], [255, 60, 60], 1); dot(x, q[3], [255, 60, 60], 1); dot(q[0], z, [255, 60, 60], 1); dot(q[2], z, [255, 60, 60], 1); } }
if (process.argv.includes('--nav')) {
  const { Nav } = await import('../src/sim/nav.js'); const t1 = performance.now(), nav = new Nav(L, map); console.log(`nav: ${nav.count} nodes in ${(performance.now() - t1).toFixed(0)} ms`);
  for (let k = 0; k < nav.count; k++) { const i = Math.round((nav.x[k] + 2048) / 4), j = Math.round((nav.z[k] + 2048) / 4); rgb.set([60, 220, 120], (j * N + i) * 3); }
  const T = map.spawns.T[2], C = map.spawns.CT[2], A = map.sites.A.center, B = map.sites.B.center;
  for (const [n, a, b, sp] of [['T->A', T, { x: A[0], y: A[1], z: A[2] + 150 }, 220], ['T->B', T, { x: B[0] + 130, y: B[1], z: B[2] + 60 }, 220], ['CT->A', C, { x: A[0], y: A[1], z: A[2] + 150 }, 225], ['CT->B', C, { x: B[0] + 130, y: B[1], z: B[2] + 60 }, 225], ['T->mid doors', T, { x: 30, y: -96, z: -380 }, 220], ['CT->mid doors', C, { x: 30, y: -96, z: -620 }, 225], ['T->long corner', T, { x: 1700, y: 0, z: 1400 }, 220], ['A->B (rotate)', { x: A[0], y: A[1], z: A[2] + 150 }, { x: B[0] + 130, y: B[1], z: B[2] + 60 }, 225]]) {
    const p = nav.path(a.x, a.y, a.z, b.x, b.y, b.z); if (!p) { console.log(n, 'NO PATH'); continue; }
    let d = 0; for (let i = 1; i < p.length; i++) { d += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z); const s = Math.ceil(Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z) / 6); for (let q = 0; q < s; q++) dot(p[i - 1].x + (p[i].x - p[i - 1].x) * q / s, p[i - 1].z + (p[i].z - p[i - 1].z) * q / s, n.startsWith('CT') ? [70, 130, 255] : n.startsWith('T') ? [255, 150, 30] : [255, 80, 200], 1); }
    console.log(n.padEnd(16), `${d.toFixed(0)} units, ${(d / sp).toFixed(1)} s, ${p.length} points`);
  }
}
writePNG(process.argv[2], N, N, rgb); process.exit(0);
