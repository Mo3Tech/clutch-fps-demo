// Knife, grenades and the bomb. Coordinates are (f, u, x) inches, origin = centre of the hold.
import { M, tint, arc } from './weapon-kit.js';

// upright: run a lathe (points [u, r]) around the vertical axis
const up = (k, pts, mat, o = {}) => k.with(v => [v[0] + (o.cx || 0), -v[2], v[1] - (o.cf || 0)], () => k.lathe(pts, mat, { s: 32, ...o }));

// ---------------------------------------------------------------- bayonet style knife, blade along the barrel axis, edge down
export function knife(k) {
  const spine = [[2.55, 0.62], [6.5, 0.62], [7.3, 0.44], [8.5, -0.06]], mid = [[2.55, -0.02], [6.3, -0.02], [7.2, 0.0], [8.5, -0.06]], edge = [[2.95, -0.62], [6.2, -0.62], [7.1, -0.5], [7.9, -0.26], [8.5, -0.06]];
  const at = (L, f) => { for (let i = 0; i + 1 < L.length; i++) if (f <= L[i + 1][0]) { const t = Math.max(0, (f - L[i][0]) / (L[i + 1][0] - L[i][0])); return L[i][1] + (L[i + 1][1] - L[i][1]) * t; } return L[L.length - 1][1]; };
  const tip = f => Math.min(1, Math.max(0.03, (8.5 - f) / 1.7)) ** 0.7;
  const S = tint(M.bright, 0xb9b8b4, { r: 0.28, w: 0.3 }), dark = tint(M.dark, 0x35373b, { r: 0.4 });
  // flat body (dark coated) and ground bevel (bright)
  k.prof([...spine, ...mid.slice(0, -1).reverse()].map(p => [...p, 0]), 0.2, dark, { b: 0.012, r: 0, warp: (x, f, u) => [x * tip(f) * (u > 0.1 && f > 6.5 ? 0.75 : 1), f, u] });
  k.prof([...mid, ...edge.slice(0, -1).reverse()].map(p => [...p, 0]), 0.2, S, { b: 0, r: 0, crease: 20, warp: (x, f, u) => { const t = Math.min(1, Math.max(0, (u - at(edge, f)) / Math.max(0.02, at(mid, f) - at(edge, f)))); return [x * (0.03 + 0.97 * t) * tip(f), f, u]; } });
  k.prof([[2.2, -0.55, 0.1], [2.95, -0.6, 0.02], [2.95, 0.6], [2.2, 0.6]], 0.2, dark, { b: 0.02 });
  if (k.hi) { k.mirror(() => k.prof([[3.0, 0.2, 0.06], [6.2, 0.2, 0.06], [6.2, 0.4, 0.06], [3.0, 0.4, 0.06]], 0.004, M.black, { x: 0.1, b: 0 })); for (let i = 0; i < 11; i++) k.prof([[3.3 + i * 0.26, 0.6], [3.52 + i * 0.26, 0.6], [3.34 + i * 0.26, 0.74]], 0.17, dark, { b: 0, r: 0 }); }
  // guard, handle, pommel
  k.prof([[2.02, 0.98, 0.1], [2.24, 0.98, 0.1], [2.24, -1.15, 0.1], [2.02, -1.3, 0.1]], 0.66, M.dark, { b: 0.06 });
  const P = tint(M.poly, 0x2c2e2a);
  k.loft([{ f: -2.5, u: 0, w: 0.94, h: 1.22 }, { f: -1.2, u: 0, w: 1.0, h: 1.3 }, { f: 0.5, u: 0.02, w: 0.96, h: 1.2 }, { f: 2.05, u: 0.02, w: 0.92, h: 1.22 }].map(s => ({ ...s, n: 2.5 })), P, { s: 28, cap: 0.05 });
  if (k.hi) for (let i = 0; i < 13; i++) k.loft([{ f: -2.2 + i * 0.32, u: 0.01, w: 1.05, h: 1.33, n: 2.5 }, { f: -2.02 + i * 0.32, u: 0.01, w: 1.05, h: 1.33, n: 2.5 }], P, { s: 28, sub: 1, cap: 0.05 });
  k.prof([[-3.1, 0.62, 0.15], [-2.48, 0.66], [-2.48, -0.66], [-3.1, -0.62, 0.15]], 0.84, M.dark, { b: 0.1 }); k.pin(-2.8, 0, 0.16, -0.44, 0.44, M.steel); k.box(-3.18, -3.08, -0.2, 0.2, 0.3, M.dark);
  return { muzzle: [8.5, 0], eject: [0, 0], sight: [2, 0.6], travel: 0, length: 11.7, hold: 'knife' };
}

// fuze head, lever and safety ring shared by the grenades. u = top of the body, R = body radius below the lever
function fuze(k, u, R, { lever = 3, mat = M.park, lev = M.park } = {}) {
  up(k, [[u - 0.05, 0], [u - 0.05, 0.52], [u + 0.1, 0.52], [u + 0.14, 0.4], [u + 0.45, 0.4], [u + 0.5, 0.34], [u + 0.95, 0.34], [u + 1.0, 0.28], [u + 1.0, 0]], mat, { s: 20 });
  k.box(-0.42, 0.34, u + 0.5, u + 1.02, 0.5, mat, { b: 0.06 });
  k.part('lever', () => k.strip([[-0.3, u + 1.07], [0.35, u + 1.1], [0.7, u + 0.95], [R * 0.72, u + 0.45], [R + 0.16, u - 0.4], [R + 0.2, u - lever * 0.6], [R + 0.1, u - lever]], 0.06, 0.44, lev, { b: 0.015 }), [-0.3, u + 1.0, 0]);
  k.part('pin', () => {
    k.pin(-0.05, u + 0.72, 0.035, -0.42, 0.42, M.steel, { s: 8 });
    const c = [-0.95, -0.05, u + 0.3]; k.wire(Array.from({ length: 14 }, (_, i) => { const a = i / 14 * 6.283; return [c[0] + Math.sin(a) * 0.12, c[1] + Math.cos(a) * 0.5, c[2] + Math.sin(a) * 0.48]; }), 0.045, M.steel, { closed: true, s: 7, n: 30 });
    k.wire([[-0.42, -0.05, u + 0.72], [-0.6, -0.05, u + 0.74], [-0.78, -0.05, u + 0.7]], 0.04, M.steel, { n: 5, s: 6 });
  }, [-0.05, u + 0.72, 0]);
}
const band = (k, r, u0, u1, mat) => up(k, [[u0, r - 0.02], [u0, r], [u1, r], [u1, r - 0.02]], mat, { s: 36 });

export function he(k) {
  const g = tint(M.green, 0x4a5233, { r: 0.5 });
  const pts = Array.from({ length: 15 }, (_, i) => { const a = -Math.PI / 2 + i / 14 * Math.PI; return [Math.sin(a) * 1.28, Math.cos(a) * 1.25]; }); pts[0][1] = 0; pts[14][1] = 0; up(k, pts, g, { s: 32, crease: 60 });
  if (k.hi) { band(k, 1.262, -0.06, 0.06, g); up(k, [[0.52, 1.14], [0.56, 1.145], [0.72, 1.065], [0.76, 1.02]], M.yellow, { s: 32, crease: 60 }); }
  fuze(k, 1.24, 1.16, { lever: 2.7, lev: tint(M.green, 0x5a6140) }); return { muzzle: [0, 2], eject: [0, 0], sight: [0, 2], travel: 0, length: 3.6, hold: 'nade', r: 1.25 };
}
export function flash(k) {
  const s = tint(M.park, 0x5d6062, { r: 0.42 });
  const hexa = (u0, u1, r) => k.with(v => [v[0], -v[2], v[1]], () => k.cross(Array.from({ length: 6 }, (_, i) => [Math.cos(i * 1.0472) * r, Math.sin(i * 1.0472) * r, 0.05]), u0, u1, s, { b: 0.07 }));
  hexa(-2.2, -1.62, 1.02); hexa(1.3, 1.88, 1.02); up(k, [[-1.65, 0], [-1.65, 0.84], [1.32, 0.84], [1.32, 0]], s, { s: 28 });
  if (k.hi) for (let r = 0; r < 4; r++) for (let i = 0; i < 6; i++) { const a = (i + r % 2 * 0.5) * 1.0472, c = Math.cos(a), q = Math.sin(a); k.with(v => [c * v[0] - q * v[2], v[1], q * v[0] + c * v[2]], () => k.pin(0, -1.16 + r * 0.72, 0.17, 0.8, 0.846, M.black, { s: 12, ch: 0 })); }
  band(k, 0.85, -0.12, 0.1, tint(M.white, 0x5f86b8)); fuze(k, 1.84, 0.95, { lever: 3.1, lev: tint(M.park, 0x77797a) }); return { muzzle: [0, 2.8], eject: [0, 0], sight: [0, 3], travel: 0, length: 5.1, hold: 'nade', r: 0.9 };
}
const can = (k, body, top, H, R) => {
  up(k, [[-H, 0], [-H, R - 0.1], [-H + 0.05, R], [-H + 0.14, R], [-H + 0.18, R - 0.05], [H - 0.18, R - 0.05], [H - 0.14, R], [H - 0.04, R], [H, R - 0.08], [H - 0.08, R - 0.14], [H - 0.08, 0]], body, { s: 36 });
  up(k, [[H - 0.09, R - 0.15], [H - 0.02, R - 0.3], [H - 0.02, 0]], top, { s: 30 });
};
export function smoke(k) {
  const g = tint(M.green, 0x58614f, { r: 0.5 }); can(k, g, tint(M.green, 0x9a9d93), 2.3, 1.16);
  band(k, 1.125, 0.9, 1.5, tint(M.white, 0xc9cabf)); band(k, 1.125, -1.5, -1.3, tint(M.white, 0xc9cabf));
  if (k.hi) for (let i = 0; i < 4; i++) { const a = i * 1.5708 + 0.78; k.post(Math.cos(a) * 0.72, Math.sin(a) * 0.72, 0.13, 2.26, 2.3, M.black, { s: 10, ch: 0 }); }
  fuze(k, 2.24, 1.12, { lever: 3.6, lev: tint(M.green, 0x6b7360) }); return { muzzle: [0, 3.2], eject: [0, 0], sight: [0, 3], travel: 0, length: 5.7, hold: 'nade', r: 1.15 };
}
export function incendiary(k) {
  const g = tint(M.paint || M.olive, 0x8c3a22, { r: 0.48 }); can(k, g, tint(M.olive, 0x7a7c78, { m: 0.8 }), 2.3, 1.16);
  band(k, 1.125, 0.7, 1.35, tint(M.white, 0x1c1c1c)); band(k, 1.128, 0.94, 1.1, M.yellow); band(k, 1.125, -1.55, -1.35, tint(M.white, 0x1c1c1c));
  fuze(k, 2.24, 1.12, { lever: 3.6, lev: tint(M.olive, 0x8b8c86, { m: 0.9 }) }); return { muzzle: [0, 3.2], eject: [0, 0], sight: [0, 3], travel: 0, length: 5.7, hold: 'nade', r: 1.15 };
}
export function molotov(k) {
  const glass = tint(M.clean || M.glass, 0x5a3a12, { r: 0.08, m: 0.15, kind: 4 }), cloth = tint(M.white, 0xb9ab8c, { r: 0.95, kind: 7 });
  up(k, [[-2.9, 0], [-2.86, 1.05], [-2.75, 1.2], [-2.6, 1.25], [0.6, 1.25], [1.2, 1.12], [1.75, 0.78], [2.3, 0.5], [2.9, 0.44], [3.5, 0.42], [3.5, 0.5], [3.75, 0.5], [3.78, 0.42], [3.78, 0]], glass, { s: 32, crease: 50 });
  band(k, 1.27, -1.9, 0.1, tint(M.white, 0xc8b98e, { r: 0.8 })); if (k.hi) { band(k, 1.275, -0.35, -0.1, M.red); band(k, 1.275, -1.75, -1.6, M.red); }
  // rag stuffed in the neck and tied
  k.loft([{ f: 0, u: 3.55, w: 0.66, h: 0.66, t: 90 }, { f: 0.05, u: 4.0, w: 0.95, h: 0.8, t: 85 }, { f: 0.25, u: 4.5, w: 0.8, h: 0.5, t: 60 }, { f: 0.7, u: 4.75, w: 0.7, h: 0.3, t: 20 }, { f: 1.15, u: 4.55, w: 0.6, h: 0.16, t: -50 }, { f: 1.35, u: 3.9, w: 0.5, h: 0.1, t: -80 }], cloth, { s: 18, cap: 0.03 });
  k.loft([{ f: -0.1, u: 3.9, w: 0.7, h: 0.4, t: 110 }, { f: -0.45, u: 4.35, w: 0.6, h: 0.22, t: 130 }, { f: -0.85, u: 4.3, w: 0.5, h: 0.14, t: 220 }, { f: -1.0, u: 3.8, w: 0.45, h: 0.08, t: 260 }], cloth, { s: 14, cap: 0.02 });
  band(k, 0.53, 3.1, 3.32, cloth); return { muzzle: [0.6, 4.8], eject: [0, 0], sight: [0, 4], travel: 0, length: 7.7, hold: 'nade', r: 1.25, flame: [0.5, 4.9] };
}

// ---------------------------------------------------------------- C4: lies flat, keypad on top, long side across
export function c4(k) {
  const brick = tint(M.olive, 0x8a7f5e, { r: 0.72, w: 0.15 }), tape = tint(M.poly, 0x1f2023, { r: 0.42, w: 0.2 }), pcb = tint(M.poly, 0x33363a);
  for (const x of [-3.05, 0, 3.05]) k.prof([[-2.6, -1.05], [2.6, -1.05], [2.6, 0.6], [-2.6, 0.6]], 2.95, brick, { x, b: 0.14, r: 0.16 });
  for (const x of [-3.5, 2.9]) k.prof([[-2.66, -1.11], [2.66, -1.11], [2.66, 0.66], [-2.66, 0.66]], 0.95, tape, { x, b: 0.05, r: 0.2 });
  // control unit
  k.prof([[-1.75, 0.6], [1.95, 0.6], [1.95, 1.3, 0.1], [-1.75, 1.05, 0.1]], 5.0, pcb, { x: -0.2, b: 0.1 });
  const top = f => 1.05 + (f + 1.75) / 3.7 * 0.25, slope = 3.87;
  k.tilt(slope, -1.75, 1.05, () => {
    k.box(0.85, 1.65, 1.02, 1.12, 3.5, M.black, { x: -0.35, b: 0.03 });
    k.part('lcd', () => k.box(0.95, 1.55, 1.11, 1.13, 3.2, tint(M.clean || M.glassG, 0x2c4a2a, { r: 0.2, m: 0, kind: 4 }), { x: -0.35, b: 0 }));
    if (k.hi) for (let i = 0; i < 7; i++) k.part('digit' + i, () => { const x = -1.68 + i * 0.44; k.box(1.06, 1.44, 1.128, 1.134, 0.05, M.green ? tint(M.white, 0x9dff7a) : M.white, { x: x - 0.1, b: 0 }); k.box(1.06, 1.44, 1.128, 1.134, 0.05, tint(M.white, 0x9dff7a), { x: x + 0.1, b: 0 }); k.box(1.4, 1.45, 1.128, 1.134, 0.24, tint(M.white, 0x9dff7a), { x, b: 0 }); k.box(1.05, 1.1, 1.128, 1.134, 0.24, tint(M.white, 0x9dff7a), { x, b: 0 }); });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) k.box(-1.45 + r * 0.72, -0.92 + r * 0.72, 1.03, 1.17, 0.62, r === 0 && c === 3 ? tint(M.red, 0xa8281f) : tint(M.poly, 0xc9c6ba, { r: 0.6, w: 0.3 }), { x: -1.75 + c * 0.78, b: 0.05 });
    k.pin(0, 0, 0.01, 0, 0.01, M.black); k.post(-0.2, 1.75, 0.16, 1.02, 1.14, M.red, { s: 12 }); k.post(0.4, 1.75, 0.16, 1.02, 1.14, tint(M.green, 0x49a037, { kind: 4 }), { s: 12 });
  });
  const W = (pts, c) => k.wire(pts, 0.07, tint(M.poly, c, { r: 0.4, w: 0, kind: 4 }), { s: 7, n: 26 });
  W([[1.9, 1.6, 1.0], [2.6, 2.0, 1.25], [3.4, 1.4, 1.05], [3.9, 0.6, 0.75], [4.1, 0.1, 0.5]], 0xb3221c); W([[1.9, 1.2, 1.0], [2.7, 1.2, 1.4], [3.3, 0.2, 1.1], [3.6, -0.8, 0.8], [3.8, -1.3, 0.5]], 0xd8b02c); W([[1.9, 0.8, 1.0], [2.5, 0.3, 1.3], [2.4, -1.0, 1.0], [2.0, -2.0, 0.8], [1.5, -2.4, 0.5]], 0x2b5fae); W([[-2.3, 1.3, 1.0], [-3.1, 1.7, 1.2], [-3.9, 0.9, 1.0], [-4.1, -0.4, 0.7], [-4.0, -1.4, 0.5]], 0x3f9a35);
  k.with(v => v, () => k.post(1.7, 2.35, 0.09, 0.6, 3.4, M.black, { s: 8 })); k.post(1.7, 2.35, 0.17, 0.6, 1.5, pcb, { s: 10 });
  return { muzzle: [0, 1], eject: [0, 0], sight: [0, 1], travel: 0, length: 9.1, hold: 'c4' };
}
