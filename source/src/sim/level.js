// Static world: convex brushes, a BVH over them, and swept-box / ray traces (Quake-style brush clipping).
// Pure logic, no three.js. The game, the bots, the headless simulator and the light baker all use this file.
export const PLAYER = 1, SHOT = 2, SIGHT = 4, NADE = 8, SOLID = 15;
const EPS = 0.03125;

export class Trace {
  constructor() { this.reset(); }
  reset() {
    this.fraction = 1; this.x = this.y = this.z = 0; this.nx = this.ny = this.nz = 0;
    this.startSolid = false; this.allSolid = false; this.brush = null;
  }
}

export class Level {
  constructor() {
    this.brushes = [];   // { planes, min, max, mask, mat, pen }
    this.faces = [];     // visible polygons: { v: [[x,y,z]...], n, mat, base, texel, tint }
    this._stack = new Int32Array(128);
  }

  // polys: list of polygons (arrays of [x,y,z]) bounding a convex solid. Orientation is fixed automatically.
  convex(polys, { mat = 'concrete', mask = SOLID, visible = true, mats = null, base = null, texel = 0, tint = 0, pen = 1, prop = false } = {}) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], c = [0, 0, 0];
    let count = 0;
    for (const p of polys) for (const v of p) { count++; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[k]); max[k] = Math.max(max[k], v[k]); c[k] += v[k]; } }
    for (let k = 0; k < 3; k++) c[k] /= count;
    const planes = [], faces = [];
    polys.forEach((p, i) => {
      let n = polyNormal(p);
      if (!n) return;
      if (n[0] * (p[0][0] - c[0]) + n[1] * (p[0][1] - c[1]) + n[2] * (p[0][2] - c[2]) < 0) { p = p.slice().reverse(); n = [-n[0], -n[1], -n[2]]; }
      planes.push(n[0], n[1], n[2], n[0] * p[0][0] + n[1] * p[0][1] + n[2] * p[0][2]);
      faces.push({ v: p, n, mat: (mats && mats[i]) || mat, base: base ?? min[1], texel, tint, own: true });
    });
    for (let k = 0; k < 3; k++) for (const s of [1, -1]) { // axial bevels so boxes slide correctly around sloped brushes
      const n = [0, 0, 0]; n[k] = s; const d = s > 0 ? max[k] : -min[k];
      let dup = false;
      for (let i = 0; i < planes.length; i += 4) if (planes[i + k] * s > 0.9999) dup = true;
      if (!dup) planes.push(n[0], n[1], n[2], d);
    }
    const brush = { planes: Float64Array.from(planes), min, max, mask, mat, pen, prop, id: this.brushes.length };
    if (mask) this.brushes.push(brush); // mask 0 = decoration: drawn and lit, never collides
    if (visible) for (const f of faces) { f.brush = brush; this.faces.push(f); }
    return brush;
  }

  box(x0, y0, z0, x1, y1, z1, o = {}) {
    return this.convex([
      [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
      [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
      [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]]
    ], o);
  }

  // Extrudes a convex 2D polygon. axis 'x': points are (z,y). 'z': (x,y). 'y': (x,z).
  prism(pts, axis, a0, a1, o = {}) {
    const P = axis === 'x' ? (p, a) => [a, p[1], p[0]] : axis === 'z' ? (p, a) => [p[0], p[1], a] : (p, a) => [p[0], a, p[1]];
    const polys = pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return [P(p, a0), P(q, a0), P(q, a1), P(p, a1)]; });
    polys.push(pts.map(p => P(p, a0)), pts.map(p => P(p, a1)));
    return this.convex(polys, o);
  }

  // Box rotated around its vertical axis. (cx, cz) centre, y0 bottom.
  rbox(cx, y0, cz, w, h, d, yaw, o = {}) {
    const c = Math.cos(yaw), s = Math.sin(yaw), hw = w / 2, hd = d / 2;
    return this.prism([[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [cx + x * c + z * s, cz - x * s + z * c]), 'y', y0, y0 + h, o);
  }

  cylinder(cx, y0, cz, r, h, sides, o = {}) {
    const pts = []; for (let i = 0; i < sides; i++) { const a = (i + 0.5) / sides * Math.PI * 2; pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); }
    return this.prism(pts, 'y', y0, y0 + h, o);
  }

  // ---------- BVH ----------
  build() {
    const n = this.brushes.length, idx = Array.from({ length: n }, (_, i) => i), B = this.brushes;
    const bounds = [], meta = [];
    const rec = (lo, hi) => {
      const id = meta.length / 2; meta.push(0, 0);
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity], cmn = [Infinity, Infinity, Infinity], cmx = [-Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++) { const b = B[idx[i]]; for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], b.min[k]); mx[k] = Math.max(mx[k], b.max[k]); const c = b.min[k] + b.max[k]; cmn[k] = Math.min(cmn[k], c); cmx[k] = Math.max(cmx[k], c); } }
      bounds[id] = [...mn, ...mx];
      if (hi - lo <= 3) { meta[id * 2] = lo; meta[id * 2 + 1] = -(hi - lo); return id; }
      let k = 0; for (let j = 1; j < 3; j++) if (cmx[j] - cmn[j] > cmx[k] - cmn[k]) k = j;
      const part = idx.slice(lo, hi).sort((a, b) => (B[a].min[k] + B[a].max[k]) - (B[b].min[k] + B[b].max[k]));
      for (let i = lo; i < hi; i++) idx[i] = part[i - lo];
      const mid = (lo + hi) >> 1, l = rec(lo, mid), r = rec(mid, hi);
      meta[id * 2] = l; meta[id * 2 + 1] = r; return id;
    };
    rec(0, n);
    this.nodeBounds = new Float64Array(bounds.flat()); this.nodeMeta = Int32Array.from(meta); this.order = Int32Array.from(idx);
    return this;
  }

  // Sweeps a box with half extents (ex,ey,ez) from A to B. Zero extents make it a ray.
  trace(t, ax, ay, az, bx, by, bz, ex = 0, ey = 0, ez = 0, mask = PLAYER) {
    t.fraction = 1; t.startSolid = t.allSolid = false; t.brush = null; t.nx = t.ny = t.nz = 0;
    const dx = bx - ax, dy = by - ay, dz = bz - az, NB = this.nodeBounds, NM = this.nodeMeta, st = this._stack;
    const ix = dx !== 0 ? 1 / dx : 1e30, iy = dy !== 0 ? 1 / dy : 1e30, iz = dz !== 0 ? 1 / dz : 1e30;
    const gx = ex + 0.1, gy = ey + 0.1, gz = ez + 0.1;
    let sp = 0; st[sp++] = 0;
    while (sp > 0) {
      const id = st[--sp], o = id * 6;
      let t0 = (NB[o] - gx - ax) * ix, t1 = (NB[o + 3] + gx - ax) * ix, lo = t0 < t1 ? t0 : t1, hi = t0 < t1 ? t1 : t0;
      t0 = (NB[o + 1] - gy - ay) * iy; t1 = (NB[o + 4] + gy - ay) * iy; if (t0 > t1) { const q = t0; t0 = t1; t1 = q; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
      t0 = (NB[o + 2] - gz - az) * iz; t1 = (NB[o + 5] + gz - az) * iz; if (t0 > t1) { const q = t0; t0 = t1; t1 = q; } if (t0 > lo) lo = t0; if (t1 < hi) hi = t1;
      if (lo > hi || hi < 0 || lo > t.fraction) continue;
      const a = NM[id * 2], b = NM[id * 2 + 1];
      if (b >= 0) { st[sp++] = a; st[sp++] = b; continue; }
      for (let i = a; i < a - b; i++) {
        const br = this.brushes[this.order[i]];
        if (br.mask & mask) this._clip(t, br, ax, ay, az, bx, by, bz, ex, ey, ez);
        if (t.allSolid) { t.fraction = 0; t.x = ax; t.y = ay; t.z = az; return t; }
      }
    }
    t.x = ax + dx * t.fraction; t.y = ay + dy * t.fraction; t.z = az + dz * t.fraction;
    return t;
  }

  _clip(t, br, ax, ay, az, bx, by, bz, ex, ey, ez) {
    const P = br.planes; let enter = -1, leave = 1, hit = -1, getout = false, startout = false;
    for (let i = 0; i < P.length; i += 4) {
      const nx = P[i], ny = P[i + 1], nz = P[i + 2];
      const d = P[i + 3] + (nx < 0 ? -nx : nx) * ex + (ny < 0 ? -ny : ny) * ey + (nz < 0 ? -nz : nz) * ez;
      const d1 = ax * nx + ay * ny + az * nz - d, d2 = bx * nx + by * ny + bz * nz - d;
      if (d2 > 0) getout = true;
      if (d1 > 0) startout = true;
      if (d1 > 0 && (d2 >= EPS || d2 >= d1)) return;
      if (d1 <= 0 && d2 <= 0) continue;
      if (d1 > d2) { const f = (d1 - EPS) / (d1 - d2); if (f > enter) { enter = f; hit = i; } }
      else { const f = (d1 + EPS) / (d1 - d2); if (f < leave) leave = f; }
    }
    if (!startout) { t.startSolid = true; if (!getout) { t.allSolid = true; t.brush = br; } return; }
    if (enter < leave && hit >= 0 && enter < t.fraction) {
      t.fraction = enter < 0 ? 0 : enter; t.nx = P[hit]; t.ny = P[hit + 1]; t.nz = P[hit + 2]; t.brush = br;
    }
  }

  // True when nothing in `mask` blocks the straight line.
  clear(ax, ay, az, bx, by, bz, mask = SIGHT) { const t = this._tmp || (this._tmp = new Trace()); this.trace(t, ax, ay, az, bx, by, bz, 0, 0, 0, mask); return t.fraction >= 1 && !t.startSolid; }

  // Distance a ray travels inside a brush before it leaves (used for bullet penetration).
  exitDistance(br, x, y, z, dx, dy, dz) {
    const P = br.planes; let best = Infinity;
    for (let i = 0; i < P.length; i += 4) {
      const v = P[i] * dx + P[i + 1] * dy + P[i + 2] * dz;
      if (v > 1e-6) best = Math.min(best, (P[i + 3] - (P[i] * x + P[i + 1] * y + P[i + 2] * z)) / v);
    }
    return Math.max(0, best);
  }

  inside(x, y, z, mask = SOLID, grow = 0, skipProps = false) {
    const NB = this.nodeBounds, NM = this.nodeMeta, st = this._stack; let sp = 0; st[sp++] = 0;
    while (sp > 0) {
      const id = st[--sp], o = id * 6;
      if (x < NB[o] - grow || y < NB[o + 1] - grow || z < NB[o + 2] - grow || x > NB[o + 3] + grow || y > NB[o + 4] + grow || z > NB[o + 5] + grow) continue;
      const a = NM[id * 2], b = NM[id * 2 + 1];
      if (b >= 0) { st[sp++] = a; st[sp++] = b; continue; }
      for (let i = a; i < a - b; i++) {
        const br = this.brushes[this.order[i]]; if (!(br.mask & mask) || (skipProps && br.prop)) continue;
        const P = br.planes; let out = false;
        for (let k = 0; k < P.length && !out; k += 4) out = P[k] * x + P[k + 1] * y + P[k + 2] * z > P[k + 3] + grow;
        if (!out) return br;
      }
    }
    return null;
  }

  // Drops faces that are completely buried in other solids (crate bottoms, flush trims).
  cullHiddenFaces() {
    const keep = [];
    for (const f of this.faces) {
      if (!f.own) { keep.push(f); continue; }
      const c = [0, 0, 0]; for (const v of f.v) for (let k = 0; k < 3; k++) c[k] += v[k] / f.v.length;
      let open = false;
      for (const v of [c, ...f.v]) {
        const p = [0, 1, 2].map(k => v[k] + (c[k] - v[k]) * 0.06 + f.n[k] * 0.4);
        if (!this.inside(p[0], p[1], p[2], SHOT, 0, true)) { open = true; break; }
      }
      if (open) keep.push(f);
    }
    const dropped = this.faces.length - keep.length; this.faces = keep; return dropped;
  }
}

export function polyNormal(p) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]); }
  const l = Math.hypot(x, y, z); return l > 1e-9 ? [x / l, y / l, z / l] : null;
}
