// Small hard-surface modelling kit used by every weapon.
// Authoring space is (f, u, x): f = inches forward of the grip (-Z), u = up (+Y), x = right (+X).
// A Kit collects primitives per animated part, then build() computes face-weighted normals, distance-to-edge data for
// per-pixel edge wear, grid slices big faces and bakes ambient occlusion into the vertices.
import * as THREE from 'three';

export const KIND = { metal: 0, wood: 1, stipple: 2, brushed: 3, clean: 4, polymer: 5, paint: 6, cloth: 7 };
const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
// colour is sRGB, r roughness, m metalness, w edge wear 0..1
const mk = (c, r, m, w, kind) => ({ c: hex(c), r, m, w, kind });
export const M = {
  blued: mk(0x53565e, 0.4, 0.68, 0.5, KIND.metal),
  dark: mk(0x46484e, 0.46, 0.6, 0.42, KIND.metal),
  park: mk(0x56585a, 0.54, 0.65, 0.5, KIND.metal),
  anod: mk(0x45474c, 0.5, 0.45, 0.42, KIND.metal),
  steel: mk(0xa9a7a3, 0.3, 1, 0.2, KIND.brushed),
  bright: mk(0xc9c7c2, 0.24, 1, 0.1, KIND.brushed),
  satin: mk(0xb0aeaa, 0.34, 1, 0.5, KIND.brushed),
  black: mk(0x0c0c0d, 0.8, 0, 0, KIND.clean),
  poly: mk(0x313337, 0.58, 0, 0.45, KIND.polymer),
  poly2: mk(0x3c3e43, 0.55, 0, 0.45, KIND.polymer),
  grip: mk(0x2b2c30, 0.72, 0, 0.3, KIND.stipple),
  rubber: mk(0x1b1b1c, 0.86, 0, 0.1, KIND.stipple),
  wood: mk(0x7a5030, 0.42, 0, 0.35, KIND.wood),
  woodDark: mk(0x5e3d26, 0.44, 0, 0.35, KIND.wood),
  olive: mk(0x525a3e, 0.58, 0, 0.4, KIND.paint),
  oliveDark: mk(0x434a34, 0.62, 0, 0.4, KIND.paint),
  brass: mk(0xd0a354, 0.28, 1, 0, KIND.brushed),
  copper: mk(0xc07a4e, 0.3, 1, 0, KIND.brushed),
  glass: mk(0x2c2450, 0.06, 1, 0, KIND.clean),
  glassG: mk(0x0e1517, 0.12, 0.3, 0, KIND.clean),
  white: mk(0xe6e4dc, 0.6, 0, 0, KIND.clean),
  red: mk(0xb3221c, 0.5, 0, 0.1, KIND.clean),
  yellow: mk(0xd8b02c, 0.55, 0, 0.2, KIND.clean),
  green: mk(0x3f5a35, 0.55, 0, 0.5, KIND.paint)
};
export const tint = (m, c, o = {}) => ({ ...m, c: hex(c), ...o });

// ---------------------------------------------------------------- 2D helpers
// pts: [f, u, radius?]. Rounds every corner that has a radius (default r0).
function roundPoly(pts, r0, segs) {
  const out = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], r = p[2] ?? r0;
    let ax = a[0] - p[0], ay = a[1] - p[1], bx = b[0] - p[0], by = b[1] - p[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (!(r > 0) || la < 1e-5 || lb < 1e-5) { out.push([p[0], p[1]]); continue; }
    ax /= la; ay /= la; bx /= lb; by /= lb;
    const cos = Math.max(-1, Math.min(1, ax * bx + ay * by)), half = Math.acos(cos) / 2;
    if (half > 1.53) { out.push([p[0], p[1]]); continue; }            // almost straight
    const t = Math.min(r / Math.tan(half), la * 0.49, lb * 0.49), rr = t * Math.tan(half);
    const turn = Math.PI - 2 * half, s = Math.max(1, Math.round(segs * turn / 1.57 * (rr > 0.12 ? 2 : 1) * (rr > 0.6 ? 1.6 : 1)));
    const cx = p[0] + (ax + bx) / Math.hypot(ax + bx, ay + by) * rr / Math.sin(half), cy = p[1] + (ay + by) / Math.hypot(ax + bx, ay + by) * rr / Math.sin(half);
    const a0 = Math.atan2(p[1] + ay * t - cy, p[0] + ax * t - cx); let d = Math.atan2(p[1] + by * t - cy, p[0] + bx * t - cx) - a0;
    while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    for (let k = 0; k <= s; k++) { const q = a0 + d * k / s; out.push([cx + Math.cos(q) * rr, cy + Math.sin(q) * rr]); }
  }
  return out;
}
const extent = p => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const q of p) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]); } return Math.max(b - a, d - c); };
const area2 = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a; };
export const arc = (cf, cu, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; return [cf + Math.cos(a) * r, cu + Math.sin(a) * r, 0]; });

// ---------------------------------------------------------------- Kit
export class Kit {
  constructor(hi) { this.hi = hi; this.parts = new Map(); this.stack = []; this.part('body', null); this.cur = this.parts.get('body'); this.xf = null; }

  part(name, fn, pivot) {
    if (!this.parts.has(name)) this.parts.set(name, { name, prims: [], pivot: pivot || [0, 0, 0] });
    if (fn) { const old = this.cur; this.cur = this.parts.get(name); fn(); this.cur = old; }
  }
  // run fn with every primitive passed through xf(v: [x, y, z]) => [x, y, z] (mirroring is detected and rewound)
  with(xf, fn) {
    const old = this.xf, of = this.flip, o = xf([0, 0, 0]), d = [0, 1, 2].map(i => { const e = [0, 0, 0]; e[i] = 0.01; const r = xf(e); return [r[0] - o[0], r[1] - o[1], r[2] - o[2]]; });
    const det = d[0][0] * (d[1][1] * d[2][2] - d[1][2] * d[2][1]) - d[0][1] * (d[1][0] * d[2][2] - d[1][2] * d[2][0]) + d[0][2] * (d[1][0] * d[2][1] - d[1][1] * d[2][0]);
    this.xf = old ? v => old(xf(v)) : xf; if (det < 0) this.flip = !of; fn(); this.xf = old; this.flip = of;
  }
  mirror(fn) { fn(); this.with(v => [-v[0], v[1], v[2]], fn); }
  // rotate (degrees) about the X axis through (f, u); positive lifts the muzzle
  tilt(deg, f, u, fn) { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); this.with(v => { const F = -v[2] - f, U = v[1] - u; return [v[0], u + F * s + U * c, -(f + F * c - U * s)]; }, fn); }

  add(pos, mat, { crease = 50, warp, wear = 1, noEdge, round = false, uv } = {}) {
    if (!pos.length) return;
    const t = [0, 0, 0];
    if (warp || this.xf) for (let i = 0; i < pos.length; i += 3) {
      let v = t; t[0] = pos[i]; t[1] = pos[i + 1]; t[2] = pos[i + 2];
      if (warp) { const r = warp(v[0], -v[2], v[1]); v = [r[0], r[2], -r[1]]; }
      if (this.xf) v = this.xf(v);
      pos[i] = v[0]; pos[i + 1] = v[1]; pos[i + 2] = v[2];
    }
    if (this.flip) for (let i = 0; i < pos.length; i += 9) { for (let k = 0; k < 3; k++) { const q = pos[i + 3 + k]; pos[i + 3 + k] = pos[i + 6 + k]; pos[i + 6 + k] = q; } if (uv) for (let k = 0; k < 2; k++) { const j = i / 9 * 6, q = uv[j + 2 + k]; uv[j + 2 + k] = uv[j + 4 + k]; uv[j + 4 + k] = q; } }
    this.cur.prims.push({ pos, mat, crease, wear, noEdge, round, uv });
  }
  geo(g, mat, o) { const s = g.index ? g.toNonIndexed() : g; this.add(Float32Array.from(s.attributes.position.array), mat, o); }

  // side profile [f, u, r?] extruded across the gun. w = full width, x = centre
  prof(pts, w, mat, { x = 0, b = 0.04, r = 0.05, holes, warp, crease, wear, seg } = {}) {
    const hi = this.hi, E = extent(pts); seg ??= E < 1.3 ? 1 : 2; if (E < 0.5) r = 0; if (!hi) { b = 0; r = Math.min(r, 0); }
    const clean = p => { let q = roundPoly(p, r, hi ? seg : 1); if (area2(q) < 0) q.reverse(); return q; };
    const shape = new THREE.Shape(clean(pts).map(p => new THREE.Vector2(p[0], p[1])));
    if (holes) for (const h of holes) shape.holes.push(new THREE.Path(clean(h).reverse().map(p => new THREE.Vector2(p[0], p[1]))));
    b = Math.min(b, w * 0.45);
    const g = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, steps: 1 });
    const p = g.attributes.position.array, out = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) { out[i] = p[i + 2] + b - w / 2 + x; out[i + 1] = p[i + 1]; out[i + 2] = -p[i]; }
    this.add(out, mat, { warp, crease, wear });
  }
  // cross section [x, u, r?] extruded along the barrel from f0 to f1
  cross(pts, f0, f1, mat, { b = 0.04, r = 0.05, warp, crease, wear, holes, seg } = {}) {
    const hi = this.hi, E = extent(pts); seg ??= E < 1.3 ? 1 : 2; if (E < 0.5) r = 0; if (!hi) { b = 0; r = 0; }
    const clean = p => { const q = roundPoly(p, r, hi ? seg : 1); if (area2(q) < 0) q.reverse(); return q; };
    const shape = new THREE.Shape(clean(pts).map(p => new THREE.Vector2(p[0], p[1])));
    if (holes) for (const h of holes) shape.holes.push(new THREE.Path(clean(h).reverse().map(p => new THREE.Vector2(p[0], p[1]))));
    const d = f1 - f0; b = Math.min(b, d * 0.45);
    const g = new THREE.ExtrudeGeometry(shape, { depth: d - 2 * b, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, steps: 1 });
    const out = Float32Array.from(g.attributes.position.array);
    for (let i = 2; i < out.length; i += 3) out[i] += b - f1;
    this.add(out, mat, { warp, crease, wear });
  }
  box(f0, f1, u0, u1, w, mat, o = {}) { this.prof([[f0, u0], [f1, u0], [f1, u1], [f0, u1]], w, mat, { r: o.b ?? 0.04, seg: 1, ...o }); }

  // revolve [f, r] about an axis parallel to the barrel at (x, u). Points run from the back to the front along the outside.
  lathe(pts, mat, { x = 0, u = 0, s = 20, a0 = 0, crease = 42, flat, warp, wear } = {}) {
    if (!this.hi) s = Math.max(5, Math.round(s * 0.36));
    const out = [], P = (p, k) => { const a = a0 + k / s * Math.PI * 2; return [x + Math.cos(a) * p[1], u + Math.sin(a) * p[1], -p[0]]; };
    for (let i = 0; i + 1 < pts.length; i++) for (let k = 0; k < s; k++) {
      const a = P(pts[i], k), b = P(pts[i], k + 1), c = P(pts[i + 1], k + 1), d = P(pts[i + 1], k);
      if (pts[i][1] > 1e-6) out.push(...a, ...c, ...b);
      if (pts[i + 1][1] > 1e-6) out.push(...a, ...d, ...c);
    }
    this.add(new Float32Array(out), mat, { crease: flat ? 1 : crease, warp, wear, round: true });
  }
  // capped cylinder along the barrel with chamfered rims; bore = radius of a hole in the front
  cyl(f0, f1, r, mat, { r1 = r, ch = 0.03, bore = 0, depth = 0.6, ...o } = {}) {
    if (!this.hi) ch = 0;
    const p = [[f0, 0], [f0, r - ch]]; if (ch) p.push([f0 + ch, r]); p.push([f1 - ch, r1]); if (ch) p.push([f1, r1 - ch]);
    if (bore && this.hi) p.push([f1, bore], [f1 - depth, bore * 0.96], [f1 - depth, 0]); else p.push([f1, 0]);
    this.lathe(p, mat, { s: 20, ...o });
  }
  // cylinder across the gun (pins, screws, knobs) from x0 to x1
  pin(f, u, r, x0, x1, mat, { s = 12, ch = 0.02, r1 = r, slot, warp, a0 } = {}) {
    if (!this.hi) { if (r < 0.14) return; ch = 0; }
    this.with(v => [x0 - v[2], u + v[1], -f + v[0]], () => this.cyl(0, x1 - x0, r, mat, { r1, s, ch, warp, a0 }));
    if (slot && this.hi) { const d = x1 > x0 ? 1 : -1; this.box(f - r * 0.85, f + r * 0.85, u - 0.018, u + 0.018, 0.012, M.black, { x: x1 + 0.001 * d, b: 0 }); }
  }
  // vertical cylinder
  post(f, x, r, u0, u1, mat, { s = 12, ch = 0.02, r1 = r } = {}) {
    if (!this.hi) { if (r < 0.1) return; ch = 0; }
    this.with(v => [x + v[0], u0 - v[2], -f + v[1]], () => this.cyl(0, u1 - u0, r, mat, { r1, s, ch }));
  }
  // smooth solid through cross sections. s: { f, u, w, h, t (path angle in degrees), n (roundness 2 = ellipse, 5 = boxy), x }
  loft(S, mat, { s = 24, sub = 3, cap = 0.25, warp, crease = 60, wear } = {}) {
    if (!this.hi) { s = Math.max(6, Math.round(s * 0.36)); sub = 1; }
    const key = ['f', 'u', 'w', 'h', 't', 'n', 'x'], def = { t: 0, n: 3, x: 0 };
    S = S.map(q => key.map(k => q[k] ?? def[k])); const rows = [];
    for (let i = 0; i + 1 < S.length; i++) for (let j = 0; j < sub; j++) {
      const t = j / sub, a = S[Math.max(0, i - 1)], b = S[i], c = S[i + 1], d = S[Math.min(S.length - 1, i + 2)];
      rows.push(b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)));
    }
    rows.push(S[S.length - 1]);
    const ring = (q, k, off) => { const a = k / s * Math.PI * 2, e = 2 / q[5], ca = Math.cos(a), sa = Math.sin(a), T = q[4] * Math.PI / 180;
      const X = Math.sign(ca) * Math.abs(ca) ** e * (q[2] / 2 - off), H = Math.sign(sa) * Math.abs(sa) ** e * (q[3] / 2 - off);
      return [q[6] + X, q[1] + Math.cos(T) * H, -(q[0] - Math.sin(T) * H)]; };
    const shift = (q, d) => { const T = q[4] * Math.PI / 180, r = q.slice(); r[0] += Math.cos(T) * d; r[1] += Math.sin(T) * d; return r; };
    const rings = []; const co = this.hi ? cap : 0;
    const a = rows[0], z = rows[rows.length - 1];
    if (co) { rings.push([shift(a, 0), co], [shift(a, co * 0.3), co * 0.3], [shift(a, co), 0]); } else rings.push([a, 0]);
    for (let i = 1; i + 1 < rows.length; i++) rings.push([rows[i], 0]);
    if (co) { rings.push([shift(z, -co), 0], [shift(z, -co * 0.3), co * 0.3], [shift(z, 0), co]); } else rings.push([z, 0]);
    const out = [], uv = []; let run = 0; const off = (S[0][0] * 1.7 + S[0][1]) % 7;
    const along = rings.map((r, i) => { if (i) run += Math.hypot(r[0][0] - rings[i - 1][0][0], r[0][1] - rings[i - 1][0][1]) + Math.abs(r[1] - rings[i - 1][1]); return run + off; }), girth = Math.max(...S.map(q => q[2] + q[3])) * 1.6;
    for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < s; k++) {
      const g0 = k / s * girth, g1 = (k + 1) / s * girth; uv.push(along[i], g0, along[i + 1], g1, along[i], g1, along[i], g0, along[i + 1], g0, along[i + 1], g1);
      const A = ring(rings[i][0], k, rings[i][1]), B = ring(rings[i][0], k + 1, rings[i][1]), C = ring(rings[i + 1][0], k + 1, rings[i + 1][1]), D = ring(rings[i + 1][0], k, rings[i + 1][1]);
      out.push(...A, ...C, ...B, ...A, ...D, ...C);
    }
    for (const [R, flip] of [[rings[0], false], [rings[rings.length - 1], true]]) {
      const c = [R[0][6], R[0][1], -R[0][0]];
      for (let k = 0; k < s; k++) { const A = ring(R[0], k, R[1]), B = ring(R[0], k + 1, R[1]); flip ? out.push(...c, ...B, ...A) : out.push(...c, ...A, ...B); for (const q of flip ? [c, B, A] : [c, A, B]) uv.push(q[1] + 3.3, q[0] + 1.7); }
    }
    this.add(new Float32Array(out), mat, { warp, crease, wear, round: true, uv });
  }
  // flat strip following a side path (trigger guards, levers, springs)
  strip(path, th, w, mat, o = {}) {
    const L = [], R = [], n = path.length;
    for (let i = 0; i < n; i++) {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)]; let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const h = (path[i][3] ?? th) / 2; L.push([path[i][0] - dy * h, path[i][1] + dx * h, 0]); R.push([path[i][0] + dy * h, path[i][1] - dx * h, 0]);
    }
    this.prof([...L, ...R.reverse()], w, mat, { b: Math.min(0.03, th * 0.3), r: 0, ...o });
  }
  // round wire / hose through [x, f, u] points
  wire(pts, r, mat, { s = 8, n = 24, closed = false } = {}) {
    const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[2], -p[1])), closed, 'catmullrom', 0.5);
    this.geo(new THREE.TubeGeometry(c, this.hi ? n : Math.max(3, n >> 2), r, this.hi ? s : 4, closed), mat);
  }
  // picatinny rail. side: 0 top, 1 right, 2 bottom, 3 left
  rail(f0, f1, u, mat, { x = 0, w = 0.82, side = 0, pitch = 0.394, h = 0.2 } = {}) {
    const place = v => { const X = v[0], Y = v[1]; return side === 0 ? [x + X, u + Y, v[2]] : side === 1 ? [x + Y, u - X, v[2]] : side === 2 ? [x - X, u - Y, v[2]] : [x - Y, u + X, v[2]]; };
    this.with(place, () => {
      const H = w / 2;
      if (!this.hi) { this.cross([[-H, 0.1], [H, 0.1], [H * 0.8, h], [-H * 0.8, h]], f0, f1, mat); return; }
      this.cross([[-H * 0.72, -0.02], [H * 0.72, -0.02], [H * 0.72, h * 0.55], [-H * 0.72, h * 0.55]], f0, f1, mat, { b: 0, r: 0 });
      const n = Math.floor((f1 - f0 + 0.206) / pitch), pad = (f1 - f0 - (n * pitch - 0.206)) / 2;
      for (let i = 0; i < n; i++) { const a = f0 + pad + i * pitch; this.cross([[-H * 0.74, h * 0.2], [-H, h * 0.52], [-H, h * 0.68], [-H * 0.78, h], [H * 0.78, h], [H, h * 0.68], [H, h * 0.52], [H * 0.74, h * 0.2]], a, a + pitch - 0.206, mat, { b: 0, r: 0 }); }
    });
  }

  // ------------------------------------------------------------ build
  build({ step = 0.62, ao = true } = {}) {
    const all = [...this.parts.values()].filter(p => p.prims.length);
    for (const p of all) for (const q of p.prims) q.v = shade(q.pos, q.crease, q.noEdge, q.uv && (q.uvk = []), q.uv);
    const grid = ao ? occupancy(all) : null, group = new THREE.Group(), meshes = {};
    let tris = 0;
    for (const p of all) {
      let n = 0;
      for (const q of p.prims) { if (ao && step && !q.uv) q.v = subdivide(q, step); q.n1 = q.v.length / 27; n += q.v.length / 9; }
      const pos = new Float32Array(n * 3), nor = new Int16Array(n * 4), uv = new Float32Array(n * 2), edge = new Float32Array(n * 3), tintA = new Uint8Array(n * 4), surf = new Uint8Array(n * 4);
      let i = 0; const [pf, pu, px] = p.pivot;
      for (const q of p.prims) {
        const v = q.v, m = q.mat, c = m.c;
        for (let j = 0; j < v.length; j += 9, i++) {
          pos[i * 3] = v[j] - px; pos[i * 3 + 1] = v[j + 1] - pu; pos[i * 3 + 2] = v[j + 2] + pf;
          nor[i * 4] = v[j + 3] * 32767; nor[i * 4 + 1] = v[j + 4] * 32767; nor[i * 4 + 2] = v[j + 5] * 32767;
          edge[i * 3] = v[j + 6]; edge[i * 3 + 1] = v[j + 7]; edge[i * 3 + 2] = v[j + 8];
          tintA[i * 4] = c[0] * 255; tintA[i * 4 + 1] = c[1] * 255; tintA[i * 4 + 2] = c[2] * 255;
          surf[i * 4] = m.r * 255; surf[i * 4 + 1] = m.m * 255; surf[i * 4 + 2] = m.w * q.wear * 255; surf[i * 4 + 3] = m.kind * 32;
        }
        if (q.uv) { uv.set(q.uvk, (i - v.length / 9) * 2); continue; }
        // box mapped UVs in inches, one projection axis per triangle
        for (let j = 0, k = i - v.length / 9; j < v.length; j += 27, k += 3) {
          const ax = v[j + 9] - v[j], ay = v[j + 10] - v[j + 1], az = v[j + 11] - v[j + 2], bx = v[j + 18] - v[j], by = v[j + 19] - v[j + 1], bz = v[j + 20] - v[j + 2];
          const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
          for (let e = 0; e < 3; e++) { const o = j + e * 9; uv[(k + e) * 2] = nz > nx && nz > ny ? v[o] + 3.1 : v[o + 2]; uv[(k + e) * 2 + 1] = nx >= ny && nx >= nz ? v[o + 1] : ny >= nz ? v[o] + 5.3 : v[o + 1]; }
        }
      }
      if (grid) bakeAO(grid, all, p, tintA); else for (let k = 3; k < tintA.length; k += 4) tintA[k] = 255;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setAttribute('aTint', new THREE.BufferAttribute(tintA, 4, true)); g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4, true)); g.setAttribute('aEdge', new THREE.BufferAttribute(edge, 3));
      g.computeBoundingSphere(); g.computeBoundingBox(); meshes[p.name] = { geometry: g, pivot: p.pivot }; tris += n / 3;
      for (const q of p.prims) q.v = null;
    }
    this.stats = all.flatMap(p => p.prims.map(q => [q.n1, q.pos.length / 9, q.round ? 'round' : 'flat', p.name])).sort((a, b) => b[0] - a[0]);
    return { meshes, tris, grid, group };
  }
}

// welds positions with an open addressing hash, returns an id per vertex
function weld(pos) {
  const n = pos.length / 3; let size = 64; while (size < n * 2) size *= 2;
  const tab = new Int32Array(size).fill(-1), ids = new Int32Array(n), q = new Int32Array(n * 3);
  for (let i = 0; i < n * 3; i++) q[i] = Math.round(pos[i] * 1500);
  for (let i = 0; i < n; i++) {
    const a = q[i * 3], b = q[i * 3 + 1], c = q[i * 3 + 2]; let h = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & (size - 1);
    for (;;) { const t = tab[h]; if (t < 0) { tab[h] = i; ids[i] = i; break; } if (q[t * 3] === a && q[t * 3 + 1] === b && q[t * 3 + 2] === c) { ids[i] = t; break; } h = (h + 1) & (size - 1); }
  }
  return ids;
}

// -> interleaved [pos3, normal3, edge3] per vertex. Normals are area weighted inside the crease angle (flat faces stay flat, bevels blend).
function shade(pos, creaseDeg, noEdge, uvOut, uvIn) {
  const nt = pos.length / 9, ids = weld(pos), fn = new Float32Array(nt * 3), ar = new Float32Array(nt), out = new Float32Array(nt * 27);
  let keep = 0; const head = new Int32Array(pos.length / 3).fill(-1), next = new Int32Array(pos.length / 3).fill(-1);
  for (let t = 0; t < nt; t++) {
    const i = t * 9, ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z); ar[t] = l / 2;
    if (l > 1e-9) { fn[t * 3] = x / l; fn[t * 3 + 1] = y / l; fn[t * 3 + 2] = z / l; for (let k = 0; k < 3; k++) { const c = t * 3 + k, id = ids[c]; next[c] = head[id]; head[id] = c; } }
  }
  const cosC = Math.cos(creaseDeg * Math.PI / 180), edges = new Map(), N = pos.length / 3;
  if (!noEdge) for (let t = 0; t < nt; t++) if (ar[t] > 1e-9) for (let k = 0; k < 3; k++) { const a = ids[t * 3 + k], b = ids[t * 3 + (k + 1) % 3]; if (a !== b) edges.set(a * N + b, t); }
  for (let t = 0; t < nt; t++) {
    if (!(ar[t] > 1e-9)) continue;
    const nx = fn[t * 3], ny = fn[t * 3 + 1], nz = fn[t * 3 + 2], o = keep * 27; keep++;
    if (uvOut) for (let k = 0; k < 6; k++) uvOut.push(uvIn[t * 6 + k]);
    for (let k = 0; k < 3; k++) {
      let x = 0, y = 0, z = 0;
      for (let c = head[ids[t * 3 + k]]; c >= 0; c = next[c]) { const q = (c / 3) | 0; if (fn[q * 3] * nx + fn[q * 3 + 1] * ny + fn[q * 3 + 2] * nz >= cosC) { const w = ar[q]; x += fn[q * 3] * w; y += fn[q * 3 + 1] * w; z += fn[q * 3 + 2] * w; } }
      const l = Math.hypot(x, y, z) || 1, v = o + k * 9, p = t * 9 + k * 3;
      out[v] = pos[p]; out[v + 1] = pos[p + 1]; out[v + 2] = pos[p + 2]; out[v + 3] = x / l; out[v + 4] = y / l; out[v + 5] = z / l; out[v + 6] = out[v + 7] = out[v + 8] = 9;
    }
    if (noEdge) continue;
    for (let k = 0; k < 3; k++) {                                   // edge k runs from corner k to k + 1, opposite corner k + 2
      const a = ids[t * 3 + k], b = ids[t * 3 + (k + 1) % 3], other = edges.get(b * N + a); if (other === undefined) continue;
      const dot = fn[other * 3] * nx + fn[other * 3 + 1] * ny + fn[other * 3 + 2] * nz; if (dot > 0.995) continue;
      const pa = t * 9 + k * 3, pb = t * 9 + ((k + 1) % 3) * 3, len = Math.hypot(pos[pb] - pos[pa], pos[pb + 1] - pos[pa + 1], pos[pb + 2] - pos[pa + 2]), h = 2 * ar[t] / (len || 1);
      let conv = true;                                              // convex when the neighbour lies below this plane
      for (let c = 0; c < 3; c++) { const id = ids[other * 3 + c]; if (id !== a && id !== b) { const q = other * 9 + c * 3; conv = (pos[q] - pos[pa]) * nx + (pos[q + 1] - pos[pa + 1]) * ny + (pos[q + 2] - pos[pa + 2]) * nz < 0; } }
      const ang = Math.acos(Math.max(-1, dot)), ho = 2 * ar[other] / (len || 1);
      if (conv && (ang > 0.6 || ang / Math.max(0.02, Math.min(h, ho)) > 6)) { out[o + k * 9 + 6 + k] = 0; out[o + ((k + 1) % 3) * 9 + 6 + k] = 0; out[o + ((k + 2) % 3) * 9 + 6 + k] = h; }
    }
  }
  return keep === nt ? out : out.slice(0, keep * 27);
}

// only big primitives are worth slicing: flat sides along both axes, round ones along the barrel
function subdivide(q, step) {
  let y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; const p = q.pos;
  for (let i = 0; i < p.length; i += 3) { y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); z0 = Math.min(z0, p[i + 2]); z1 = Math.max(z1, p[i + 2]); }
  let area = 0; for (let i = 0; i < p.length; i += 9) { const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2], bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2]; area += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2; }
  let v = q.v; if (area / (p.length / 9) < (q.round ? 0.2 : 0.07)) return v;                 // already dense
  if (z1 - z0 > step * (q.round ? 3.5 : 2)) v = slice(v, 2, q.round ? step * 2 : step); if (!q.round && y1 - y0 > step * 2) v = slice(v, 1, step); return v;
}

// cuts triangles at every multiple of step along an axis. Same planes for all triangles, so no cracks appear.
function slice(v, axis, step) {
  const out = []; const S = 9; let poly = [], tmp = [];
  for (let t = 0; t < v.length; t += 27) {
    const a = v[t + axis], b = v[t + S + axis], c = v[t + 2 * S + axis], lo = Math.min(a, b, c), hi = Math.max(a, b, c);
    const k0 = Math.floor(lo / step + 1e-4) + 1, k1 = Math.ceil(hi / step - 1e-4) - 1;
    if (k1 < k0) { for (let i = 0; i < 27; i++) out.push(v[t + i]); continue; }
    let rest = [v.subarray(t, t + 9), v.subarray(t + 9, t + 18), v.subarray(t + 18, t + 27)];
    for (let k = k0; k <= k1 + 1; k++) {
      let low;
      if (k > k1) { low = rest; rest = []; } else {
        const pl = k * step; low = []; const high = [];
        for (let i = 0; i < rest.length; i++) {
          const p = rest[i], q = rest[(i + 1) % rest.length], dp = p[axis] - pl, dq = q[axis] - pl;
          if (dp <= 0) low.push(p); if (dp >= 0) high.push(p);
          if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) { const s = dp / (dp - dq), m = new Float32Array(9); for (let e = 0; e < 9; e++) m[e] = p[e] + (q[e] - p[e]) * s; m[axis] = pl; const l = Math.hypot(m[3], m[4], m[5]) || 1; m[3] /= l; m[4] /= l; m[5] /= l; low.push(m); high.push(m); }
        }
        rest = high;
      }
      for (let i = 1; i + 1 < low.length; i++) for (const p of [low[0], low[i], low[i + 1]]) for (let e = 0; e < 9; e++) out.push(p[e]);
    }
  }
  return new Float32Array(out);
}

const CELL = 0.14;
function occupancy(parts) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const p of parts) for (const q of p.prims) for (let i = 0; i < q.pos.length; i++) { const k = i % 3, v = q.pos[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  const pad = 0.5, o = lo.map(v => v - pad), d = lo.map((v, k) => Math.ceil((hi[k] - v + 2 * pad) / CELL)), occ = new Uint8Array(d[0] * d[1] * d[2]);
  const step = CELL * 0.55;
  for (const p of parts) for (const { pos } of p.prims) for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2];
    const n = Math.max(1, Math.ceil(Math.max(Math.hypot(ax, ay, az), Math.hypot(bx, by, bz), Math.hypot(ax - bx, ay - by, az - bz)) / step));
    for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
      const s = a / n, t = b / n, x = ((pos[i] + ax * s + bx * t - o[0]) / CELL) | 0, y = ((pos[i + 1] + ay * s + by * t - o[1]) / CELL) | 0, z = ((pos[i + 2] + az * s + bz * t - o[2]) / CELL) | 0;
      occ[(z * d[1] + y) * d[0] + x] = 1;
    }
  }
  return { o, d, occ, cell: CELL };
}

// 20 directions spread over the hemisphere around +Z, cosine weighted
const DIRS = Array.from({ length: 20 }, (_, i) => { const r = Math.sqrt((i + 0.5) / 20), a = i * 2.399963; return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r * 0.98)]; });
const DIST = [1, 2, 3.1, 4.4, 6, 8, 10.5, 14].map(v => v * CELL);
function bakeAO(g, parts, part, tintA) {
  const { o, d, occ } = g, cache = new Map(); let i = 0; const inv = 1 / CELL;
  for (const q of part.prims) {
    const v = q.v;
    for (let j = 0; j < v.length; j += 9, i++) {
      const key = ((Math.round(v[j] * 40) * 2003 + Math.round(v[j + 1] * 40)) * 4001 + Math.round(v[j + 2] * 40)) * 343 + Math.round(v[j + 3] * 3) * 49 + Math.round(v[j + 4] * 3) * 7 + Math.round(v[j + 5] * 3);
      let a = cache.get(key);
      if (a === undefined) {
        const nx = v[j + 3], ny = v[j + 4], nz = v[j + 5], sg = nz >= 0 ? 1 : -1, aa = -1 / (sg + nz), b = nx * ny * aa, tx = 1 + sg * nx * nx * aa, ty = sg * b, tz = -sg * nx, bx = b, by = sg + ny * ny * aa, bz = -ny;
        const X = (v[j] + nx * CELL * 1.5 - o[0]) * inv, Y = (v[j + 1] + ny * CELL * 1.5 - o[1]) * inv, Z = (v[j + 2] + nz * CELL * 1.5 - o[2]) * inv; let sum = 0;
        for (let r = 0; r < DIRS.length; r++) {
          const D = DIRS[r], dx = (tx * D[0] + bx * D[1] + nx * D[2]) * inv, dy = (ty * D[0] + by * D[1] + ny * D[2]) * inv, dz = (tz * D[0] + bz * D[1] + nz * D[2]) * inv;
          for (let s = 0; s < DIST.length; s++) {
            const t = DIST[s], x = (X + dx * t) | 0, y = (Y + dy * t) | 0, z = (Z + dz * t) | 0; if (x < 0 || y < 0 || z < 0 || x >= d[0] || y >= d[1] || z >= d[2]) break;
            if (occ[(z * d[1] + y) * d[0] + x]) { sum += 1 - 0.75 * s / DIST.length; break; }
          }
        }
        a = Math.max(0.06, 1 - sum / DIRS.length) * 255; cache.set(key, a);
      }
      tintA[i * 4 + 3] = a;
    }
  }
}
