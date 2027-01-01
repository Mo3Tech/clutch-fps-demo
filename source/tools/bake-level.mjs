// Offline light baker. Path-traces sky light, bounced sunlight and lamps into a lightmap, per-vertex light for props,
// and ambient-cube probes for moving objects. Direct sunlight stays real-time in the game.
//   node bake-level.mjs [--spp 192] [--fast]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildMap } from '../src/sim/map.js';
import { SHOT } from '../src/sim/level.js';
import { albedoOf } from '../src/sim/surfaces.js';
import { packFaces, chartUV, probeColumns, LM_SCALE, PROBE_CELL, PROBE_N, PROBE_Y } from '../src/sim/atlas.js';

const SUN = [10, 9.0, 7.4], LAMP = 1.25;                       // irradiance of the sun facing it, lamp strength factor
const here = path.dirname(fileURLToPath(import.meta.url)), outDir = path.join(here, '..', 'assets', 'level');

export function sky(x, y, z, o) {                              // sky radiance without the sun disc (linear RGB)
  const t = Math.max(0, y), h = Math.pow(1 - t, 3.2), k = y < 0 ? 0.35 : 1;
  o[0] = (0.42 + 0.62 * h) * k; o[1] = (0.66 + 0.46 * h) * k; o[2] = (1.12 + 0.1 * h) * k; return o;
}

// ---------- BVH over triangles ----------
function buildBVH(tri, n) {
  const idx = new Uint32Array(n), cen = new Float32Array(n * 3), lo = new Float32Array(n * 3), hi = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { idx[i] = i; for (let k = 0; k < 3; k++) { const a = tri[i * 9 + k], b = tri[i * 9 + 3 + k], c = tri[i * 9 + 6 + k]; lo[i * 3 + k] = Math.min(a, b, c); hi[i * 3 + k] = Math.max(a, b, c); cen[i * 3 + k] = (lo[i * 3 + k] + hi[i * 3 + k]) / 2; } }
  const nb = [], nm = [], stack = [[0, n, -1, 0]];
  while (stack.length) {
    const [s, e, parent, side] = stack.pop(), id = nm.length / 2; if (parent >= 0) nm[parent * 2 + side] = id;
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], c0 = [Infinity, Infinity, Infinity], c1 = [-Infinity, -Infinity, -Infinity];
    for (let i = s; i < e; i++) { const t = idx[i] * 3; for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], lo[t + k]); b[k + 3] = Math.max(b[k + 3], hi[t + k]); c0[k] = Math.min(c0[k], cen[t + k]); c1[k] = Math.max(c1[k], cen[t + k]); } }
    nb.push(...b); nm.push(0, 0);
    if (e - s <= 4) { nm[id * 2] = s; nm[id * 2 + 1] = -(e - s); continue; }
    let best = Infinity, axis = 0, cut = 0; const B = 12;
    for (let k = 0; k < 3; k++) {
      const w = c1[k] - c0[k]; if (w < 1e-4) continue;
      const cnt = new Int32Array(B), bb = Array.from({ length: B }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      for (let i = s; i < e; i++) { const t = idx[i] * 3, q = Math.min(B - 1, ((cen[t + k] - c0[k]) / w * B) | 0); cnt[q]++; for (let a = 0; a < 3; a++) { if (lo[t + a] < bb[q][a]) bb[q][a] = lo[t + a]; if (hi[t + a] > bb[q][a + 3]) bb[q][a + 3] = hi[t + a]; } }
      const area = b => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return x < 0 ? 0 : x * y + y * z + z * x; }, R = new Float64Array(B); let acc = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], m = 0;
      for (let q = B - 1; q > 0; q--) { for (let a = 0; a < 3; a++) { acc[a] = Math.min(acc[a], bb[q][a]); acc[a + 3] = Math.max(acc[a + 3], bb[q][a + 3]); } m += cnt[q]; R[q] = area(acc) * m; }
      acc = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; m = 0;
      for (let q = 0; q < B - 1; q++) { for (let a = 0; a < 3; a++) { acc[a] = Math.min(acc[a], bb[q][a]); acc[a + 3] = Math.max(acc[a + 3], bb[q][a + 3]); } m += cnt[q]; const cost = area(acc) * m + R[q + 1]; if (cost < best && m > 0 && m < e - s) { best = cost; axis = k; cut = c0[k] + w * (q + 1) / B; } }
    }
    let i = s, j = e - 1;
    if (best < Infinity) while (i <= j) { if (cen[idx[i] * 3 + axis] < cut) i++; else { const t = idx[i]; idx[i] = idx[j]; idx[j--] = t; } }
    if (i === s || i === e) i = (s + e) >> 1;
    stack.push([i, e, id, 1], [s, i, id, 0]);
  }
  return { nb: Float32Array.from(nb), nm: Int32Array.from(nm), idx };
}
const shared = a => { const s = new SharedArrayBuffer(a.byteLength), o = new a.constructor(s); o.set(a); return o; };

function makeTracer({ T, nb, nm }) { // T: v0,e1,e2 per triangle in BVH order
  const st = new Int32Array(96), hit = { t: 0, tri: -1 };
  const ray = (ox, oy, oz, dx, dy, dz, tmax, any) => {
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12); let sp = 0, best = tmax, tri = -1; st[sp++] = 0;
    while (sp > 0) {
      const id = st[--sp], a = nm[id * 2], b = nm[id * 2 + 1];
      if (b < 0) {
        for (let k = a; k < a - b; k++) {
          const q = k * 9, e1x = T[q + 3], e1y = T[q + 4], e1z = T[q + 5], e2x = T[q + 6], e2y = T[q + 7], e2z = T[q + 8];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz; if (det > -1e-9 && det < 1e-9) continue;
          const inv = 1 / det, tx = ox - T[q], ty = oy - T[q + 1], tz = oz - T[q + 2], u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) continue;
          const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * inv; if (t > 1e-3 && t < best) { best = t; tri = k; if (any) { hit.t = t; hit.tri = k; return hit; } }
        }
        continue;
      }
      const box = c => { const o = c * 6; let t0 = (nb[o] - ox) * ix, t1 = (nb[o + 3] - ox) * ix, lo = t0 < t1 ? t0 : t1, hi = t0 < t1 ? t1 : t0; t0 = (nb[o + 1] - oy) * iy; t1 = (nb[o + 4] - oy) * iy; if (t0 < t1) { if (t0 > lo) lo = t0; if (t1 < hi) hi = t1; } else { if (t1 > lo) lo = t1; if (t0 < hi) hi = t0; } t0 = (nb[o + 2] - oz) * iz; t1 = (nb[o + 5] - oz) * iz; if (t0 < t1) { if (t0 > lo) lo = t0; if (t1 < hi) hi = t1; } else { if (t1 > lo) lo = t1; if (t0 < hi) hi = t0; } return lo <= hi && hi > 0 && lo < best ? Math.max(lo, 0) : Infinity; };
      const ta = box(a), tb = box(b);
      if (ta < tb) { if (tb < Infinity) st[sp++] = b; st[sp++] = a; } else { if (ta < Infinity) st[sp++] = a; if (tb < Infinity) st[sp++] = b; }
    }
    hit.t = best; hit.tri = tri; return hit;
  };
  return ray;
}

// ---------- worker ----------
if (!isMainThread) {
  const D = workerData, ray = makeTracer(D), { P, NN, E, Edir, owner, triChart, chartTab, triAlb, lamps, sun } = D, s3 = [0, 0, 0];
  const basis = (n, o) => { const s = n[2] >= 0 ? 1 : -1, a = -1 / (s + n[2]), b = n[0] * n[1] * a; o[0] = 1 + s * n[0] * n[0] * a; o[1] = s * b; o[2] = -s * n[0]; o[3] = b; o[4] = s + n[1] * n[1] * a; o[5] = -n[1]; return o; };
  const B = new Float64Array(6), C = [0, 0, 0];
  const radiance = (ox, oy, oz, dx, dy, dz, prev) => { // light arriving along a direction
    const h = ray(ox, oy, oz, dx, dy, dz, 1e5, false); if (h.tri < 0) { sky(dx, dy, dz, C); return C; }
    const k = h.tri, a = k * 3, c = triChart[k];
    if (c >= 0) { const q = c * 14, x = ox + dx * h.t, y = oy + dy * h.t, z = oz + dz * h.t; const u = Math.round(chartTab[q + 2] * Math.min(1, Math.max(0, (x * chartTab[q + 4] + y * chartTab[q + 5] + z * chartTab[q + 6] - chartTab[q + 7]) * chartTab[q + 8]))), v = Math.round(chartTab[q + 3] * Math.min(1, Math.max(0, (x * chartTab[q + 9] + y * chartTab[q + 10] + z * chartTab[q + 11] - chartTab[q + 12]) * chartTab[q + 13]))), t = ((chartTab[q + 1] + v) * 1024 + chartTab[q] + u) * 3; for (let i = 0; i < 3; i++) C[i] = triAlb[a + i] * (Edir[t + i] + prev[t + i]); }
    else { const sh = ray(ox + dx * (h.t - 0.5), oy + dy * (h.t - 0.5), oz + dz * (h.t - 0.5), sun[0], sun[1], sun[2], 1e5, true).tri < 0 ? 0.45 : 0; for (let i = 0; i < 3; i++) C[i] = triAlb[a + i] * (SUN[i] / Math.PI * sh + 0.35); }
    return C;
  };
  const lampAt = (x, y, z, n, o, rnd) => { for (let l = 0; l < lamps.length; l += 7) { const lx = lamps[l] + (rnd() - 0.5) * 9 - x, ly = lamps[l + 1] + (rnd() - 0.5) * 9 - y, lz = lamps[l + 2] + (rnd() - 0.5) * 9 - z, d2 = lx * lx + ly * ly + lz * lz; if (d2 > 490000) continue; const d = Math.sqrt(d2), c = n ? (lx * n[0] + ly * n[1] + lz * n[2]) / d : 1; if (c <= 0) continue; if (ray(x, y, z, lx / d, ly / d, lz / d, d - 11, true).tri >= 0) continue; const e = lamps[l + 6] * c / (d2 + 300) / Math.PI; o[0] += e * lamps[l + 3]; o[1] += e * lamps[l + 4]; o[2] += e * lamps[l + 5]; } };
  parentPort.on('message', ({ job, from, to, pass, spp, prev, out }) => {
    let seed = (from * 2654435761 + pass * 977) >>> 0; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = from; i < to; i++) {
      if (job === 'probe') { // six-sided ambient cube
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], acc = new Float64Array(18), w = new Float64Array(6);
        for (let s = 0; s < spp; s++) { const u = 2 * ((s + rnd()) / spp) - 1, a = rnd() * 6.2831853, r = Math.sqrt(1 - u * u), d = [r * Math.cos(a), u, r * Math.sin(a)]; const c = radiance(x, y, z, d[0], d[1], d[2], prev); for (let k = 0; k < 3; k++) { const f = d[k] > 0 ? k * 2 : k * 2 + 1, q = Math.abs(d[k]); w[f] += q; for (let m = 0; m < 3; m++) acc[f * 3 + m] += c[m] * q; } }
        const l = [0, 0, 0]; for (let q = 0; q < 6; q++) lampAt(x, y, z, null, l, rnd);
        for (let f = 0; f < 6; f++) for (let m = 0; m < 3; m++) out[i * 18 + f * 3 + m] = acc[f * 3 + m] / (w[f] || 1) + l[m] / 6 * 0.5;
        continue;
      }
      if (!owner[i]) continue;
      const n = [NN[i * 3], NN[i * 3 + 1], NN[i * 3 + 2]], x = P[i * 3] + n[0] * 0.35, y = P[i * 3 + 1] + n[1] * 0.35, z = P[i * 3 + 2] + n[2] * 0.35;
      if (job === 'direct') { const c = n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]; let v = 0; if (c > 0) for (let s = 0; s < 4; s++) { const j = 5; if (ray(x + (rnd() - 0.5) * j * (1 - Math.abs(n[0])), y + (rnd() - 0.5) * j * (1 - Math.abs(n[1])), z + (rnd() - 0.5) * j * (1 - Math.abs(n[2])), sun[0], sun[1], sun[2], 1e5, true).tri < 0) v += 0.25; } const l = [0, 0, 0]; for (let q = 0; q < 6; q++) lampAt(x, y, z, n, l, rnd); for (let k = 0; k < 3; k++) { out[i * 3 + k] = SUN[k] / Math.PI * Math.max(0, c) * v + l[k] / 6; E[i * 3 + k] = l[k] / 6; } continue; }
      basis(n, B); let r = 0, g = 0, b = 0; const o1 = rnd(), o2 = rnd();
      for (let s = 0; s < spp; s++) { const u = (s * 0.7548776662466927 + o1) % 1, a = ((s * 0.5698402909980532 + o2) % 1) * 6.2831853, q = Math.sqrt(u), lx = q * Math.cos(a), ly = q * Math.sin(a), lz = Math.sqrt(1 - u); const c = radiance(x, y, z, B[0] * lx + B[3] * ly + n[0] * lz, B[1] * lx + B[4] * ly + n[1] * lz, B[2] * lx + B[5] * ly + n[2] * lz, prev); r += c[0]; g += c[1]; b += c[2]; }
      out[i * 3] = r / spp; out[i * 3 + 1] = g / spp; out[i * 3 + 2] = b / spp;
    }
    parentPort.postMessage(to - from);
  });
}

// ---------- main ----------
if (isMainThread) {
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; }, fast = process.argv.includes('--fast'), SPP = arg('spp', fast ? 48 : 192), t00 = performance.now();
  const map = buildMap(), L = map.level, atlas = packFaces(L.faces), W = atlas.width, H = atlas.height; console.log(`atlas ${W}x${H}, ${L.faces.length} faces`);
  let readProp = null; const pg = path.join(here, 'props-geometry.mjs'); if (fs.existsSync(pg)) { try { readProp = (await import(pathToFileURL(pg))).readPropGeometry; } catch (e) { console.log('props reader not usable yet:', e.message); } }
  // vertex-lit meshes: generated scenery, then placed props
  const { placeProp } = await import('../src/sim/place.js'), verts = [], tv = [], tc = [], ta = [], missing = new Set();
  const addMesh = (p, n, idx, alb) => { verts.push({ p, n }); for (let i = 0; i < idx.length; i++) { const q = idx[i] * 3; tv.push(p[q], p[q + 1], p[q + 2]); } for (let i = 0; i < idx.length / 3; i++) { tc.push(-1); ta.push(...alb); } };
  L.faces.forEach((f, i) => { const alb = albedoOf(f.mat); for (let k = 1; k + 1 < f.v.length; k++) { tv.push(...f.v[0], ...f.v[k], ...f.v[k + 1]); tc.push(i); ta.push(...alb); } });
  for (const m of map.meshes) addMesh(m.p, m.n, m.i, albedoOf(m.mat, m.tint));
  for (const q of map.props) { let g = null; try { g = readProp && readProp(q.name, { part: 'all' }); } catch { /* not in the pack */ } if (!g) { missing.add(q.name); verts.push({ p: new Float32Array(0), n: new Float32Array(0) }); continue; } const r = placeProp(q, g.positions, g.normals); addMesh(r.p, r.n, g.indices, [0.25, 0.2, 0.15]); }
  if (missing.size) console.log('props without geometry yet:', [...missing].join(', '));
  const nT = tc.length, tri = Float32Array.from(tv), bvh = buildBVH(tri, nT), T = new Float32Array(nT * 9), tch = new Int32Array(nT), tal = new Float32Array(nT * 3);
  for (let k = 0; k < nT; k++) { const s = bvh.idx[k]; for (let a = 0; a < 3; a++) { T[k * 9 + a] = tri[s * 9 + a]; T[k * 9 + 3 + a] = tri[s * 9 + 3 + a] - tri[s * 9 + a]; T[k * 9 + 6 + a] = tri[s * 9 + 6 + a] - tri[s * 9 + a]; tal[k * 3 + a] = ta[s * 3 + a]; } tch[k] = tc[s]; }
  // sample points: lightmap texels first, then vertices
  const nTex = W * H, nV = verts.reduce((a, v) => a + v.p.length / 3, 0), total = nTex + nV, P = new Float32Array(total * 3), NN = new Float32Array(total * 3), owner = new Uint8Array(total), tab = new Float64Array(atlas.charts.length * 14); let bad = 0;
  atlas.charts.forEach((c, i) => {
    const n = L.faces[i].n; tab.set([c.x, c.y, c.w - 1, c.h - 1, ...c.U, c.u0, c.du > 0 ? 1 / c.du : 0, ...c.V, c.v0, c.dv > 0 ? 1 / c.dv : 0], i * 14); const inU = Math.min(1.2, c.du * 0.2), inV = Math.min(1.2, c.dv * 0.2);
    for (let b = 0; b < c.h; b++) for (let a = 0; a < c.w; a++) { const u = Math.min(c.du - inU, Math.max(inU, c.du * a / (c.w - 1))) + c.u0, v = Math.min(c.dv - inV, Math.max(inV, c.dv * b / (c.h - 1))) + c.v0, k = (c.y + b) * W + c.x + a; for (let q = 0; q < 3; q++) { P[k * 3 + q] = c.U[q] * u + c.V[q] * v + n[q] * c.d; NN[k * 3 + q] = n[q]; } const ins = L.inside(P[k * 3] + n[0] * 0.6, P[k * 3 + 1] + n[1] * 0.6, P[k * 3 + 2] + n[2] * 0.6, SHOT, 0, true); owner[k] = ins ? 0 : 1; if (ins) bad++; }
  });
  { let k = nTex; for (const v of verts) for (let i = 0; i < v.p.length; i += 3, k++) { P.set(v.p.subarray(i, i + 3), k * 3); NN.set(v.n.subarray(i, i + 3), k * 3); owner[k] = 1; } }
  console.log(`${nT} triangles, ${(nTex / 1e6).toFixed(2)}M texels (${bad} buried), ${nV} vertices, setup ${((performance.now() - t00) / 1000).toFixed(1)}s`);
  const mk = n => new Float32Array(new SharedArrayBuffer(n * 4)), Edir = mk(total * 3), lampE = mk(total * 3); let prev = mk(total * 3), next = mk(total * 3);
  const lamps = Float64Array.from(map.lights.flatMap(l => [l.x, l.y - 4, l.z, ...l.color, l.power * LAMP * Math.PI])), cols = probeColumns(map), pp = []; cols.forEach((y, i) => { if (y !== null) for (const h of PROBE_Y) pp.push(-2048 + (i % PROBE_N + 0.5) * PROBE_CELL, y + h, -2048 + ((i / PROBE_N | 0) + 0.5) * PROBE_CELL); });
  const base = { T: shared(T), nb: shared(bvh.nb), nm: shared(bvh.nm), triChart: shared(tch), triAlb: shared(tal), chartTab: shared(tab), lamps: shared(lamps), sun: map.sun, E: lampE, Edir }, sP = shared(P), sN = shared(NN), sO = shared(owner), sPP = shared(Float32Array.from(pp));
  const nW = Math.max(2, Math.min(os.cpus().length - 2, 10)), run = (job, count, extra, data) => new Promise(res => { // simple chunk queue
    const ws = Array.from({ length: nW }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { ...base, ...data } })); let at = 0, done = 0; const step = job === 'probe' ? 64 : 2048;
    for (const w of ws) { const give = () => { if (at >= count) return; const from = at; at = Math.min(count, at + step); w.postMessage({ job, from, to: at, ...extra }); }; w.on('message', n => { done += n; if (done >= count) { for (const q of ws) q.terminate(); res(); } else give(); }); give(); }
  });
  const main = { P: sP, NN: sN, owner: sO };
  await run('direct', total, { pass: 0, out: Edir }, main);
  const fixBuried = a => { for (const c of atlas.charts) for (let it = 0; it < 60; it++) { let left = 0; const set = []; for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) { const k = (c.y + y) * W + c.x + x; if (sO[k] === 0 && !c.done?.[y * c.w + x]) { let n = 0, s = [0, 0, 0]; for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= c.w || Y >= c.h) continue; const q = (c.y + Y) * W + c.x + X; if (sO[q] || c.done?.[Y * c.w + X]) { n++; for (let m = 0; m < 3; m++) s[m] += a[q * 3 + m]; } } if (n) set.push([k, y * c.w + x, s.map(v => v / n)]); else left++; } } if (!set.length) break; c.done ||= new Uint8Array(c.w * c.h); for (const [k, d, s] of set) { a.set(s, k * 3); c.done[d] = 1; } if (!left) break; } for (const c of atlas.charts) c.done = null; };
  for (let pass = 1; pass <= 3; pass++) { const spp = pass === 3 ? SPP : Math.ceil(SPP / 3); await run('indirect', pass === 3 ? total : nTex, { pass, spp, prev, out: next }, main); fixBuried(next); [prev, next] = [next, prev]; console.log(`pass ${pass} (${spp} spp) ${((performance.now() - t00) / 1000).toFixed(1)}s`); }
  const probes = mk(pp.length / 3 * 18); await run('probe', pp.length / 3, { pass: 9, spp: fast ? 128 : 512, prev, out: probes }, { ...main, P: sPP });
  // final = indirect + direct lamp light, light 3x3 blur inside each chart, sqrt-encoded with dithering
  const fin = new Float32Array(total * 3); for (let i = 0; i < total * 3; i++) fin[i] = prev[i] + lampE[i]; fixBuried(fin); const rgb = new Uint8Array(nTex * 3), enc = (v, d) => Math.max(0, Math.min(255, Math.round(Math.sqrt(Math.min(1, Math.max(0, v) / LM_SCALE)) * 255 + d)));
  for (const c of atlas.charts) for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) { let w = 0; const s = [0, 0, 0]; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const X = x + u, Y = y + v; if (X < 0 || Y < 0 || X >= c.w || Y >= c.h) continue; const q = (u ? 1 : 2) * (v ? 1 : 2), k = ((c.y + Y) * W + c.x + X) * 3; w += q; for (let m = 0; m < 3; m++) s[m] += fin[k + m] * q; } const k = ((c.y + y) * W + c.x + x) * 3, d = Math.random() - 0.5; for (let m = 0; m < 3; m++) rgb[k + m] = enc(s[m] / w, d); }
  fs.mkdirSync(outDir, { recursive: true }); const raw = path.join(os.tmpdir(), 'clutch-lm.rgb'); fs.writeFileSync(raw, rgb);
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-i', raw, '-pix_fmt', 'bgra', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', path.join(outDir, 'lightmap.webp')]); fs.rmSync(raw);
  const vb = new Uint8Array(nV * 3); for (let i = 0; i < nV * 3; i++) vb[i] = enc(fin[nTex * 3 + i], 0); const pb = new Uint8Array(probes.length); for (let i = 0; i < pb.length; i++) pb[i] = enc(probes[i], 0);
  const colB = Float32Array.from(cols, y => y === null ? 1e6 : y), head = Uint32Array.from([0x434C5631, W, H, nV, pb.length, L.faces.length, map.props.length]);
  fs.writeFileSync(path.join(outDir, 'baked.bin'), zlib.deflateRawSync(Buffer.concat([Buffer.from(head.buffer), Buffer.from(colB.buffer), Buffer.from(pb), Buffer.from(vb)]), { level: 9 }));
  for (const f of ['lightmap.webp', 'baked.bin']) console.log(f, (fs.statSync(path.join(outDir, f)).size / 1024).toFixed(0), 'KB'); console.log(`done in ${((performance.now() - t00) / 1000).toFixed(1)}s`); process.exit(0);
}
