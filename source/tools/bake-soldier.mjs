// Offline baker for the soldiers: node tools/bake-soldier.mjs [--size 1024] [--fast]
//   signed distance field -> surface nets -> simplify -> UV atlas -> baked normal / AO / roughness / albedo / tint masks -> assets/soldier/*.bin
// Everything is modelled in code below, no external art. Needs (dev only) meshoptimizer + watlas in SOLDIER_DEPS and Chrome for WebP encoding.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { B, NB, BIND, bind, GRIP_R, GRIP_R_AXIS, GRIP_L, GRIP_L_AXIS } from '../src/art/soldier-rig.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEPS = process.env.SOLDIER_DEPS || 'C:\\Users\\user\\AppData\\Local\\Temp\\opencode\\clutch-work\\soldier\\node_modules';

// =============================================================================================== maths and noise
const sq = Math.sqrt, abs = Math.abs, min = Math.min, max = Math.max, sin = Math.sin, cos = Math.cos, PI = Math.PI, D = PI / 180;
const cl = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const st = (a, b, x) => { const t = cl((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smin = (a, b, k) => { const h = k - abs(a - b); return h > 0 ? min(a, b) - h * h / (4 * k) : min(a, b); };
const smax = (a, b, k) => { const h = k - abs(a - b); return h > 0 ? max(a, b) + h * h / (4 * k) : max(a, b); };
const len = (x, y, z) => sq(x * x + y * y + z * z);

const PERM = new Uint8Array(512);
{ let s = 20261; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, p = Array.from({ length: 256 }, (_, i) => i); for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const GX = [1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0, 1, 0, -1, 0], GY = [1, 1, -1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1], GZ = [0, 0, 0, 0, 1, 1, -1, -1, 1, 1, -1, -1, 0, 1, 0, -1];
function noise(x, y, z) { // Perlin gradient noise, about -0.9..0.9
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z); x -= X; y -= Y; z -= Z;
  const u = x * x * x * (x * (x * 6 - 15) + 10), v = y * y * y * (y * (y * 6 - 15) + 10), w = z * z * z * (z * (z * 6 - 15) + 10);
  const a = PERM[X & 255] + (Y & 255), b = PERM[(X + 1) & 255] + (Y & 255), zi = Z & 255;
  const aa = PERM[a & 511] + zi, ab = PERM[(a + 1) & 511] + zi, ba = PERM[b & 511] + zi, bb = PERM[(b + 1) & 511] + zi;
  const g = (h, x, y, z) => { h = PERM[h & 511] & 15; return GX[h] * x + GY[h] * y + GZ[h] * z; };
  return mix(mix(mix(g(aa, x, y, z), g(ba, x - 1, y, z), u), mix(g(ab, x, y - 1, z), g(bb, x - 1, y - 1, z), u), v), mix(mix(g(aa + 1, x, y, z - 1), g(ba + 1, x - 1, y, z - 1), u), mix(g(ab + 1, x, y - 1, z - 1), g(bb + 1, x - 1, y - 1, z - 1), u), v), w);
}
const fbm = (x, y, z) => noise(x, y, z) * 0.6 + noise(x * 2.1 + 7, y * 2.1, z * 2.1) * 0.3 + noise(x * 4.3, y * 4.3 + 3, z * 4.3) * 0.15;
// Cloth folds: rounded ridges with wide valleys. fu = frequency across the folds, fv = along them. About -0.5..0.7
const ridge = (n, soft) => 0.75 - 2.3 * sq(n * n + soft);
function folds(u, v, w, fu, fv, seed) { const q = noise(u * 0.17 + seed, v * 0.21, w * 0.21) * 0.9; return ridge(noise(u * fu + q + seed * 3.7, v * fv, w * fv + seed), 0.0025); }
const creases = (u, v, w, s) => st(-0.12, 0.3, noise(u * 0.16 + s, v * 0.16, w * 0.16)) * (0.055 * folds(u, v, w, 0.85, 0.24, s) + 0.02 * folds(u * 0.8 + v * 0.6, v, w, 1.25, 0.35, s + 13));

// =============================================================================================== primitives
function seg(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) { // capsule with a changing radius
  const x = px - ax, y = py - ay, z = pz - az, dx = bx - ax, dy = by - ay, dz = bz - az, h = cl((x * dx + y * dy + z * dz) / (dx * dx + dy * dy + dz * dz), 0, 1);
  return len(x - dx * h, y - dy * h, z - dz * h) - ra - (rb - ra) * h;
}
const ell = (x, y, z, a, b, c) => { const k0 = len(x / a, y / b, z / c), k1 = len(x / (a * a), y / (b * b), z / (c * c)); return k1 < 1e-9 ? -min(a, b, c) : k0 * (k0 - 1) / k1; };
function box(x, y, z, a, b, c, r) { const qx = abs(x) - a + r, qy = abs(y) - b + r, qz = abs(z) - c + r; return len(max(qx, 0), max(qy, 0), max(qz, 0)) + min(max(qx, qy, qz), 0) - r; }
// Local frame: origin plus yaw/pitch/roll in degrees. Returns a function that evaluates g in local coordinates.
function at(o, yaw, pitch, roll, g) {
  const cy = cos(yaw * D), sy = sin(yaw * D), cx = cos(pitch * D), sx = sin(pitch * D), cz = cos(roll * D), sz = sin(roll * D);
  const a = cy * cz + sy * sx * sz, b = cx * sz, c = -sy * cz + cy * sx * sz, d = -cy * sz + sy * sx * cz, e = cx * cz, f = sy * sz + cy * sx * cz, h = sy * cx, i = -sx, j = cy * cx, [ox, oy, oz] = o;
  return (x, y, z) => { x -= ox; y -= oy; z -= oz; return g(a * x + b * y + c * z, d * x + e * y + f * z, h * x + i * y + j * z); };
}
// Smooth table lookup over y: rows = [y, v1, v2, ...] with rising y
function table(rows) {
  const K = rows[0].length - 1, y0 = rows[0][0], y1 = rows[rows.length - 1][0], n = Math.ceil((y1 - y0) * 8) + 1, d = new Float64Array((n + 1) * K);
  for (let i = 0; i <= n; i++) {
    const y = min(y1, y0 + i / 8); let s = 0; while (s < rows.length - 2 && y > rows[s + 1][0]) s++;
    const a = rows[max(0, s - 1)], b = rows[s], c = rows[s + 1], e = rows[min(rows.length - 1, s + 2)], h = c[0] - b[0], t = (y - b[0]) / h;
    for (let k = 1; k <= K; k++) {
      const m0 = s > 0 ? (c[k] - a[k]) / (c[0] - a[0]) * h : c[k] - b[k], m1 = s < rows.length - 2 ? (e[k] - b[k]) / (e[0] - b[0]) * h : c[k] - b[k], t2 = t * t, t3 = t2 * t;
      d[i * K + k - 1] = (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1;
    }
  }
  return { y0, n, K, d };
}
const tab = (T, y, k) => { const f = cl((y - T.y0) * 8, 0, T.n - 0.001), i = f | 0, t = f - i, o = i * T.K + k; return T.d[o] * (1 - t) + T.d[o + T.K] * t; };
// Distance to an elliptical (e = 2) or boxier (e > 2) cross-section
function oval(x, z, a, b, e) {
  const r = sq(x * x + z * z); if (r < 1e-6) return -min(a, b);
  const k = e === 2 ? sq(x * x / (a * a) + z * z / (b * b)) : Math.pow(Math.pow(abs(x) / a, e) + Math.pow(abs(z) / b, e), 1 / e);
  return r - r / k;
}

// =============================================================================================== materials
const M = { TOP: 0, PANTS: 1, VEST: 2, POUCH: 3, STRAP: 4, PLASTIC: 5, BOOT: 6, SOLE: 7, GLOVE: 8, SKIN: 9, HELMET: 10, MASK: 11, GLASS: 12, METAL: 13, HAIR: 14, EYE: 15, SCARF: 16, HAT: 17 };
const NM = 18;
const PAL = {
  CT: { TOP: '333f57', PANTS: '2b3549', VEST: '3a3c42', POUCH: '42444a', STRAP: '303136', PLASTIC: '2c2d30', BOOT: '2b2a2b', SOLE: '211f1e', GLOVE: '333539', SKIN: 'b08b76', HELMET: '3b4048', MASK: '2f3238', GLASS: '1a2230', METAL: '55565a', HAIR: '2a211b', EYE: 'a89f94', SCARF: '2f3238', HAT: '2f3238' },
  T: { TOP: '82755a', PANTS: 'a8906a', VEST: '655b3f', POUCH: '6e6343', STRAP: '51492f', PLASTIC: '35332c', BOOT: '75573a', SOLE: '3b3026', GLOVE: '4f4030', SKIN: 'ab866c', HELMET: '655b3f', MASK: '4a4436', GLASS: '191b1d', METAL: '6a675f', HAIR: '2a1f18', EYE: 'a89f94', SCARF: 'cbbb9b', HAT: '6f6547' }
};
const ROUGH = [0.92, 0.92, 0.86, 0.86, 0.8, 0.5, 0.62, 0.9, 0.78, 0.52, 0.62, 0.95, 0.12, 0.38, 0.6, 0.15, 0.95, 0.93];
const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)), toSrgb = c => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const hex = h => [0, 2, 4].map(i => toLin(parseInt(h.slice(i, i + 2), 16) / 255));

// =============================================================================================== body shape shared by both teams
const TORSO = table([ // y, half width, half depth, centre z
  [32, 5.2, 4.0, 1.0], [35, 6.7, 4.9, 1.15], [38, 6.95, 5.05, 1.15], [41, 6.5, 4.6, 0.95], [45, 6.2, 4.4, 0.7], [49, 6.75, 4.75, 0.65], [53, 7.45, 5.1, 0.75], [56, 7.5, 4.85, 0.9], [58.5, 6.5, 4.1, 1.05], [60.5, 4.4, 3.3, 1.05], [63, 2.9, 2.8, 0.9]]);
const LEG = table([ // y, centre x, centre z, half width, half depth of the trouser leg
  [7, 4.78, 1.05, 2.35, 2.55], [8.2, 4.76, 1.05, 2.75, 2.95], [9.6, 4.75, 1.0, 3.05, 3.2], [11.5, 4.7, 0.9, 2.95, 3.25], [14.5, 4.6, 0.65, 2.95, 3.4], [17, 4.55, 0.15, 2.95, 3.2], [19.6, 4.5, -0.3, 3.05, 3.25], [22, 4.4, -0.2, 3.2, 3.5], [26, 4.22, 0.05, 3.6, 4.1], [30, 4.05, 0.35, 3.95, 4.6], [34, 3.85, 0.65, 4.1, 4.95], [39, 3.6, 0.9, 3.9, 4.9]]);
const SH = bind('armR'), EL = bind('foreR'), WR = bind('handR'), TOE = bind('toeR');
const UPV = [EL[0] - SH[0], EL[1] - SH[1], EL[2] - SH[2]], FOV = [WR[0] - EL[0], WR[1] - EL[1], WR[2] - EL[2]], UPL = len(...UPV), FOL = len(...FOV);
const along = (x, y, z, a, v, l) => ((x - a[0]) * v[0] + (y - a[1]) * v[1] + (z - a[2]) * v[2]) / l; // inches along a segment
function limb(x, y, z, a, v, l, r0, r1, r2, r3) { // capsule-like limb with radii at 0, 1/3, 2/3, 1
  const t = cl(along(x, y, z, a, v, l) / l, 0, 1), d = len(x - a[0] - v[0] * t, y - a[1] - v[1] * t, z - a[2] - v[2] * t), q = t * 3;
  const r = q < 1 ? mix(r0, r1, st(0, 1, q)) : q < 2 ? mix(r1, r2, st(0, 1, q - 1)) : mix(r2, r3, st(0, 1, q - 2)); return d - r;
}
const torsoD = (x, y, z, grow) => { const a = tab(TORSO, y, 0) + grow, b = tab(TORSO, y, 1) + grow, c = tab(TORSO, y, 2); return smax(oval(x, z - c, a, b, 2.5), max(31 - y, y - 64), 1.5); };
const shoulderD = (x, y, z, grow) => seg(abs(x), y, z, 2.2, 60.0, 1.05, 7.4, 58.3, 0.6, 1.9 + grow, 2.72 + grow);
const legD = (ax, y, z, grow) => { const cx = tab(LEG, y, 0), cz = tab(LEG, y, 1); return smax(oval(ax - cx, z - cz, tab(LEG, y, 2) + grow, tab(LEG, y, 3) + grow, 2.2), max(6.9 - y, y - 40), 1); };

// Trouser folds: stacked rings above the boots and around the knees, diagonal pulls from the crotch
function legFolds(x, y, z, amp) {
  const s = x > 0 ? 11.3 : 4.1, ax = abs(x), stack = st(16, 9, y) * 0.9, knee = Math.exp(-(((y - 19.5) / 5) ** 2)) * (z > -1.5 ? 1 : 0.35), hip = st(26, 35, y);
  const rings = folds(y + (z - ax * 0.3) * 0.25, ax, z, 0.62, 0.16, s), diag = folds(y * 0.75 + (ax - 4) * 0.75 + z * 0.2, ax, z, 0.42, 0.14, s + 5), long = folds(ax * 0.8 + z * 0.5, y * 0.35, z, 0.38, 0.3, s + 9);
  return amp * (rings * (stack * 0.42 + knee * 0.28) + diag * (hip * 0.24 + 0.07) + long * 0.09);
}
function armFolds(x, y, z, amp) {
  const s = x > 0 ? 21.7 : 33.3, ax = abs(x), u = along(ax, y, z, SH, UPV, UPL), f = along(ax, y, z, EL, FOV, FOL), onF = f > 0;
  const t = onF ? UPL + f : u, el = Math.exp(-(((t - UPL) / 3.6) ** 2)), pit = Math.exp(-(((t - 1.5) / 3.5) ** 2));
  const a = folds(t + (ax - 12) * 0.3, y, z, 0.6, 0.2, s), b = folds(t * 0.6 + y * 0.6, ax, z, 0.4, 0.18, s + 3);
  return amp * (a * (0.13 + el * 0.25) + b * (0.1 + pit * 0.16));
}
function torsoFolds(x, y, z, amp) { const a = folds(y + x * 0.35, x, z, 0.42, 0.13, 51.2), b = folds(y * 0.5 - abs(x) * 0.7, x, z, 0.36, 0.12, 63.9); return amp * (a * 0.2 * st(52, 42, y) + b * 0.2 + 0.02); }

// ---- hands. Right hand wraps a pistol grip, left hand wraps a handguard. Returned in bind space.
function makeHand(right) {
  const o = right ? WR : [-WR[0], WR[1], WR[2]], P = [];
  const cap = (a, b, ra, rb, g, tip) => P.push({ a, b, ra, rb, g, tip });
  if (right) {
    const Y = [1.28, 0.43, -0.43, -1.25], tilt = y => -0.36 * y, top = [0.1, 0.05, 0.02, -0.02];
    for (let i = 0; i < 4; i++) { const y = Y[i], k = [top[i], y, -3.55 + tilt(y) + (i === 3 ? 0.25 : 0)]; cap([0, y * 0.45, -0.3], k, 0.78, 0.56, 0); P[i].k = k; }
    const ix = P[0].k; cap(ix, [-0.3, 1.4, -5.15], 0.5, 0.44, 1); cap([-0.3, 1.4, -5.15], [-0.95, 1.22, -5.95], 0.44, 0.4, 2, 1); cap([-0.95, 1.22, -5.95], [-1.5, 1.15, -5.9], 0.4, 0.36, 2, 1);
    for (let i = 1; i < 4; i++) { const y = Y[i], t = tilt(y), r = i === 3 ? 0.4 : 0.46, q = [[-0.72, y - 0.05, -4.42 + t], [-1.95, y - 0.08, -4.32 + t], [-2.5, y - 0.1, -3.3 + t]]; cap(P[i].k, q[0], r + 0.05, r, 1); cap(q[0], q[1], r, r - 0.03, 2, 1); cap(q[1], q[2], r - 0.03, r - 0.06, 2, 1); }
    cap([-0.15, 0.75, -0.7], [-0.75, 1.55, -2.1], 0.72, 0.56, 0); cap([-0.75, 1.55, -2.1], [-1.85, 1.95, -3.2], 0.52, 0.45, 0); cap([-1.85, 1.95, -3.2], [-2.35, 1.85, -4.2], 0.44, 0.38, 0, 1);
  } else {
    const b = GRIP_L_AXIS, c = [0, b[2], -b[1]], C = [GRIP_L[0] - o[0], GRIP_L[1] - o[1], GRIP_L[2] - o[2]]; // c = b x n, fingers start along +c and curl towards +n (+X)
    const pt = (s, n, k) => [C[0] + n, C[1] + b[1] * s + c[1] * k, C[2] + b[2] * s + c[2] * k], S = [1.3, 0.45, -0.42, -1.22];
    for (let i = 0; i < 4; i++) {
      const s = S[i], r = i === 3 ? 0.4 : 0.47, k = pt(s, -1.42, 0.5); cap([0, 0.9 - i * 0.55, -0.35], k, 0.78, 0.56, 0); P[P.length - 1].k = k;
      const q = [pt(s, -1.05, 1.35), pt(s, 0.05, 1.68), pt(s, 1.0, 1.2), pt(s, 1.35, 0.45)]; cap(k, q[0], r + 0.06, r + 0.02, 1); cap(q[0], q[1], r + 0.02, r, 1); cap(q[1], q[2], r, r - 0.04, 2, 1); cap(q[2], q[3], r - 0.04, r - 0.08, 2, 1);
    }
    cap([0.15, 0.8, -0.7], pt(1.5, -1.15, -0.95), 0.72, 0.56, 0); cap(pt(1.5, -1.15, -0.95), pt(1.75, -0.1, -1.5), 0.52, 0.45, 0); cap(pt(1.75, -0.1, -1.5), pt(1.9, 0.85, -1.25), 0.44, 0.38, 0, 1);
  }
  for (const p of P) { p.a = p.a.map((v, i) => v + o[i]); p.b = p.b.map((v, i) => v + o[i]); if (p.k) p.k = p.k.map((v, i) => v + o[i]); }
  const info = { d: 0, g: 0, tip: 0 };
  return {
    P, o, info,
    f(x, y, z) { let d = 99, palm = 99; info.g = 0; info.tip = 0; let best = 99; for (const p of P) { const e = seg(x, y, z, p.a[0], p.a[1], p.a[2], p.b[0], p.b[1], p.b[2], p.ra, p.rb); if (p.g === 0) palm = smin(palm, e, 0.45); else d = smin(d, e, 0.1); if (e < best) { best = e; info.g = p.g; info.tip = p.tip || 0; } } return smin(palm, d, 0.28); }
  };
}
const HAND_R = makeHand(true), HAND_L = makeHand(false);

// ---- boots (right side, mirrored)
function bootD(ax, y, z) {
  const x = ax - 4.85 - (z < 0 ? -z * 0.045 : 0);
  const shaft = smax(oval(x + 0.05, z - 1.1, 2.3, 2.5, 2), max(1.5 - y, y - 9.2), 0.4);
  const upper = smin(seg(x, y, z, 0, 3.0, 1.5, 0, 1.75, -4.6, 2.25, 1.75), seg(x, y, z, 0, 1.7, -4.2, 0.1, 1.45, -6.3, 1.8, 1.5), 0.8);
  const heel = seg(x, y, z, 0, 2.2, 1.9, 0, 4.5, 1.6, 2.0, 2.1);
  let d = smin(smin(shaft, upper, 1.5), heel, 1.2);
  const tongue = seg(x, y, z, 0, 9.6, -0.9, 0, 4.4, -1.75, 0.95, 0.9), cuff = len(max(oval(x + 0.05, z - 1.1, 2.42, 2.62, 2), 0), max(abs(y - 8.7) - 0.35, 0), 0) - 0.28; d = smin(d, tongue, 0.5);
  const lace = Math.exp(-((x / 0.95) ** 4)) * st(-3.6, -2.4, z) * st(3.0, 3.8, y) * st(0.55, 1, abs(cos((y - z * 0.5) * 2.45)));
  d = smin(d, cuff, 0.25) - lace * 0.13 - 0.07 * st(-4.6, -4.9, z) - 0.06 * st(5.2, 4.9, y + abs(x) * 0.2) * st(0.6, 1.0, z);
  return smax(d, 0.9 - y, 0.3);
}
function soleD(ax, y, z) {
  const x = ax - 4.85 - (z < 0 ? -z * 0.045 : 0), w = z > -1 ? mix(1.78, 1.95, st(-1, 3, z)) : mix(2.25, 1.78, st(-4, -1, z));
  const t = cl((z - 2.1) / -8.3, 0, 1), d2 = sq(x * x + (z - 2.1 + 8.3 * t) ** 2) - w * 1.02 + (z < -5 ? 0.18 : 0);
  return smax(d2, abs(y - 0.62 - (z < -5.6 ? (-z - 5.6) * 0.12 : 0)) - 0.6, 0.18);
}

// =============================================================================================== parts
// { f, mat, c, r (bounding sphere), mir (|x| space), det (extra bump, only baked into the normal map), sk (skinning rule) }
const part = (o) => o;
const webbing = (y, u) => { const t = ((y % 1.5) + 1.5) % 1.5, b = st(0.12, 0.2, t) * st(1.1, 1.02, t), s = ((u % 1.5) + 1.5) % 1.5; return b * 0.07 * (1 - 0.6 * st(0.09, 0.03, abs(s - 0.75))); };
const stitch = (d, w = 0.05) => -0.035 * st(w * 1.8, w * 0.6, abs(d));

function pouch(o, yaw, pitch, a, b, c, { mat = M.POUCH, flap = true, mag = false, roll = 0, sk = 'torso', mir = true, r = 0.28 } = {}) {
  const f = at(o, yaw, pitch, roll, (x, y, z) => {
    let d = box(x, y, z, a, b, c, r) - 0.06 * cl(1 - (x / a) ** 2, 0, 1) * cl(1 - (y / b) ** 2, 0, 1);
    if (flap) d = min(d, box(x, y - b * 0.62, z + 0.14, a + 0.1, b * 0.42, c + 0.1, 0.2)); return d;
  });
  const det = at(o, yaw, pitch, roll, (x, y, z) => {
    let h = stitch(abs(x) - a + 0.3) + stitch(y + b - 0.3); if (flap) h += stitch(y - b * 0.28) + 0.08 * st(0.55, 0.45, abs(x)) * st(b * 0.66, b * 0.58, y) * st(-b * 0.3, -b * 0.22, y) * (z < 0 ? 1 : 0); return h;
  });
  const list = [part({ f, det, mat, c: o, r: len(a, b, c) + 0.5, mir, sk })];
  if (mag) { const g = at(o, yaw, pitch, roll, (x, y, z) => box(x, y - b - 0.35, z - 0.05, a * 0.78, 0.95, c * 0.52, 0.14)); list.push(part({ f: g, mat: M.PLASTIC, c: o, r: len(a, b + 1.4, c), mir, sk })); }
  return list;
}
function band(o) { return part(o); }

function bodyParts(team) {
  const CT = team === 'CT', L = [];
  const jacket = CT ? 0 : 0.55;
  // ---- clothes: one continuous surface from neck to ankles and wrists
  const sleeveEnd = CT ? UPL + FOL * 0.9 : UPL + FOL * 0.34; // T: rolled sleeves
  const clothes = (x, y, z) => {
    const ax = abs(x); let d = smin(torsoD(x, y, z, jacket * 0.9), shoulderD(x, y, z, 0.05 + jacket * 0.6), 2);
    if (y < 46) d = smin(d, legD(ax, y, z, CT ? 0.05 : 0.2), 1.8);
    if (ax > 4) {
      const up = limb(ax, y, z, SH, UPV, UPL, 2.78 + jacket * 0.45, 2.8 + jacket * 0.5, 2.5 + jacket * 0.5, 2.3 + jacket * 0.4), fo = CT ? limb(ax, y, z, EL, FOV, FOL, 2.35, 2.45, 2.0, 1.7) : limb(ax, y, z, EL, FOV, FOL, 1.95, 2.05, 1.6, 1.25);
      d = smin(d, smin(up, fo, 0.9), 1.5);
    }
    return d;
  };
  const onArm = (x, y, z) => { const ax = abs(x); if (y < 42 && z > -6) return false; return ax > 8.2 || (ax > 6.5 && along(ax, y, z, SH, UPV, UPL) > 1.5); };
  const armT = (x, y, z) => { const ax = abs(x), f = along(ax, y, z, EL, FOV, FOL); return f > 0 ? UPL + f : along(ax, y, z, SH, UPV, UPL); };
  const bare = (x, y, z) => !CT && onArm(x, y, z) && y < 53 && along(abs(x), y, z, EL, FOV, FOL) > FOL * 0.3;
  L.push(part({
    f(x, y, z) {
      const d = clothes(x, y, z); if (d > 1.2) return d;
      const arm = st(6.8, 9, abs(x)) * (y > 40 ? 1 : 0), leg = st(41, 36, y) * (1 - arm), amp = CT ? 0.9 : 1.15; let h = 0;
      if (arm > 0) { if (bare(x, y, z)) h += 0.05 * noise(x * 0.5, y * 0.5, z * 0.5); else h += arm * armFolds(x, y, z, amp); }
      if (leg > 0) h += leg * legFolds(x, y, z, amp); if (arm < 1 && leg < 1) h += (1 - arm) * (1 - leg) * torsoFolds(x, y, z, amp) * (CT && y > 51 && abs(x) < 6.5 ? 0.25 : 1);
      return (d - h) * 0.85;
    },
    mat(x, y, z) { if (bare(x, y, z)) return M.SKIN; return y < (CT ? 41 : 36) && !onArm(x, y, z) ? M.PANTS : M.TOP; },
    det(x, y, z) { // small creases and seams
      const ax = abs(x), arm = onArm(x, y, z); let h = bare(x, y, z) ? 0.008 * noise(x * 4, y * 4, z * 4) : creases(arm ? armT(x, y, z) : y + ax * 0.3, arm ? y : ax, z, x > 0 ? 7 : 2);
      if (y < 40 && ax < 9) { h += stitch(z - tab(LEG, y, 1) - 0.4, 0.06) * (ax > 6 || ax < 3 ? 1.3 : 0); }
      else if (ax > 8) { const ex = (ax - EL[0]); h += stitch(ex + 2.2, 0.05) * (y < 50 ? 0.6 : 0); }
      if (!CT && ax < 7 && y > 36 && z < 0) h += stitch(ax - 0.75) + st(0.35, 0.2, ax) * 0.05;
      return h;
    },
    c: [0, 34, -4], r: 46, sk: 'body'
  }));
  // collar
  L.push(part({ f: (x, y, z) => { const r = sq(x * x * 0.95 + (z - 0.75) ** 2 * 1.1) - (CT ? 3.15 : 3.5) - (y - 61) * (CT ? 0.05 : 0.28), q = (y - 61.1 + z * 0.12) / (CT ? 1.15 : 1.5); return (sq(r * r + 0.0001) - 0.34 + max(0, q * q - 0.6) * 0.6) * 0.8; }, mat: M.TOP, c: [0, 61, 0.7], r: 5.5, sk: 'torso' }));
  if (!CT) { // jacket hem over the hips, rolled sleeves
    L.push(part({ f: (x, y, z) => { const e = (y - 34.2 + 0.5 * noise(x * 0.3, 1.7, z * 0.3)), flare = 0.95 + st(41, 33, y) * 0.55, d = torsoD(x, max(y, 35), z, flare) - folds(x * 0.9 + z * 0.4, y * 0.25, z, 0.34, 0.3, 71) * 0.3 * st(42, 35, y); return smax(d, max(-e, y - 42.5), 0.25); }, det: (x, y, z) => stitch(y - 35) + creases(y * 0.6 + abs(x) * 0.5, x, z, 5), mat: M.TOP, c: [0, 38.5, 1], r: 10.5, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => { const f = along(x, y, z, EL, FOV, FOL) - FOL * 0.3, r = len(x - EL[0] - FOV[0] * 0.3, y - EL[1] - FOV[1] * 0.3, z - EL[2] - FOV[2] * 0.3), rad = sq(max(0, r * r - f * f)); return len(max(abs(f) - 0.55, 0), rad - 2.3 - 0.12 * noise(x, y, z)) - 0.42; }, mat: M.TOP, c: [13.5, 49.4, -8.1], r: 3.9, mir: 1, sk: 'body' }));
  }
  // ---- boots
  L.push(part({ f: bootD, det: (ax, y, z) => { const x = ax - 4.85; let h = 0; h += 0.02 * folds(y * 0.9 + x * 0.3, x, z, 1.1, 0.4, 44) * st(3.5, 5, y); h += stitch(abs(x) - 1.3, 0.06) * (z < 0 ? 1.5 : 0) + stitch(y - 3.1 + z * 0.1, 0.05) * (z > -3 ? 1 : 0); return h; }, mat: M.BOOT, c: [4.9, 4, -1.5], r: 8.2, mir: 1, sk: 'boot' }));
  L.push(part({ f: soleD, det: (ax, y, z) => (y < 0.8 ? 0.12 * st(-0.2, 0.3, sin(z * 4.2)) : 0), mat: M.SOLE, c: [4.9, 0.6, -2], r: 7.2, mir: 1, sk: 'boot' }));
  // ---- hands
  const gloveTip = (h) => (CT ? M.GLOVE : h.info.tip ? M.SKIN : M.GLOVE);
  for (const [H, s] of [[HAND_R, 1], [HAND_L, -1]]) {
    L.push(part({ f: (x, y, z) => H.f(x, y, z) - 0.03, mat: (x, y, z) => { H.f(x, y, z); return gloveTip(H); }, det: (x, y, z) => 0.03 * noise(x * 2.5, y * 2.5, z * 2.5), c: [WR[0] * s - s * 1, 48.1, -18], r: 4.6, sk: 'hand' }));
    L.push(part({ f: (x, y, z) => { const t = along(x * s, y, z, EL, FOV, FOL) - FOL, r = len(x * s - WR[0], y - WR[1], z - WR[2]), q = sq(max(0, r * r - t * t)); return len(max(abs(t + 0.5) - 0.95, 0), max(q - 1.62 - (CT ? 0.1 : 0), 0)) - 0.2; }, mat: M.GLOVE, det: (x, y, z) => 0.05 * st(0.4, 0.2, abs(along(x * s, y, z, EL, FOV, FOL) - FOL + 0.5)), c: [WR[0] * s, WR[1], WR[2] + 0.5], r: 2.6, sk: 'body' }));
    if (CT) { const ks = (s > 0 ? HAND_R : HAND_L).P.filter(p => p.k).map(p => p.k); L.push(part({ f: (x, y, z) => { let d = 9; for (let i = 0; i < 4; i++) d = smin(d, len(x - ks[i][0] - s * 0.32, y - ks[i][1], z - ks[i][2]) - 0.44, 0.35); return d; }, mat: M.PLASTIC, c: [(ks[1][0] + ks[2][0]) / 2, (ks[1][1] + ks[2][1]) / 2, (ks[1][2] + ks[2][2]) / 2], r: 2.4, sk: 'hand' })); }
  }
  // ---- cargo pockets
  const pz = CT ? 26.6 : 27.2; L.push(...pouch([CT ? 7.75 : 8.15, pz, 0.4], -87, -2, 2.5, 3.1, 0.55, { mat: M.PANTS, sk: 'thigh', r: 0.35 }));
  // ---- belt
  L.push(part({ f: (x, y, z) => smax(abs(torsoD(x, y, z, (CT ? 0.35 : 1.15)) - 0.05) - 0.24, abs(y - (CT ? 41.2 : 41.6)) - 0.95, 0.15), det: (x, y) => stitch(y - 40.6) + stitch(y - 41.9), mat: M.STRAP, c: [0, 41.3, 1], r: 9, sk: 'torso' }));
  L.push(part({ f: at([0, CT ? 41.2 : 41.6, CT ? -4.35 : -5.15], 0, 0, 0, (x, y, z) => box(x, y, z, 1.15, 0.95, 0.3, 0.15)), mat: M.PLASTIC, c: [0, 41.3, -4.7], r: 1.8, sk: 'torso' }));

  if (CT) {
    // ---- plate carrier
    const front = (x, y, z) => { const q = z + 5.0 - 0.035 * x * x + (y - 52) * 0.02, c = (abs(x) * 0.72 + (y - 52) * 0.69) - 6.9; return smax(box(x, y - 51.9, q, 5.15, 6.5, 0.85, 0.5), c, 0.5); };
    const back = (x, y, z) => { const q = z - 6.25 + 0.03 * x * x, c = (abs(x) * 0.72 + (y - 52) * 0.69) - 7.2; return smax(box(x, y - 52, q, 5.3, 6.8, 0.85, 0.5), c, 0.5); };
    L.push(part({ f: front, det: (x, y, z) => webbing(y + 0.2, x + 0.75) * st(4.9, 4.6, abs(x)) * st(56.5, 56, y), mat: M.VEST, c: [0, 51.9, -5], r: 8.6, sk: 'torso' }));
    L.push(part({ f: back, det: (x, y) => webbing(y + 0.2, x) * st(5, 4.7, abs(x)), mat: M.VEST, c: [0, 52, 6.2], r: 8.9, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => smax(abs(torsoD(x, y, z, 0.5)) - 0.38, abs(y - 47.6) - 2.9, 0.3), det: (x, y, z) => webbing(y - 0.4, z), mat: M.VEST, c: [0, 47.6, 0.7], r: 9.2, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => { const d = smin(torsoD(x, y, z, 0), shoulderD(x, y, z, 0.05), 2); return smax(smax(abs(d - 0.62) - 0.42, abs(abs(x) - 4.55 - (60 - y) * 0.03) - 1.4, 0.3), 54 - y, 0.3); }, det: (x, y, z) => stitch(abs(abs(x) - 4.55) - 1.05) + webbing(z + 0.3, x) * 0.5, mat: M.VEST, c: [0, 58, 0.8], r: 9, sk: 'shoulder' }));
    for (const x of [-3.35, 0, 3.35]) L.push(...pouch([x, 47.5, -6.55 + abs(x) * 0.11], x * -2.2, 0, 1.5, 2.75, 0.85, { flap: false, mag: true, mir: false }));
    L.push(...pouch([0.3, 54.5, -6.05], 0, 2, 2.7, 1.55, 0.5, { mir: false }));                 // admin pouch
    L.push(...pouch([-7.7, 48.4, -2.4], 68, 0, 1.25, 3.1, 0.95, { mir: false, flap: false }));  // radio
    L.push(part({ f: (x, y, z) => min(box(x + 7.75, y - 52.3, z + 2.45, 0.75, 1.3, 0.95, 0.2), seg(x, y, z, -7.9, 53, -2.0, -8.3, 60.2, 0.3, 0.17, 0.13), len(x + 7.5, y - 53.8, z + 2.9) - 0.3), mat: M.PLASTIC, c: [-7.8, 55.5, -1.5], r: 6, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => min(box(x + 4.3, y - 57.3, z + 5.15, 0.6, 0.95, 0.5, 0.2), seg(x, y, z, -4.3, 56.4, -5.2, -5.8, 53.6, -5.0, 0.15, 0.15), seg(x, y, z, -5.8, 53.6, -5.0, -7.4, 52.4, -3.4, 0.15, 0.15)), mat: M.PLASTIC, c: [-5.5, 55.2, -4.7], r: 4.3, sk: 'torso' }));
    L.push(...pouch([7.6, 47.6, -2.3], -66, 0, 1.7, 2.1, 1.0, { mir: false }), ...pouch([7.5, 47.2, 3.6], -118, 0, 1.8, 2.4, 1.0, { mir: false })); // utility
    // back: hydration carrier with straps
    L.push(part({ f: (x, y, z) => box(x, y - 52.6, z - 7.9 + 0.03 * x * x, 3.7, 5.2, 1.25, 0.9), det: (x, y, z) => webbing(y, x) * st(3.4, 3.1, abs(x)) * (z > 7.5 ? 1 : 0) + stitch(abs(x) - 3.2), mat: M.POUCH, c: [0, 52.6, 7.8], r: 6.9, sk: 'torso' }));
    // belt line
    L.push(...pouch([4.8, 40.6, 6.1], 208 - 360, 0, 2.1, 2.0, 1.0, { mir: false }), ...pouch([-5.3, 39.6, 5.6], 155, 0, 2.2, 2.9, 1.05, { mir: false, flap: false }));
    for (const x of [-3.9, -5.7]) L.push(...pouch([x, 40.9, x < -5 ? -3.2 : -4.5], x < -5 ? 52 : 28, 0, 0.8, 1.8, 0.65, { mir: false }));
    // drop-leg holster, right thigh
    L.push(part({ f: at([8.45, 31.6, 0.2], -4, -8, 3, (x, y, z) => min(box(x, y, z, 0.75, 3.6, 2.0 - y * -0.12, 0.45), box(x + 0.45, y + 0.2, z, 0.35, 3.0, 2.7, 0.3))), det: (x, y, z) => stitch(abs(z - 0.2) - 1.5), mat: M.PLASTIC, c: [8.4, 31.6, 0.2], r: 5, sk: 'thigh' }));
    L.push(part({ f: at([8.5, 35.6, 1.6], -4, -26, 3, (x, y, z) => min(box(x, y, z, 0.48, 1.9, 0.85, 0.25), box(x, y + 1.3, z + 1.5, 0.45, 0.6, 2.1, 0.15))), mat: M.PLASTIC, c: [8.5, 35.3, 0.8], r: 3.6, sk: 'thigh' }));
    L.push(part({ f: (x, y, z) => (x < 0 ? 9 : smax(abs(legD(x, y, z, 0.28)) - 0.16, min(abs(y - 33.2), abs(y - 29.6)) - 0.7, 0.12)), mat: M.STRAP, c: [4, 31.5, 0.4], r: 6.8, sk: 'thigh' }));
    // knee and elbow pads
    L.push(part({ f: (ax, y, z) => { const x = ax - 4.55, q = z + 0.2; return smax(smax(oval(x, q, 3.35, 3.85, 2.3), abs(y - 19.7) - 3.1, 0.6), q + 1.1, 0.4); }, mat: M.POUCH, det: (ax, y) => stitch(abs(y - 19.7) - 2.7) + stitch(abs(ax - 4.55) - 2.6), c: [4.55, 19.7, -2.4], r: 4.6, mir: 1, sk: 'knee' }));
    L.push(part({ f: (ax, y, z) => { const x = ax - 4.55, t = (y - 19.9) / 2.5; return smax(ell(x, y - 19.9, z + 2.1, 2.5, 3.0, 2.5), z + 2.6, 0.3) + 0.0 * t; }, det: (ax, y) => 0.1 * st(0.25, 0.1, abs(abs(y - 19.9) - 1.0)) * st(1.9, 1.5, abs(ax - 4.55)), mat: M.PLASTIC, c: [4.55, 19.9, -3.6], r: 3.4, mir: 1, sk: 'knee' }));
    L.push(part({ f: (ax, y, z) => smax(abs(legD(ax, y, z, 0.2)) - 0.15, min(abs(y - 21.7), abs(y - 17.4)) - 0.5, 0.1), mat: M.STRAP, c: [4.5, 19.6, 0], r: 4.6, mir: 1, sk: 'knee' }));
    const ep = [EL[0] + 1.15, EL[1] - 1.45, EL[2] + 1.35]; L.push(part({ f: (x, y, z) => smax(len(x - ep[0] + 0.5, y - ep[1] - 0.6, z - ep[2] + 0.6) - 2.35, -(along(x, y, z, EL, [0.5, -0.63, 0.59], 1)) + 0.9, 0.35), mat: M.PLASTIC, c: ep, r: 3, mir: 1, sk: 'elbow' }));
    // shoulder patch
    L.push(part({ f: at([9.9, 56.6, -0.9], -66, 0, 30, (x, y, z) => box(x, y, z + 0.4, 1.15, 1.35, 0.32, 0.1)), mat: M.STRAP, det: (x, y, z) => 0, c: [9.9, 56.6, -0.9], r: 2, mir: 1, sk: 'arm' }));
  } else {
    // ---- chest rig: four big magazine pouches, side pouches, narrow H harness
    for (const s of [-1, 1]) for (const [x, z, w] of [[1.72, -6.35, 3], [5.0, -5.0, 27]]) L.push(...pouch([x * s, 46.9, z], -w * s, 0, 1.55, 3.3, 1.0, { mir: false, r: 0.35 }));
    L.push(...pouch([8.0, 46.6, -0.6], -84, 0, 1.6, 2.3, 0.9, { mir: false }), ...pouch([-8.0, 46.4, -0.4], 84, 0, 1.35, 2.8, 1.0, { mir: false }));
    L.push(part({ f: (x, y, z) => smax(abs(torsoD(x, y, z, 0.75)) - 0.28, abs(y - 46.8) - (z < 0 ? 2.9 : 0.75), 0.2), det: (x, y, z) => stitch(abs(y - 46.8) - 0.5), mat: M.VEST, c: [0, 46.8, 0.7], r: 9.4, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => { const d = smin(torsoD(x, y, z, 0.5), shoulderD(x, y, z, 0.38), 2); return smax(smax(abs(d - 0.22) - 0.26, abs(abs(x) - 4.5) - 0.9, 0.15), 48 - y, 0.3); }, det: (x, y, z) => stitch(abs(abs(x) - 4.5) - 0.65), mat: M.STRAP, c: [0, 55, 0.8], r: 9.5, sk: 'shoulder' }));
    for (const s of [-1, 1]) L.push(part({ f: at([4.5 * s, 53.6, -5.05], 0, 6, 0, (x, y, z) => box(x, y, z, 0.95, 0.6, 0.4, 0.14)), mat: M.PLASTIC, c: [4.5 * s, 53.6, -5.05], r: 1.5, sk: 'torso' }));
    // ---- small pack on the back
    L.push(part({ f: (x, y, z) => { const t = st(57, 45, y); return box(x, y - 51.2, z - 7.7 + 0.02 * x * x, 4.5 + t * 0.3, 6.1, 1.7 + t * 0.55, 1.15) - folds(y * 0.8 + x * 0.3, x, z, 0.35, 0.2, 83) * 0.16; }, det: (x, y, z) => stitch(abs(x) - 3.7) + (z > 8.5 ? stitch(y - 53.4, 0.08) : 0), mat: M.VEST, c: [0, 51.2, 7.8], r: 8.2, sk: 'torso' }));
    L.push(part({ f: (x, y, z) => box(x, y - 48.6, z - 10.2, 3.1, 2.6, 0.7, 0.5), det: (x, y, z) => stitch(y - 50) + stitch(abs(x) - 2.7), mat: M.POUCH, c: [0, 48.6, 10.2], r: 4.2, sk: 'torso' }));
    for (const s of [-1, 1]) L.push(part({ f: (x, y, z) => { const t = z - 7.9; return smax(box(x - 2.6 * s, y - 51, t, 0.5, 6.35, 2.35, 0.9), -box(x - 2.6 * s, y - 51, t, 1, 6.05, 2.05, 0.8), 0.1); }, mat: M.STRAP, c: [2.6 * s, 51, 7.9], r: 7, sk: 'torso' }));
    // ---- scarf around the neck with a hanging front
    L.push(part({
      f: (x, y, z) => {
        const q = z - 0.35, r = sq(x * x + q * q), a = Math.atan2(x, -q), yc = 60.4 + 0.55 * cos(a * 1) * -1 + 0.25 * sin(a * 3 + 1), R = 3.75 + 0.35 * cos(a), e = ell(r - R, y - yc, 0, 1.55, 1.95, 1);
        const bib = ell(x - 0.3, y - 57.6, z + 4.55 - 0.05 * x * x, 3.5 - cl(57 - y, 0, 4) * 0.55, 3.5, 1.05), d = smin(e, bib, 1.3);
        if (d > 0.8) return d; return (d - folds(y * 1.0 + sin(a * 2) * 0.9 + x * 0.2, x, z, 0.72, 0.2, 91) * 0.34) * 0.8;
      }, mat: M.SCARF, c: [0, 59.3, -0.8], r: 7.6, sk: 'scarf'
    }));
    // ---- one knee pad, belt pouches
    L.push(part({ f: (x, y, z) => { x += 4.55; return smax(smax(oval(x, z + 0.2, 3.45, 3.95, 2.3), abs(y - 19.7) - 2.9, 0.7), z + 1.3, 0.4); }, mat: M.STRAP, det: (x, y) => stitch(abs(y - 19.7) - 2.3) + 0.08 * st(1.4, 1.2, len(x + 4.55, (y - 19.7) * 0.7, 0)), c: [-4.55, 19.7, -2.4], r: 4.6, sk: 'knee' }));
    L.push(part({ f: (x, y, z) => (x > 0 ? 9 : smax(abs(legD(-x, y, z, 0.3)) - 0.15, min(abs(y - 21.5), abs(y - 17.6)) - 0.45, 0.1)), mat: M.STRAP, c: [-4.5, 19.6, 0], r: 4.6, sk: 'knee' }));
    L.push(...pouch([6.6, 40.6, 4.9], 232 - 360, 0, 1.8, 2.1, 0.95, { mir: false }), ...pouch([-7.6, 40.4, 1.5], 96, 0, 1.3, 2.2, 0.8, { mir: false }));
  }
  return L;
}

// =============================================================================================== heads
const headSkin = (x, y, z) => {
  const ax = abs(x); let d = smin(ell(x, y - 69.0, z + 0.2, 3.0, 3.35, 3.72), ell(x, y - 66.4, z + 1.45, 2.5, 3.4, 2.85), 1.1);
  d = smin(d, len(x, y - 63.5, z + 3.2) - 1.1, 1.3); d = smin(d, len(ax - 1.9, y - 64.9, z + 0.7) - 1.15, 1.2);
  d = smin(d, seg(ax, y, z, 0, 68.5, -3.72, 1.7, 68.45, -3.2, 0.5, 0.45), 0.7); d = smin(d, len(ax - 1.75, y - 66.85, z + 2.95) - 0.95, 0.8);
  d = smax(d, -(len(ax - 1.28, y - 67.68, z + 4.3) - 0.78), 0.55); d = smin(d, seg(x, y, z, 0, 68.1, -3.95, 0, 66.45, -4.85, 0.38, 0.56), 0.4);
  d = smin(d, seg(x, y, z, 0, 59.5, 0.9, 0, 66, 0.35, 2.55, 2.3), 1.2); return d;
};
const eyes = [
  part({ f: (x, y, z) => len(abs(x) - 1.26, y - 67.6, z + 3.32) - 0.5, mat: M.EYE, c: [1.28, 67.65, -3.36], r: 0.7, mir: 1, sk: 'head' }),
  part({ f: (x, y, z) => { const ax = abs(x) - 1.28, q = y - 67.65; return smax(len(ax, q + 0.05, z + 3.32) - 0.64, 0.135 - abs(q + 0.07 + ax * ax * 0.3), 0.05); }, mat: M.SKIN, c: [1.28, 67.65, -3.36], r: 0.8, mir: 1, sk: 'head' })
];
const eyeHole = (x, y, z, w, h, yc = 67.7) => (z > -1 ? 5 : oval(x, y - yc, w, h, 2.6));
function headParts(team, k) {
  const L = []; const sk = 'neck';
  const face = part({ f: headSkin, det: (x, y, z) => 0.012 * noise(x * 5, y * 5, z * 5) + (abs(abs(x) - 1.3) < 1 && z < -3 ? 0.07 * st(0.35, 0.1, abs(y - 68.55 + (abs(x) - 1.3) ** 2 * 0.15)) : 0), mat: (x, y, z) => (!(team === 'CT' && k === 2) && z < -3 && abs(y - 68.5 + (abs(x) - 1.3) ** 2 * 0.15) < 0.16 && abs(abs(x) - 1.3) < 0.85 ? M.HAIR : M.SKIN), c: [0, 66, -0.5], r: 8.5, sk });
  L.push(face, ...eyes);
  const cover = (grow, hole, mat, fold, seed, det) => part({ f: (x, y, z) => { const d = headSkin(x, y, z); if (d > 2) return d - grow; return smax(d - grow - (fold ? folds(y + z * 0.25, x, z, 0.7, 0.22, seed) * fold : 0), -hole(x, y, z), 0.12) * 0.9; }, det, mat, c: [0, 66, -0.5], r: 9, sk });
  if (team === 'CT') {
    L.push(cover(0.2, (x, y, z) => (k === 2 ? eyeHole(x, y, z, 2.75, 1.05, 67.75) : eyeHole(x, y, z, 2.4, k === 1 ? 0.5 : 0.74, k === 1 ? 67.95 : 67.72)), M.MASK, 0.12, 7.7, (x, y, z) => 0.05 * folds(y + x * 0.2, x, z, 1.5, 0.4, 3.3)));
    const hc = [0, 69.3, -0.05], edge = (x, z) => { const a = Math.atan2(abs(x), -z) / D; return mix(69.75, 66.0, st(70, 135, a)) + 0.95 * Math.exp(-(((a - 92) / 26) ** 2)) - 0.1 * cos(a * D * 2); };
    const shell = (x, y, z, g) => ell(x - hc[0], y - hc[1], z - hc[2], 4.05 + g, 4.3 + g, 4.95 + g);
    L.push(part({ f: (x, y, z) => smax(shell(x, y, z, 0), edge(x, z) - y, 0.22), det: (x, y, z) => { const a = Math.atan2(abs(x), -z) / D; let h = -0.05 * st(0.14, 0.05, abs(y - edge(x, z) - 0.55)); if (y > 71.3 && abs(x) < 1.9 && z > 0) h += 0.05; if (abs(x) > 2.2 && a > 50 && a < 130 && y > 71) h += 0.05 * st(71, 71.15, y) * st(73, 72.8, y); return h; }, mat: M.HELMET, c: hc, r: 6, sk: 'head' }));
    L.push(part({ f: (ax, y, z) => smax(abs(shell(ax, y, z, 0.12)) - 0.16, max(abs(y - 69.95 + z * 0.02) - 0.42, abs(z - 0.35) - 2.5, 2 - ax), 0.1), det: (ax, y, z) => 0.08 * st(0, 0.4, sin(z * 5)), mat: M.PLASTIC, c: [4, 70, 0.3], r: 3.2, mir: 1, sk: 'head' })); // rail
    L.push(part({ f: at([0, 71.35, -4.72], 0, -22, 0, (x, y, z) => min(box(x, y, z, 0.8, 0.95, 0.26, 0.12), box(x, y - 0.2, z + 0.22, 0.42, 0.5, 0.3, 0.1))), mat: M.PLASTIC, c: [0, 71.35, -4.7], r: 1.6, sk: 'head' }));
    // ear cups and microphone
    L.push(part({ f: (ax, y, z) => smin(box(ax - 3.72, y - 67.05, z - 0.35, 0.85, 1.72, 1.35, 0.62), box(ax - 4.35, y - 67.1, z - 0.35, 0.42, 1.25, 0.95, 0.3), 0.15), mat: M.PLASTIC, det: (ax, y, z) => -0.05 * st(0.12, 0.05, abs(len(0, y - 67.1, z - 0.35) - 0.8)), c: [3.95, 67.05, 0.35], r: 2.5, mir: 1, sk: 'head' }));
    L.push(part({ f: (x, y, z) => min(seg(x, y, z, -4.0, 66.0, -0.8, -3.1, 64.7, -3.3, 0.14, 0.13), seg(x, y, z, -3.1, 64.7, -3.3, -1.3, 64.5, -4.75, 0.13, 0.22)), mat: M.PLASTIC, c: [-2.7, 65.1, -2.8], r: 2.8, sk: 'head' }));
    L.push(part({ f: (ax, y, z) => smax(abs(headSkin(ax, y, z) - 0.25) - 0.14, max(abs(z - mix(-2.6, -0.9, st(63, 68, y))) - 0.3, y - 68.8, 62.3 - y), 0.08), mat: M.STRAP, c: [1.8, 65.3, -1.7], r: 4.2, mir: 1, sk: 'head' })); // chin strap
    const gog = (o, pitch, sc) => { // goggles
      const g = (x, y, z) => box(x, y, z - 0.085 * x * x, 3.05, 1.38, 0.8, 0.55), nose = (x, y, z) => len(x, y + 1.75, 0) - 0.85;
      L.push(part({ f: at(o, 0, pitch, 0, (x, y, z) => smax(g(x, y, z), -nose(x, y, z), 0.3)), mat: M.PLASTIC, c: o, r: 3.7, sk: 'head' }));
      L.push(part({ f: at(o, 0, pitch, 0, (x, y, z) => smax(box(x, y, z + 0.16 - 0.085 * x * x, 2.68, 1.05, 0.74, 0.5), -nose(x, y - 0.25, z), 0.3)), mat: M.GLASS, c: o, r: 3.5, sk: 'head' }));
    };
    const strap = (y0, tilt) => L.push(part({ f: (x, y, z) => smax(abs(shell(x, y, z, 0.14)) - 0.13, max(abs(y - y0 - z * tilt) - 0.55, z * -1 - 3.4), 0.08), det: (x, y, z) => stitch(abs(y - y0 - z * tilt) - 0.35), mat: M.STRAP, c: [0, y0, 0.3], r: 6, sk: 'head' }));
    if (k === 0) { gog([0, 71.75, -4.75], 24, 1); strap(70.9, -0.14); }
    if (k === 1) { gog([0, 67.75, -4.0], 0, 1); strap(69.3, -0.12); }
    if (k === 2) { // shooting glasses
      L.push(part({ f: (x, y, z) => smax(box(x, y - 67.7 + 0.03 * x * x, z + 4.22 - 0.135 * x * x, 2.7, 0.8, 0.13, 0.12), -(len(x * 0.9, y - 66.75, 0) - 0.58), 0.12), mat: M.GLASS, c: [0, 67.6, -4.1], r: 2.9, sk: 'head' }));
      L.push(part({ f: (ax, y, z) => min(seg(ax, y, z, 2.6, 68.15, -3.3, 3.1, 67.95, -0.8, 0.15, 0.15), seg(ax, y, z, 0, 68.5, -4.25, 2.6, 68.2, -3.3, 0.13, 0.13)), mat: M.PLASTIC, c: [1.8, 68, -2.6], r: 3, mir: 1, sk: 'head' }));
    }
  } else if (k === 0) { // shemagh wrapped around the whole head
    L.push(part({
      f: (x, y, z) => {
        const s = headSkin(x, y, z); let d = smin(s - 0.5, ell(x, y - 69.3, z - 0.05, 3.85, 3.85, 4.5), 0.6); d = smin(d, ell(x, y - 64.2, z + 0.6, 3.5, 2.3, 3.9), 1.4); d = smin(d, ell(x + 0.4, y - 66.0, z - 3.4, 2.4, 4.0, 1.6), 1.2);
        if (d > 1.5) return d; const wrap = y + z * 0.34 * (y > 67.5 ? 1 : -0.6) + sin(x * 0.5) * 0.4; d -= folds(wrap, x * 0.7, z * 0.7, 0.95, 0.16, 15.5) * 0.3; return smax(d, -eyeHole(x, y, z, 2.35, 0.8), 0.25) * 0.8;
      }, mat: M.SCARF, c: [0, 66.5, 0], r: 8.5, sk
    }));
    L.push(part({ f: (x, y, z) => (ell(x + 1.2, y - 61.3, z - 4.6, 1.9 - cl(61 - y, 0, 3) * 0.3, 4.2, 0.85) - folds(x * 1.1, y * 0.3, z, 0.5, 0.25, 19) * 0.25) * 0.8, mat: M.SCARF, c: [-1.2, 61.3, 4.6], r: 5, sk: 'scarf' })); // tail on the back
  } else if (k === 1) { // balaclava and cap
    L.push(cover(0.2, (x, y, z) => eyeHole(x, y, z, 2.4, 0.82), M.MASK, 0.16, 27.7));
    capHat(L);
  } else { // beanie and bandana over the nose
    L.push(part({ f: (x, y, z) => { const c = headSkin(x, y, z), lim = smax(c - 0.42, y - (66.75 - 0.25 * abs(x) + 0.1 * cos(x * 2)), 0.15); if (c > 2) return c; const drape = ell(x, y - 62.4, z + 2.6, 2.9, 2.6, 2.1), d = smin(lim, drape, 0.8); return (d - folds(y + abs(x) * 0.5, x, z, 0.75, 0.2, 31) * 0.24) * 0.8; }, mat: M.SCARF, c: [0, 64, -0.8], r: 7.5, sk }));
    const lo = (z) => mix(69.15, 67.5, st(-4, 2, z)), crown = (x, y, z, g) => smin(ell(x, y - 69.2, z + 0.1, 3.25 + g, 3.75 + g, 3.98 + g), ell(x, y - 71.6, z - 0.9, 2.2 + g, 1.9 + g, 2.3 + g), 1.2);
    L.push(part({ f: (x, y, z) => smax(crown(x, y, z, 0.12) - folds(y * 0.8 + x * 0.3, x, z, 0.5, 0.25, 41) * 0.12, lo(z) - y, 0.2), det: (x, y, z) => 0.045 * sin(Math.atan2(x, -z) * 44), mat: M.HAT, c: [0, 70, 0], r: 6, sk: 'head' }));
    L.push(part({ f: (x, y, z) => smax(abs(crown(x, y, z, 0.35)) - 0.3, abs(y - lo(z) - 0.85) - 0.9, 0.3), det: (x, y, z) => 0.06 * sin(Math.atan2(x, -z) * 44), mat: M.HAT, c: [0, 69.3, 0], r: 6, sk: 'head' }));
    L.push(part({ f: (ax, y, z) => smax(ell(ax - 2.95, y - 67.0, z - 0.1, 0.5, 1.15, 0.78), -(len(ax - 3.55, y - 67.1, z - 0.0) - 0.45), 0.2), mat: M.SKIN, c: [3.0, 67, 0.1], r: 1.5, mir: 1, sk: 'head' }));
  }
  return L;
}
function capHat(L) {
  const cr = (x, y, z, g) => smin(ell(x, y - 69.1, z + 0.05, 3.3 + g, 3.85 + g, 4.05 + g), ell(x, y - 70.2, z + 1.5, 2.9 + g, 2.7 + g, 2.75 + g), 0.8);
  L.push(part({ f: (x, y, z) => smax(cr(x, y, z, 0.15), mix(69.1, 67.9, st(-3, 3, z)) - y, 0.15), det: (x, y, z) => { const a = Math.atan2(x, -z), s = ((a / (PI / 3)) % 1 + 1) % 1; return -0.05 * st(0.03, 0.01, min(s, 1 - s)) + stitch(y - mix(69.1, 67.9, st(-3, 3, z)) - 0.8, 0.05); }, mat: M.HAT, c: [0, 70, -0.2], r: 6, sk: 'head' }));
  L.push(part({ f: (x, y, z) => { const q = y - 69.25 + 0.075 * x * x + (z + 4) * -0.08, d2 = ell(x, 0, z + 4.3, 3.0, 1, 3.3); return smax(smax(d2, abs(q) - 0.12, 0.08), z + 3.2, 0.1) * 0.8; }, det: (x, y, z) => stitch(ell(x, 0, z + 4.3, 2.6, 1, 2.9)) + stitch(ell(x, 0, z + 4.3, 2.1, 1, 2.4)), mat: M.HAT, c: [0, 68.9, -5.7], r: 3.9, sk: 'head' }));
}

// =============================================================================================== field evaluation with culling
class Field {
  constructor(parts) { this.parts = parts; this.all = parts; this.best = null; }
  cull(x, y, z, r) { // parts that can be the closest one inside this sphere
    let lim = 1e9; for (const p of this.parts) { const d = this.bound(p, x, y, z); const hi = d + 2 * p.r; if (hi < lim) lim = hi; }
    return this.parts.filter(p => this.bound(p, x, y, z) - r < lim + r);
  }
  bound(p, x, y, z) { if (p.mir) x = abs(x); return len(x - p.c[0], y - p.c[1], z - p.c[2]) - p.r; }
  d(x, y, z, list = this.parts) { // distance only
    let d = 1e9; for (let i = 0; i < list.length; i++) { const p = list[i], b = this.bound(p, x, y, z); if (b > d) continue; const e = p.f(p.mir ? abs(x) : x, y, z); if (e < d) { d = e; this.best = p; } } return d;
  }
  dd(x, y, z, list = this.parts) { // distance including the fine detail of the closest part
    const d = this.d(x, y, z, list), p = this.best; return p.det && abs(d) < 0.4 ? d - p.det(p.mir ? abs(x) : x, y, z) : d;
  }
}
const field = (team, name) => new Field(name === 'body' ? bodyParts(team) : headParts(team, +name.slice(4)));
const matOf = (p, x, y, z) => (typeof p.mat === 'function' ? p.mat(p.mir ? abs(x) : x, y, z) : p.mat);

// =============================================================================================== meshing (surface nets on a culled grid)
function surfaceNets(fld, lo, hi, h) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1, S = 8, v = new Float32Array(nx * ny * nz).fill(9);
  const half = S * h * 0.5, rad = half * 1.7321;
  for (let bz = 0; bz < nz; bz += S) for (let by = 0; by < ny; by += S) for (let bx = 0; bx < nx; bx += S) {
    const cx = lo[0] + bx * h + half, cy = lo[1] + by * h + half, cz = lo[2] + bz * h + half, list = fld.cull(cx, cy, cz, rad + 0.5), d = fld.d(cx, cy, cz, list);
    const skip = abs(d) > rad * 1.5 + h;
    for (let z = bz; z < min(nz, bz + S); z++) for (let y = by; y < min(ny, by + S); y++) for (let x = bx, o = (z * ny + y) * nx + bx; x < min(nx, bx + S); x++, o++) v[o] = skip ? (d > 0 ? 9 : -9) : fld.d(lo[0] + x * h, lo[1] + y * h, lo[2] + z * h, list);
  }
  const id = new Int32Array(nx * ny * nz).fill(-1), pos = [], idx = [], off = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const o = (z * ny + y) * nx + x; let m = 0; for (let k = 0; k < 8; k++) if (v[o + off[k]] < 0) m |= 1 << k; if (m === 0 || m === 255) continue;
    let n = 0, px = 0, py = 0, pz = 0;
    for (let a = 0; a < 8; a++) for (const e of [1, 2, 4]) { if (a & e) continue; const b = a | e, va = v[o + off[a]], vb = v[o + off[b]]; if ((va < 0) === (vb < 0)) continue; const t = va / (va - vb); px += (a & 1) + (e === 1 ? t : 0); py += ((a >> 1) & 1) + (e === 2 ? t : 0); pz += ((a >> 2) & 1) + (e === 4 ? t : 0); n++; }
    id[o] = pos.length / 3; pos.push(lo[0] + (x + px / n) * h, lo[1] + (y + py / n) * h, lo[2] + (z + pz / n) * h);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const o = (z * ny + y) * nx + x, s = v[o] < 0;
    if (s !== v[o + 1] < 0) quad(id[o - nx - nx * ny], id[o - nx * ny], id[o], id[o - nx], !s);
    if (s !== v[o + nx] < 0) quad(id[o - 1 - nx * ny], id[o - 1], id[o], id[o - nx * ny], !s);
    if (s !== v[o + nx * ny] < 0) quad(id[o - 1 - nx], id[o - nx], id[o], id[o - 1], !s);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}
function grad(fld, x, y, z, e, out, list, fine) { // tetrahedron differences
  const g = fine ? (a, b, c) => fld.dd(a, b, c, list) : (a, b, c) => fld.d(a, b, c, list);
  const a = g(x + e, y - e, z - e), b = g(x - e, y - e, z + e), c = g(x - e, y + e, z - e), d = g(x + e, y + e, z + e);
  let nx = a - b - c + d, ny = -a - b + c + d, nz = -a + b - c + d; const l = 1 / (len(nx, ny, nz) || 1); out[0] = nx * l; out[1] = ny * l; out[2] = nz * l; return out;
}
function dropShells(pos, idx) { // removes enclosed voids and crumbs
  const n = pos.length / 3, p = new Int32Array(n).map((_, i) => i), find = i => { while (p[i] !== i) i = p[i] = p[p[i]]; return i; };
  for (let i = 0; i < idx.length; i += 3) { const a = find(idx[i]); p[find(idx[i + 1])] = a; p[find(idx[i + 2])] = a; }
  const vol = new Map(), cnt = new Map();
  for (let i = 0; i < idx.length; i += 3) { const r = find(idx[i]), a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3; vol.set(r, (vol.get(r) || 0) + (pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c])) / 6); cnt.set(r, (cnt.get(r) || 0) + 1); }
  const keep = []; for (let i = 0; i < idx.length; i += 3) { const r = find(idx[i]); if (vol.get(r) > 0.05 && cnt.get(r) > 40) keep.push(idx[i], idx[i + 1], idx[i + 2]); } return new Uint32Array(keep);
}

// =============================================================================================== UV charts
// Grows regions of similar direction and projects each onto its own plane. Few, large islands: less padding, fewer split vertices.
function unwrap(P, I, scale) {
  const nf = I.length / 3, N = new Float32Array(nf * 3), A = new Float32Array(nf), edge = new Map(), adj = Array.from({ length: nf }, () => []);
  for (let f = 0; f < nf; f++) {
    const a = I[f * 3] * 3, b = I[f * 3 + 1] * 3, c = I[f * 3 + 2] * 3, ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = len(x, y, z) || 1e-9; N[f * 3] = x / l; N[f * 3 + 1] = y / l; N[f * 3 + 2] = z / l; A[f] = l / 2;
    for (let k = 0; k < 3; k++) { const p = I[f * 3 + k], q = I[f * 3 + (k + 1) % 3], key = min(p, q) * 1e6 + max(p, q), L = len(P[p * 3] - P[q * 3], P[p * 3 + 1] - P[q * 3 + 1], P[p * 3 + 2] - P[q * 3 + 2]), o = edge.get(key); if (o === undefined) edge.set(key, f); else if (o >= 0) { adj[f].push([o, L]); adj[o].push([f, L]); edge.set(key, -1); } }
  }
  const S = new Float32Array(nf * 3); for (let f = 0; f < nf; f++) { let x = N[f * 3] * A[f], y = N[f * 3 + 1] * A[f], z = N[f * 3 + 2] * A[f]; for (const [g] of adj[f]) { x += N[g * 3] * A[g]; y += N[g * 3 + 1] * A[g]; z += N[g * 3 + 2] * A[g]; } const l = len(x, y, z) || 1; S[f * 3] = x / l; S[f * 3 + 1] = y / l; S[f * 3 + 2] = z / l; }
  const id = new Int32Array(nf).fill(-1), axis = [], area = [], order = [...Array(nf).keys()].sort((a, b) => A[b] - A[a]), dot = (f, a, V = N) => V[f * 3] * a[0] + V[f * 3 + 1] * a[1] + V[f * 3 + 2] * a[2];
  const grow = (seed, lim, pool) => { // best-first growth around a running average direction
    const c = axis.length, s = [S[seed * 3], S[seed * 3 + 1], S[seed * 3 + 2]], heap = [[0, seed]]; let sum = [0, 0, 0], ar = 0, ax = s;
    while (heap.length) {
      let b = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[b][0]) b = i; const [, f] = heap[b]; heap[b] = heap[heap.length - 1]; heap.pop(); if (id[f] !== -1 || (pool && !pool.has(f))) continue;
      if (dot(f, ax, S) < lim || dot(f, ax) < lim * 0.55) continue; id[f] = c; ar += A[f]; for (let k = 0; k < 3; k++) sum[k] += S[f * 3 + k] * A[f]; const l = len(...sum) || 1; if (ar > 1.5) ax = sum.map(v => v / l);
      for (const [g, L] of adj[f]) if (id[g] === -1) heap.push([1 - dot(g, ax, S) - min(L, 1) * 0.02, g]);
    }
    const l = len(...sum) || 1; axis.push(sum.map(v => v / l)); area.push(ar);
  };
  for (const f of order) if (id[f] === -1) grow(f, 0.56);
  for (const f of order) if (id[f] === -1) { id[f] = axis.length; axis.push([N[f * 3], N[f * 3 + 1], N[f * 3 + 2]]); area.push(A[f]); }
  for (let pass = 0; pass < 6; pass++) { // small charts join a neighbour if all their faces still face its plane
    const faces = new Map(); for (let f = 0; f < nf; f++) { if (!faces.has(id[f])) faces.set(id[f], []); faces.get(id[f]).push(f); }
    for (const c of [...faces.keys()].sort((a, b) => area[a] - area[b])) {
      const F = faces.get(c); if (!F || area[c] > 14) continue; const share = new Map(); for (const f of F) for (const [g, L] of adj[f]) if (id[g] !== c) share.set(id[g], (share.get(id[g]) || 0) + L);
      const lim = area[c] < 3 ? 0.2 : 0.34; for (const [n] of [...share].sort((a, b) => b[1] - a[1])) { const t = faces.get(n); if (!t) continue; if (F.some(f => dot(f, axis[n]) < lim)) continue; for (const f of F) id[f] = n; t.push(...F); area[n] += area[c]; faces.delete(c); break; }
    }
  }
  const frameOf = a => { const u = abs(a[1]) < 0.9 ? [a[2], 0, -a[0]] : [1, 0, 0], k = u[0] * a[0] + u[1] * a[1] + u[2] * a[2], x = u.map((v, i) => v - a[i] * k), l = len(...x), t = x.map(v => v / l); return [t, [a[1] * t[2] - a[2] * t[1], a[2] * t[0] - a[0] * t[2], a[0] * t[1] - a[1] * t[0]]]; };
  // overlapping parts of a chart (folded over themselves) are moved into charts of their own
  for (let pass = 0; pass < 3; pass++) {
    const groups = new Map(); for (let f = 0; f < nf; f++) { if (!groups.has(id[f])) groups.set(id[f], []); groups.get(id[f]).push(f); } const out = new Set(), g = 0.12;
    for (const [c, F] of groups) {
      const [T, Bt] = frameOf(axis[c]), cell = new Map(), pr = v => [(P[v * 3] * T[0] + P[v * 3 + 1] * T[1] + P[v * 3 + 2] * T[2]) / g, (P[v * 3] * Bt[0] + P[v * 3 + 1] * Bt[1] + P[v * 3 + 2] * Bt[2]) / g], depth = f => { let d = 0; for (let k = 0; k < 3; k++) { const v = I[f * 3 + k] * 3; d += P[v] * axis[c][0] + P[v + 1] * axis[c][1] + P[v + 2] * axis[c][2]; } return d; };
      for (const f of F) {
        const [a, b, d] = [0, 1, 2].map(k => pr(I[f * 3 + k])), ar = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1]); if (ar < 0.02) { if (ar < -0.3) out.add(f); continue; }
        for (let y = Math.ceil(min(a[1], b[1], d[1])); y <= max(a[1], b[1], d[1]); y++) for (let x = Math.ceil(min(a[0], b[0], d[0])); x <= max(a[0], b[0], d[0]); x++) {
          const u = ((b[0] - x) * (d[1] - y) - (d[0] - x) * (b[1] - y)) / ar, v = ((d[0] - x) * (a[1] - y) - (a[0] - x) * (d[1] - y)) / ar; if (u < 0.02 || v < 0.02 || u + v > 0.98) continue;
          const key = x * 100003 + y, o = cell.get(key); if (o === undefined) cell.set(key, f); else { const lo = depth(o) < depth(f) ? o : f; out.add(lo); cell.set(key, lo === o ? f : o); }
        }
      }
    }
    if (!out.size) break; for (const f of out) id[f] = -1; for (const f of out) if (id[f] === -1) grow(f, 0.45, out); for (const f of out) if (id[f] === -1) { id[f] = axis.length; axis.push([N[f * 3], N[f * 3 + 1], N[f * 3 + 2]]); area.push(A[f]); }
  }
  const map = new Map(), uv = [], ref = [], idx = new Uint32Array(nf * 3), frames = axis.map(frameOf);
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { const v = I[f * 3 + k], key = id[f] * 1e6 + v; let n = map.get(key); if (n === undefined) { n = ref.length; map.set(key, n); ref.push(v); const [T, Bt] = frames[id[f]], ox = (id[f] % 64) * 90, oy = (id[f] >> 6) * 90; uv.push((P[v * 3] * T[0] + P[v * 3 + 1] * T[1] + P[v * 3 + 2] * T[2] + ox) * scale, (P[v * 3] * Bt[0] + P[v * 3 + 1] * Bt[1] + P[v * 3 + 2] * Bt[2] + oy) * scale); } idx[f * 3 + k] = n; }
  return { uv: new Float32Array(uv), ref, idx, charts: new Set(id).size };
}

// =============================================================================================== skin weights
function weights(p, x, y, z, out) {
  out.fill(0); const s = x >= 0 ? 'R' : 'L', ax = abs(x), add = (n, w) => { if (w > 0) out[B[n]] += w; };
  const spine = (q, w) => { const k = [[39.5, 'pelvis'], [43.5, 'spine1'], [48.8, 'spine2'], [54, 'chest']]; if (q <= k[0][0]) return add('pelvis', w); for (let i = 1; i < 4; i++) if (q < k[i][0]) { const t = st(k[i - 1][0], k[i][0], q); add(k[i - 1][1], w * (1 - t)); add(k[i][1], w * t); return; } const t = st(60.5, 63.5, q) * 0.9; add('chest', w * (1 - t)); add('neck', w * t); };
  const clav = (w) => { const c = st(2.6, 6.8, ax) * st(53, 57.5, y) * 0.9; add('clav' + s, w * c); spine(y, w * (1 - c)); };
  const legChain = (w, side, k0 = 22.4, k1 = 16.9) => { const t = st(k0, k1, y); add('thigh' + side, w * (1 - t)); add('shin' + side, w * t); };
  const armChain = (w) => {
    const f = along(ax, y, z, EL, FOV, FOL), u = along(ax, y, z, SH, UPV, UPL), t = (f > 0 ? UPL + f : min(u, UPL)) - UPL, e = st(-2.3, 2.3, t), tw = st(0.12, 0.8, f / FOL), h = st(-0.9, 0.7, f - FOL);
    add('arm' + s, w * (1 - e)); add('fore' + s, w * e * (1 - tw)); add('twist' + s, w * e * tw * (1 - h)); add('hand' + s, w * e * tw * h);
  };
  const body = () => {
    let arm = 0;
    if (ax > 4 && y > 40) { const u = along(ax, y, z, SH, UPV, UPL), dA = min(limb(ax, y, z, SH, UPV, UPL, 3.05, 2.85, 2.5, 2.35), limb(ax, y, z, EL, FOV, FOL, 2.35, 2.45, 2.0, 1.7)), dT = min(torsoD(ax, y, z, 0), shoulderD(ax, y, z, 0)); arm = st(-1.4, 3.8, u) * st(-0.9, 0.7, dT - dA); if (ax > 11) arm = 1; }
    if (arm > 0) armChain(arm);
    const r = 1 - arm; if (r <= 0) return;
    if (y < 41) { const l = st(39.8, 32.8, y), w = mix(0.05, 1.9, st(31, 36, y)), R = st(-w, w, x); legChain(r * l * R, 'R'); legChain(r * l * (1 - R), 'L'); add('pelvis', r * (1 - l)); } else clav(r);
  };
  switch (p.sk) {
    case 'body': body(); break;
    case 'torso': { const q = mix(p.c[1], y, p.r > 8 ? 1 : 0.55); if (q < 39) { const l = st(39, 33.5, y) * 0.6; add('thighR', l * st(-2.5, 2.5, x)); add('thighL', l * (1 - st(-2.5, 2.5, x))); add('pelvis', 1 - l); } else spine(q, 1); break; }
    case 'shoulder': clav(1); break;
    case 'scarf': { const n = st(57.5, 63, y) * 0.75; add('neck', n); add('chest', 1 - n); break; }
    case 'neck': { const q = y - z * 0.55, h = st(62.6, 65.4, q), n = st(59.5, 62, y); add('head', h); add('neck', (1 - h) * n); add('chest', (1 - h) * (1 - n)); break; }
    case 'head': add('head', 1); break;
    case 'boot': { const f = st(8.6, 4.4, y), t = st(-3.0, -5.6, z) * st(5, 3.5, y); add('shin' + s, 1 - f); add('foot' + s, f * (1 - t)); add('toe' + s, f * t); break; }
    case 'hand': { const H = s === 'R' ? HAND_R : HAND_L; let a = 9, b = 9; for (const c of H.P) { const d = seg(x, y, z, c.a[0], c.a[1], c.a[2], c.b[0], c.b[1], c.b[2], c.ra, c.rb); if (c.g) b = min(b, d); else a = min(a, d); } const t = st(-0.3, 0.45, a - b); add('hand' + s, 1 - t); add('fing' + s, t); break; }
    case 'thigh': add('thigh' + s, 1); break;
    case 'knee': legChain(1, s, 25, 14.8); break;
    case 'elbow': { const t = st(-3.4, 3.4, along(ax, y, z, EL, FOV, FOL) * 0.5 + along(ax, y, z, EL, UPV, UPL) * 0.5); add('arm' + s, 1 - t); add('fore' + s, t); break; }
    case 'arm': add('arm' + s, 1); break;
  }
}

// =============================================================================================== texel colour
const edgeTone = (c, k) => cl(1 + c * k, 0.55, 1.5);
function shade(team, mat, x, y, z, nx, ny, nz, curv, ao, out) { // fills out: r g b (linear), roughness, mask top/pants/head/skin
  const pal = hexPal[team], c = pal[mat]; let r = c[0], g = c[1], b = c[2], ro = ROUGH[mat];
  const big = fbm(x * 0.16 + 3, y * 0.16, z * 0.16), mid = fbm(x * 0.55, y * 0.55 + 9, z * 0.55), fine = noise(x * 2.3, y * 2.3, z * 2.3); let k = 1 + big * 0.22 + mid * 0.16 + fine * 0.07, scarf = 1;
  const cloth = mat === M.TOP || mat === M.PANTS || mat === M.SCARF || mat === M.MASK || mat === M.HAT;
  if (cloth) k *= 1 + 0.25 * cl(curv, -0.6, 0.6); // ridges of folds wear lighter, valleys keep dye and dirt
  else if (mat === M.VEST || mat === M.POUCH || mat === M.STRAP || mat === M.BOOT || mat === M.GLOVE) k *= edgeTone(cl(curv, -0.7, 0.9), 0.42);
  else if (mat === M.PLASTIC || mat === M.HELMET || mat === M.METAL) { const w = st(0.45, 1.3, curv + mid * 0.5 + fine * 0.35); k *= 1 + w * 0.9; ro = mix(ro, 0.42, w * 0.6) + mid * 0.1; k *= edgeTone(min(curv, 0), 0.4); }
  if (mat === M.PANTS && team === 'T') { const n = fbm(x * 0.2 + 11, y * 0.27, z * 0.2), m2 = fbm(x * 0.24 - 5, y * 0.3 + 4, z * 0.24 + 8); const a = st(0.06, 0.1, n), e = st(0.12, 0.15, m2); r = mix(r, 0.19, a * 0.55); g = mix(g, 0.128, a * 0.55); b = mix(b, 0.07, a * 0.55); r = mix(r, 0.46, e * 0.45); g = mix(g, 0.36, e * 0.45); b = mix(b, 0.22, e * 0.45); }
  if (mat === M.PANTS && team === 'CT') { const n = fbm(x * 0.22 + 11, y * 0.3, z * 0.22), m2 = fbm(x * 0.26 - 5, y * 0.33 + 4, z * 0.26 + 8); k *= 1 - 0.28 * st(0.05, 0.09, n) + 0.3 * st(0.12, 0.15, m2); }
  if (mat === M.SCARF && team === 'T') { // woven check
    const a = Math.atan2(x, -z + 0.4) * 4.1, u = a + y * 0.25, v = y - a * 0.12 + z * 0.2, s = (t, p) => abs(((t / p) % 1 + 1) % 1 - 0.5) * 2, q = st(0.45, 0.62, s(u, 0.95)) * st(0.35, 0.5, s(v, 0.95)) + 0.55 * st(0.7, 0.85, s(u + v, 0.95)); const w = cl(q, 0, 1) * 0.8; scarf = cl(q, 0, 1); r = mix(r, 0.085, w); g = mix(g, 0.066, w); b = mix(b, 0.05, w);
  }
  if (mat === M.SKIN) { const red = st(0.2, -0.5, curv) * 0.5 + 0.3 * st(-3.6, -4.8, z); r *= 1 + 0.10 * red; g *= 1 - 0.10 * red; b *= 1 - 0.12 * red; k = 1 + mid * 0.1 + fine * 0.05; if (y > 66.9 && y < 68.6 && z < -2.6) { const e = st(0.95, 0.5, len((abs(x) - 1.28) * 0.8, (y - 67.65) * 1.3, 0)); k *= 1 - 0.35 * e; } }
  if (mat === M.EYE) { const d = len(abs(x) - 1.26, y - 67.56, 0); if (d < 0.24) { r = 0.05; g = 0.03; b = 0.018; } if (d < 0.11) r = g = b = 0.004; k = 0.85; }
  // dust from the street: boots, shins, knees and everything that faces up
  const dust = cl((st(20, 1, y) * 0.42 + st(0.55, 1, ny) * 0.1 + Math.exp(-(((y - 19.7) / 2.2) ** 2)) * (z < -2.5 && abs(x) < 9 ? 0.2 : 0)) * (0.75 + mid * 0.9 + fine * 0.3), 0, 0.5); const dk = mat === M.GLASS || mat === M.EYE || mat === M.SKIN ? 0 : mat === M.SOLE ? 0.8 : mat === M.BOOT ? (team === 'CT' ? 0.4 : 0.6) : 1;
  r = mix(r * k, 0.36, dust * dk * 0.55); g = mix(g * k, 0.265, dust * dk * 0.55); b = mix(b * k, 0.165, dust * dk * 0.55); ro = mix(ro, 0.95, dust * dk * 0.7);
  const cav = mix(0.72, 1, cl(ao * 1.35, 0, 1)); out[0] = r * cav; out[1] = g * cav; out[2] = b * cav; out[3] = cl(ro, 0.05, 1);
  out[4] = mat === M.TOP ? 1 : 0; out[5] = mat === M.PANTS ? 1 : 0; out[6] = mat === M.SCARF ? scarf : mat === M.MASK || mat === M.HAT ? 1 : 0; out[7] = mat === M.SKIN ? 1 : 0;
}
const hexPal = Object.fromEntries(Object.entries(PAL).map(([t, p]) => [t, Object.fromEntries(Object.entries(p).map(([k, v]) => [M[k], hex(v)]))]));

// =============================================================================================== worker: bakes a list of texels
const CONES = (() => { const a = [[0, 0, 1, 1]]; for (let i = 0; i < 6; i++) { const t = i / 6 * PI * 2; a.push([cos(t) * 0.8, sin(t) * 0.8, 0.6, 0.6]); } const s = a.reduce((q, c) => q + c[3], 0); for (const c of a) c[3] /= s; return a; })();
function bakeTexels({ team, name, start, end, buf, W }) {
  const fld = field(team, name), T = new Float32Array(buf.texel), tid = new Int32Array(buf.tid), out = new Uint8Array(buf.out), n = [0, 0, 0], m = [0, 0, 0], o = new Float64Array(8); let key = '', list = null;
  for (let i = start; i < end; i++) {
    const q = i * 9; let x = T[q], y = T[q + 1], z = T[q + 2]; const Nx = T[q + 3], Ny = T[q + 4], Nz = T[q + 5], tx = T[q + 6], ty = T[q + 7], tz = T[q + 8];
    const k = (x | 0) + ',' + (y | 0) + ',' + (z | 0); if (k !== key) { key = k; list = fld.cull((x | 0) + Math.sign(x) * 0.5, (y | 0) + 0.5, (z | 0) + Math.sign(z) * 0.5, 2.2); }
    for (let s = 0; s < 5; s++) { const d = cl(fld.d(x, y, z, list), -0.3, 0.3); x -= Nx * d * 0.9; y -= Ny * d * 0.9; z -= Nz * d * 0.9; if (abs(d) < 0.004) break; }
    fld.d(x, y, z, list); const p = fld.best, mat = matOf(p, x, y, z);
    grad(fld, x, y, z, 0.045, n, list, true); grad(fld, x, y, z, 0.12, m, list, false);
    if (n[0] * Nx + n[1] * Ny + n[2] * Nz < 0.15) { const a = 0.6; n[0] = n[0] * (1 - a) + Nx * a; n[1] = n[1] * (1 - a) + Ny * a; n[2] = n[2] * (1 - a) + Nz * a; }
    { const l = 1 / len(n[0], n[1], n[2]); n[0] *= l; n[1] *= l; n[2] *= l; }
    // curvature from the distance field: > 0 on edges and ridges, < 0 in creases
    const e = 0.3, c0 = fld.d(x + e, y, z, list) + fld.d(x - e, y, z, list) + fld.d(x, y + e, z, list) + fld.d(x, y - e, z, list) + fld.d(x, y, z + e, list) + fld.d(x, y, z - e, list), curv = cl(c0 / e - 0.3, -1.2, 1.6);
    // ambient occlusion: seven cones marched through the full field
    const bx = m[1] * 0 - m[2] * 1, by = m[2] * 0 - 0 * m[0], bz = m[0] * 1 - m[1] * 0; let ux = bx, uy = by, uz = bz; if (abs(ux) + abs(uz) < 0.05) { ux = 1; uy = 0; uz = 0; } { const l = 1 / len(ux, uy, uz); ux *= l; uy *= l; uz *= l; }
    const vx = m[1] * uz - m[2] * uy, vy = m[2] * ux - m[0] * uz, vz = m[0] * uy - m[1] * ux; let ao = 0;
    for (const c of CONES) { const dx = ux * c[0] + vx * c[1] + m[0] * c[2], dy = uy * c[0] + vy * c[1] + m[1] * c[2], dz = uz * c[0] + vz * c[1] + m[2] * c[2]; let v = 1; for (const t of [0.35, 0.9, 2, 4, 7]) { const a = fld.d(x + dx * t, y + dy * t, z + dz * t) / (t * 0.62); if (a < v) v = a; if (v <= 0) break; } ao += max(0, v) * c[3]; }
    shade(team, mat, x, y, z, m[0], m[1], m[2], curv, ao, o);
    // tangent space of the interpolated vertex frame (the shader builds exactly the same one)
    let l = tx * Nx + ty * Ny + tz * Nz, Tx = tx - Nx * l, Ty = ty - Ny * l, Tz = tz - Nz * l; l = 1 / (len(Tx, Ty, Tz) || 1); Tx *= l; Ty *= l; Tz *= l; const Bx = Ny * Tz - Nz * Ty, By = Nz * Tx - Nx * Tz, Bz = Nx * Ty - Ny * Tx;
    const w = tid[i] * 11; out[w] = cl(Math.round((n[0] * Tx + n[1] * Ty + n[2] * Tz) * 127 + 128), 0, 255); out[w + 1] = cl(Math.round((n[0] * Bx + n[1] * By + n[2] * Bz) * 127 + 128), 0, 255); out[w + 2] = cl(Math.round(ao * 255), 0, 255); out[w + 3] = Math.round(o[3] * 255);
    for (let c = 0; c < 3; c++) out[w + 4 + c] = cl(Math.round(toSrgb(cl(o[c], 0, 1)) * 255), 0, 255); for (let c = 0; c < 4; c++) out[w + 7 + c] = Math.round(o[4 + c] * 255);
  }
}
if (!isMainThread) { bakeTexels(workerData); parentPort.postMessage('done'); }

// =============================================================================================== main
async function main() {
  const arg = k => { const i = process.argv.indexOf('--' + k); return i < 0 ? null : process.argv[i + 1]; }, fast = process.argv.includes('--fast'), SIZE = +(arg('size') || (fast ? 512 : 1024)), only = arg('team');
  const t0 = Date.now(), log = s => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`), req = createRequire(path.join(DEPS, 'x.js'));
  const { MeshoptSimplifier, MeshoptEncoder } = await import(pathToFileURL(req.resolve('meshoptimizer'))), watlas = await import(pathToFileURL(path.join(DEPS, 'watlas', 'dist', 'watlas.js')));
  await Promise.all([MeshoptSimplifier.ready, MeshoptEncoder.ready, watlas.Initialize()]);
  const outDir = path.join(here, '..', 'assets', 'soldier'); fs.mkdirSync(outDir, { recursive: true });
  for (const team of only ? [only] : ['CT', 'T']) {
    const names = ['body', 'head0', 'head1', 'head2'], meshes = [];
    for (const name of names) {
      const fld = field(team, name), head = name !== 'body', h = fast ? (head ? 0.22 : 0.3) : head ? 0.16 : 0.22;
      const { pos, idx: raw } = surfaceNets(fld, head ? [-6, 56, -9.5] : [-17.5, -0.6, -24], head ? [6, 75.5, 7] : [17.5, 64, 14], h), n = pos.length / 3, nor = new Float32Array(n * 3), g = [0, 0, 0]; let list = null, key = '';
      for (let i = 0; i < n; i++) {
        let x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; const k = (x | 0) + ',' + (y | 0) + ',' + (z | 0); if (k !== key) { key = k; list = fld.cull((x | 0) + Math.sign(x) * 0.5, (y | 0) + 0.5, (z | 0) + Math.sign(z) * 0.5, 2); }
        for (let s = 0; s < 2; s++) { const d = fld.d(x, y, z, list); grad(fld, x, y, z, 0.07, g, list); x -= g[0] * d * 0.8; y -= g[1] * d * 0.8; z -= g[2] * d * 0.8; }
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; grad(fld, x, y, z, 0.11, g, list); nor.set(g, i * 3);
      }
      const idx = dropShells(pos, raw), target = head ? 2300 : 12400, fix = new Uint8Array(n);
      const [low, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, nor, 3, [0.35, 0.35, 0.35], null, target * 3, 1, ['Prune', 'RegularizeLight']);
      const used = new Int32Array(n).fill(-1), P = [], N = []; const I = low.map(v => { if (used[v] < 0) { used[v] = P.length / 3; P.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]); N.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]); } return used[v]; });
      log(`${team} ${name}: ${idx.length / 3} -> ${I.length / 3} triangles, ${P.length / 3} vertices, error ${(err).toFixed(4)}`);
      meshes.push({ name, fld, P: new Float32Array(P), N: new Float32Array(N), I: new Uint32Array(I), head });
    }
    // ---- UV atlas: heads and hands get more texels
    const atlas = new watlas.Atlas();
    for (const m of meshes) { m.U = unwrap(m.P, m.I, m.head ? 1.3 : 1); atlas.addUvMesh({ vertexUvData: m.U.uv, vertexCount: m.U.ref.length, vertexStride: 8, indexData: m.U.idx, indexCount: m.U.idx.length }); }
    log(`${team} charts: ${meshes.map(m => m.U.charts).join(' + ')}`);
    atlas.computeCharts({}); atlas.packCharts({ resolution: SIZE, padding: 3, bilinear: true, bruteForce: !fast, rotateCharts: true });
    const W = atlas.width, H = atlas.height; log(`${team} atlas ${W}x${H}, ${atlas.chartCount} charts, ${atlas.atlasCount} page(s), ${atlas.texelsPerUnit.toFixed(1)} texels per inch`);
    // ---- final vertices: position, normal, uv, weights
    const V = { p: [], n: [], uv: [], si: [], sw: [], mesh: [] }, sets = []; const w = new Float64Array(NB);
    meshes.forEach((m, mi) => {
      const a = atlas.getMesh(mi), base = V.p.length / 3, I = new Uint32Array(a.indexCount); a.getIndexArray(I);
      for (let i = 0; i < a.vertexCount; i++) {
        const v = a.getVertex(i), r = m.U.ref[v.xref] * 3, x = m.P[r], y = m.P[r + 1], z = m.P[r + 2]; V.p.push(x, y, z); V.n.push(m.N[r], m.N[r + 1], m.N[r + 2]); V.uv.push(v.uv[0] / W, v.uv[1] / H);
        m.fld.d(x - m.N[r] * 0.05, y - m.N[r + 1] * 0.05, z - m.N[r + 2] * 0.05); weights(m.fld.best, x, y, z, w);
        const o = [...w.keys()].sort((p, q) => w[q] - w[p]).slice(0, 4), s = o.reduce((q, k) => q + w[k], 0) || 1, b = o.map(k => Math.round(w[k] / s * 255)); b[0] += 255 - b.reduce((q, k) => q + k, 0); V.si.push(...o.map((k, j) => (b[j] ? k : 0))); V.sw.push(...b);
      }
      sets.push(Array.from(I, k => k + base));
    });
    // ---- LOD1 shares the vertices
    const P = new Float32Array(V.p), att = new Float32Array(V.p.length / 3 * 5); for (let i = 0; i < V.p.length / 3; i++) { att.set([V.n[i * 3], V.n[i * 3 + 1], V.n[i * 3 + 2], V.uv[i * 2] * 4, V.uv[i * 2 + 1] * 4], i * 5); }
    const lods = sets.map((s, i) => Array.from(MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(s), P, 3, att, 5, [0.15, 0.15, 0.15, 0.1, 0.1], null, (i ? 620 : 2700) * 3, 1)[0]));
    log(`${team} lod1: ${lods.map(l => l.length / 3).join(' + ')} triangles`);

    // ---- rasterise triangles into texels
    const owner = new Int32Array(W * H).fill(-1), dist = new Float32Array(W * H).fill(9), bary = new Float32Array(W * H * 2), tris = []; sets.forEach((s, mi) => { for (let i = 0; i < s.length; i += 3) tris.push([s[i], s[i + 1], s[i + 2], mi]); });
    tris.forEach(([a, b, c], ti) => {
      const ax = V.uv[a * 2] * W, ay = V.uv[a * 2 + 1] * H, bx = V.uv[b * 2] * W, by = V.uv[b * 2 + 1] * H, cx = V.uv[c * 2] * W, cy = V.uv[c * 2 + 1] * H, ar = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (abs(ar) < 1e-6) return;
      const la = len(cx - bx, cy - by, 0) / abs(ar), lb = len(cx - ax, cy - ay, 0) / abs(ar), lc = len(bx - ax, by - ay, 0) / abs(ar);
      for (let y = max(0, Math.floor(min(ay, by, cy) - 1.5)); y <= min(H - 1, max(ay, by, cy) + 1.5); y++) for (let x = max(0, Math.floor(min(ax, bx, cx) - 1.5)); x <= min(W - 1, max(ax, bx, cx) + 1.5); x++) {
        const px = x + 0.5, py = y + 0.5, u = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / ar, v = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / ar, t = 1 - u - v, out = max(-u / la, -v / lb, -t / lc, 0);
        const o = y * W + x; if (out < 1.3 && out < dist[o]) { dist[o] = out; owner[o] = ti; let U = max(u, 0), Q = max(v, 0), R = max(t, 0); const s = U + Q + R; bary[o * 2] = U / s; bary[o * 2 + 1] = Q / s; }
      }
    });
    const counts = [0, 0, 0, 0]; for (let o = 0; o < W * H; o++) if (owner[o] >= 0) counts[tris[owner[o]][3]]++;
    const total = counts.reduce((a, b) => a + b, 0), buf = { texel: new SharedArrayBuffer(total * 36), tid: new SharedArrayBuffer(total * 4), out: new SharedArrayBuffer(W * H * 11) }, T = new Float32Array(buf.texel), tid = new Int32Array(buf.tid), out = new Uint8Array(buf.out), cur = counts.map((_, i) => counts.slice(0, i).reduce((a, b) => a + b, 0)), first = cur.slice();
    const tang = i => { const x = V.n[i * 3], z = V.n[i * 3 + 2]; const a = z + 1e-4, l = 1 / sq(a * a + x * x); return [a * l, 0, -x * l]; }, TG = []; for (let i = 0; i < V.n.length / 3; i++) TG.push(tang(i));
    for (let o = 0; o < W * H; o++) { // walk in small blocks so neighbouring texels share culled lists
      if (owner[o] < 0) continue; const [a, b, c, mi] = tris[owner[o]], u = bary[o * 2], v = bary[o * 2 + 1], t = 1 - u - v, i = cur[mi]++, q = i * 9; tid[i] = o;
      for (let k = 0; k < 3; k++) { T[q + k] = V.p[a * 3 + k] * u + V.p[b * 3 + k] * v + V.p[c * 3 + k] * t; T[q + 3 + k] = V.n[a * 3 + k] * u + V.n[b * 3 + k] * v + V.n[c * 3 + k] * t; T[q + 6 + k] = TG[a][k] * u + TG[b][k] * v + TG[c][k] * t; }
      const l = 1 / len(T[q + 3], T[q + 4], T[q + 5]); T[q + 3] *= l; T[q + 4] *= l; T[q + 5] *= l;
    }
    const jobs = []; names.forEach((name, mi) => { const n = counts[mi], parts = Math.ceil(n / 45000); for (let j = 0; j < parts; j++) jobs.push({ team, name, W, buf, start: first[mi] + Math.floor(n * j / parts), end: first[mi] + Math.floor(n * (j + 1) / parts) }); });
    log(`${team} baking ${total} texels (${(total / (W * H) * 100).toFixed(0)}% of the atlas) in ${jobs.length} jobs`);
    await new Promise((res, rej) => { let run = 0, next = 0; const go = () => { while (run < min(7, os.cpus().length - 2) && next < jobs.length) { run++; const wk = new Worker(fileURLToPath(import.meta.url), { workerData: jobs[next++] }); wk.on('message', () => { run--; wk.terminate(); if (next >= jobs.length && run === 0) res(); else go(); }); wk.on('error', rej); } }; go(); });
    log(`${team} baked`);

    // ---- fill the gaps between charts: push-pull, so mip maps never pick up foreign colours
    const fill = (src) => { const C = 11; const lv = [{ w: W, h: H, d: Float32Array.from(src), a: Float32Array.from(owner, v => (v >= 0 ? 1 : 0)) }];
      while (lv[lv.length - 1].w > 1 || lv[lv.length - 1].h > 1) { const p = lv[lv.length - 1], w2 = max(1, (p.w + 1) >> 1), h2 = max(1, (p.h + 1) >> 1), d = new Float32Array(w2 * h2 * C), a = new Float32Array(w2 * h2); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const o = y * p.w + x, q = (y >> 1) * w2 + (x >> 1), k = p.a[o]; if (k > 0) { a[q] += k; for (let c = 0; c < C; c++) d[q * C + c] += p.d[o * C + c] * k; } } for (let q = 0; q < w2 * h2; q++) if (a[q] > 0) { for (let c = 0; c < C; c++) d[q * C + c] /= a[q]; a[q] = 1; } lv.push({ w: w2, h: h2, d, a }); }
      for (let i = lv.length - 2; i >= 0; i--) { const p = lv[i], n = lv[i + 1]; for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const o = y * p.w + x; if (p.a[o] > 0) continue; const q = (y >> 1) * n.w + (x >> 1); for (let c = 0; c < C; c++) p.d[o * C + c] = n.d[q * C + c]; p.a[o] = 1; } } return lv[0].d; };
    const F = fill(out);

    // ---- write: textures as WebP, mesh as deflated planes
    const rgb = Buffer.alloc(W * H * 3); for (let o = 0; o < W * H; o++) for (let c = 0; c < 3; c++) rgb[o * 3 + c] = F[o * 11 + 4 + c];
    const quad = Buffer.alloc(W * H * 2); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 11; quad[y * W * 2 + x] = F[o]; quad[y * W * 2 + W + x] = F[o + 1]; }
    const mw = W >> 1, mh = H >> 1, mask = Buffer.alloc(mw * mh * 6); for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) for (let c = 0; c < 6; c++) { let s = 0; for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) s += F[((y * 2 + j) * W + x * 2 + i) * 11 + (c < 2 ? 2 : 5) + c]; mask[((c >> 1) * mh + y) * mw * 2 + (c & 1) * mw + x] = s / 4; }
    const tmp = path.join(DEPS, '..', 'bake'); fs.mkdirSync(tmp, { recursive: true });
    const webp = await encodeWebp([{ png: png(W, H, rgb, 3), q: 0.82 }, { png: png(W * 2, H, quad, 1), q: 0.76 }, { png: png(mw * 2, mh * 3, mask, 1), q: 0.72 }], tmp, team);
    const nv = V.p.length / 3, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < V.p.length; i++) { lo[i % 3] = min(lo[i % 3], V.p[i]); hi[i % 3] = max(hi[i % 3], V.p[i]); }
    // reorder for the vertex cache and for compression
    const all = new Uint32Array([...sets.flat(), ...lods.flat()]), remap = MeshoptEncoder.reorderMesh(new Uint32Array(sets.flat()), true, true)[0]; const ordered = sets.map(s => { const c = new Uint32Array(s); MeshoptEncoder.reorderMesh(c, true, true); return c; });
    const seen = new Int32Array(nv).fill(-1), order = []; const see = v => { if (seen[v] < 0) { seen[v] = order.length; order.push(v); } return seen[v]; };
    const tri = sets.map(s => cacheOrder(s, nv)); const idxOut = [...tri, ...lods.map(l => cacheOrder(l, nv))].map(s => Uint16Array.from(s, see));
    const q16 = (v, a, b) => cl(Math.round((v - a) / (b - a) * 65535), 0, 65535), oct = (x, y, z) => { const s = abs(x) + abs(y) + abs(z); x /= s; y /= s; z /= s; if (z < 0) { const a = (1 - abs(y)) * (x < 0 ? -1 : 1), b = (1 - abs(x)) * (y < 0 ? -1 : 1); x = a; y = b; } return [Math.round(x * 127), Math.round(y * 127)]; };
    const nn = order.length, pq = new Uint16Array(nn * 3), nq = new Int8Array(nn * 2), uq = new Uint16Array(nn * 2), siq = new Uint8Array(nn * 4), swq = new Uint8Array(nn * 4);
    order.forEach((v, i) => { for (let k = 0; k < 3; k++) pq[i * 3 + k] = q16(V.p[v * 3 + k], lo[k], hi[k]); nq.set(oct(V.n[v * 3], V.n[v * 3 + 1], V.n[v * 3 + 2]), i * 2); uq[i * 2] = q16(V.uv[v * 2], 0, 1); uq[i * 2 + 1] = q16(V.uv[v * 2 + 1], 0, 1); for (let k = 0; k < 4; k++) { siq[i * 4 + k] = V.si[v * 4 + k]; swq[i * 4 + k] = V.sw[v * 4 + k]; } });
    const planes = [...split16(pq, 3), ...split16(uq, 2), delta8(new Uint8Array(nq.buffer), 2), planar(siq, 4), planar(swq, 4), ...idxOut.map(s => zig(s))], meshBytes = zlib.deflateRawSync(Buffer.concat(planes), { level: 9 });
    const head = Buffer.from(JSON.stringify({ v: 1, nv: nn, lo, hi, W, H, idx: idxOut.map(s => s.length), mesh: meshBytes.length, tex: webp.map(b => b.length) })), hl = Buffer.alloc(4); hl.writeUInt32LE(head.length);
    const file = path.join(outDir, team.toLowerCase() + '.bin'); fs.writeFileSync(file, Buffer.concat([hl, head, meshBytes, ...webp]));
    log(`${team} wrote ${file}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB (mesh ${(meshBytes.length / 1024).toFixed(0)}, colour ${(webp[0].length / 1024).toFixed(0)}, normals ${(webp[1].length / 1024).toFixed(0)}, ao+rough+masks ${(webp[2].length / 1024).toFixed(0)})`);
    atlas.delete();
  }
}
// Greedy vertex cache order (Forsyth-like, small LRU) keeps the file free of extra tools at load time.
function cacheOrder(tri, nv) {
  const n = tri.length / 3, live = new Int32Array(nv), start = new Int32Array(nv + 1); for (const v of tri) live[v]++; for (let i = 0; i < nv; i++) start[i + 1] = start[i] + live[i];
  const fillp = start.slice(), adj = new Int32Array(tri.length); for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) adj[fillp[tri[t * 3 + k]]++] = t;
  const done = new Uint8Array(n), cache = [], out = []; let scan = 0;
  for (let c = 0; c < n; c++) {
    let best = -1, bs = -1; for (let i = 0; i < cache.length; i++) { const v = cache[i]; for (let a = start[v]; a < start[v + 1]; a++) { const t = adj[a]; if (done[t]) continue; let s = 0; for (let k = 0; k < 3; k++) { const u = tri[t * 3 + k], p = cache.indexOf(u); s += (p < 0 ? 0 : p < 3 ? 0.75 : Math.pow(1 - (p - 3) / 29, 1.5)) + 2 / sq(live[u]); } if (s > bs) { bs = s; best = t; } } if (i > 8 && best >= 0) break; }
    if (best < 0) { while (done[scan]) scan++; best = scan; } done[best] = 1;
    for (let k = 2; k >= 0; k--) { const u = tri[best * 3 + k]; live[u]--; const p = cache.indexOf(u); if (p >= 0) cache.splice(p, 1); cache.unshift(u); } cache.length = min(cache.length, 32); out.push(tri[best * 3], tri[best * 3 + 1], tri[best * 3 + 2]);
  } return out;
}
// byte planes with per-component deltas compress far better than interleaved vertices
function split16(a, c) { const n = a.length / c, r = []; for (let k = 0; k < c; k++) { const lo = Buffer.alloc(n), hi = Buffer.alloc(n); let p = 0; for (let i = 0; i < n; i++) { const d = (a[i * c + k] - p) & 65535, z = ((d << 1) ^ (d & 32768 ? 65535 : 0)) & 65535; p = a[i * c + k]; lo[i] = z & 255; hi[i] = z >> 8; } r.push(hi, lo); } return r; }
function delta8(a, c) { const n = a.length / c, b = Buffer.alloc(a.length); for (let k = 0; k < c; k++) { let p = 0; for (let i = 0; i < n; i++) { b[k * n + i] = (a[i * c + k] - p) & 255; p = a[i * c + k]; } } return b; }
function planar(a, c) { const n = a.length / c, b = Buffer.alloc(a.length); for (let k = 0; k < c; k++) for (let i = 0; i < n; i++) b[k * n + i] = a[i * c + k]; return b; }
function zig(s) { const lo = Buffer.alloc(s.length), hi = Buffer.alloc(s.length); let p = 0; for (let i = 0; i < s.length; i++) { const d = (s[i] - p) & 65535, z = ((d << 1) ^ (d & 32768 ? 65535 : 0)) & 65535; p = s[i]; lo[i] = z & 255; hi[i] = z >> 8; } return Buffer.concat([hi, lo]); }

function png(w, h, data, ch) {
  const raw = Buffer.alloc((w * ch + 1) * h); for (let y = 0; y < h; y++) data.copy(raw, y * (w * ch + 1) + 1, y * w * ch, (y + 1) * w * ch);
  const chunk = (t, d) => { const b = Buffer.alloc(8 + d.length + 4); b.writeUInt32BE(d.length); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; }, hd = Buffer.alloc(13); hd.writeUInt32BE(w); hd.writeUInt32BE(h, 4); hd[8] = 8; hd[9] = ch === 3 ? 2 : 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', hd), chunk('IDAT', zlib.deflateSync(raw, { level: 5 })), chunk('IEND', Buffer.alloc(0))]);
}
async function encodeWebp(items, dir, tag) { // through headless Chrome's canvas encoder
  const { launch } = await import(pathToFileURL(path.join(here, 'cdp.mjs'))), page = await launch({ width: 200, height: 200 }), out = [];
  try { await page.goto('about:blank'); for (let i = 0; i < items.length; i++) { fs.writeFileSync(path.join(dir, `${tag}-${i}.png`), items[i].png);
    const b64 = await page.eval(`(async () => { const r = await fetch('data:image/png;base64,${items[i].png.toString('base64')}'), m = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), c = new OffscreenCanvas(m.width, m.height); c.getContext('2d').drawImage(m, 0, 0); const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: ${items[i].q} })).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); })()`);
    out.push(Buffer.from(b64, 'base64')); } } finally { await page.close(); } return out;
}
if (isMainThread && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });