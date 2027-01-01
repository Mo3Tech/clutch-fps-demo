// Walkability grid grown outward from the spawns, A* with wall clearance, and line-of-walk path smoothing.
import { Trace, PLAYER } from './level.js';

const S = 24, HULL = 15.9, N = Math.ceil(4096 / S), ORG = -2048;
const DX = [1, 1, 0, -1, -1, -1, 0, 1], DZ = [0, 1, 1, 1, 0, -1, -1, -1];

export class Nav {
  constructor(level, map) {
    this.level = level; const t = new Trace();
    const X = [], Y = [], Z = [], I = [], J = [], nb = [], link = [];
    const at = new Map(); // cell -> node ids (several heights possible)
    const floorAt = (x, z, yTop, depth) => { level.trace(t, x, yTop + 36, z, x, yTop + 36 - depth, z, HULL, 35.9, HULL, PLAYER); return t.startSolid || t.fraction >= 1 || t.ny < 0.7 ? null : t.y - 36; };
    const find = (i, j, y) => { const l = at.get(j * N + i); if (l) for (const k of l) if (Math.abs(Y[k] - y) < 20) return k; return -1; };
    const add = (i, j, y) => { const k = X.length; X.push(ORG + (i + 0.5) * S); Z.push(ORG + (j + 0.5) * S); Y.push(y); I.push(i); J.push(j); for (let d = 0; d < 8; d++) { nb.push(-1); link.push(0); } const c = j * N + i; (at.get(c) || at.set(c, []).get(c)).push(k); return k; };
    const queue = [];
    for (const s of [...map.spawns.T, ...map.spawns.CT]) { const i = Math.floor((s.x - ORG) / S), j = Math.floor((s.z - ORG) / S), y = floorAt(ORG + (i + 0.5) * S, ORG + (j + 0.5) * S, 20, 200); if (y !== null && find(i, j, y) < 0) queue.push(add(i, j, y)); }
    for (let q = 0; q < queue.length; q++) {
      const k = queue[q];
      for (let d = 0; d < 8; d++) {
        const i = I[k] + DX[d], j = J[k] + DZ[d]; if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
        const x = ORG + (i + 0.5) * S, z = ORG + (j + 0.5) * S, ny = floorAt(x, z, Y[k] + 18, 150); if (ny === null) continue;
        const dy = ny - Y[k]; if (dy > 18.5) continue;
        const top = Math.max(ny, Y[k]) + 19 + 26;
        level.trace(t, X[k], top, Z[k], x, top, z, HULL, 26, HULL, PLAYER); if (t.fraction < 1 || t.startSolid) continue;
        let m = find(i, j, ny); if (m < 0) { m = add(i, j, ny); queue.push(m); }
        nb[k * 8 + d] = m; link[k * 8 + d] = dy < -18.5 ? 1 : 0;
      }
    }
    this.count = X.length; this.x = Float32Array.from(X); this.y = Float32Array.from(Y); this.z = Float32Array.from(Z); this.nb = Int32Array.from(nb); this.link = Uint8Array.from(link); this.at = at;
    // clearance in cells (1 = right next to an obstacle)
    const cl = this.clear = new Uint8Array(this.count).fill(9), ring = [];
    for (let k = 0; k < this.count; k++) for (let d = 0; d < 8; d++) { const m = nb[k * 8 + d]; if (m < 0 || link[k * 8 + d]) { cl[k] = 1; ring.push(k); break; } }
    for (let q = 0; q < ring.length; q++) { const k = ring[q]; if (cl[k] >= 5) continue; for (let d = 0; d < 8; d += 2) { const m = nb[k * 8 + d]; if (m >= 0 && cl[m] > cl[k] + 1) { cl[m] = cl[k] + 1; ring.push(m); } } }
    this.g = new Float32Array(this.count); this.f = new Float32Array(this.count); this.from = new Int32Array(this.count); this.seen = new Int32Array(this.count); this.stamp = 0; this.heap = new Int32Array(this.count * 2 + 8);
    this.zone = new Array(this.count); for (let k = 0; k < this.count; k++) this.zone[k] = zoneOf(map, this.x[k], this.z[k]);
  }

  nearest(x, y, z, maxCells = 7) {
    const i = Math.floor((x - ORG) / S), j = Math.floor((z - ORG) / S); let best = -1, bd = Infinity;
    for (let r = 0; r <= maxCells; r++) {
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.max(Math.abs(a), Math.abs(b)) !== r) continue;
        const l = this.at.get((j + a) * N + i + b); if (!l) continue;
        for (const k of l) { const dy = Math.abs(this.y[k] - y), d = Math.hypot(this.x[k] - x, this.z[k] - z) + (dy > 30 ? dy * 4 : 0); if (d < bd) { bd = d; best = k; } }
      }
      if (best >= 0 && bd < (r + 0.5) * S) break;
    }
    return best;
  }

  // extra: optional Float32Array of per-node cost multipliers added to 1 (danger, teammates' routes)
  path(ax, ay, az, bx, by, bz, extra = null) {
    const s = this.nearest(ax, ay, az), e = this.nearest(bx, by, bz); if (s < 0 || e < 0) return null;
    const { g, f, from, seen, heap, nb, link, x, z, clear } = this, st = ++this.stamp; let n = 0;
    const push = k => { let i = n++; while (i > 0) { const p = (i - 1) >> 1; if (f[heap[p]] <= f[k]) break; heap[i] = heap[p]; i = p; } heap[i] = k; };
    const pop = () => { const top = heap[0], k = heap[--n]; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && f[heap[c + 1]] < f[heap[c]]) c++; if (f[heap[c]] >= f[k]) break; heap[i] = heap[c]; i = c; } heap[i] = k; return top; };
    g[s] = 0; f[s] = 0; from[s] = -1; seen[s] = st; push(s); let found = false, guard = this.count * 4;
    while (n > 0 && guard-- > 0) {
      const k = pop(); if (k === e) { found = true; break; }
      for (let d = 0; d < 8; d++) {
        const m = nb[k * 8 + d]; if (m < 0) continue;
        const c = clear[m], w = (d & 1 ? 1.4142 : 1) * S * (1 + (c === 1 ? 1.6 : c === 2 ? 0.45 : c === 3 ? 0.12 : 0) + (extra ? extra[m] : 0)) + (link[k * 8 + d] ? 90 : 0), ng = g[k] + w;
        if (seen[m] === st && ng >= g[m] - 0.01) continue;
        if (n >= heap.length - 2) break;
        g[m] = ng; f[m] = ng + Math.hypot(x[m] - x[e], z[m] - z[e]); from[m] = k; seen[m] = st; push(m);
      }
    }
    if (!found) return null;
    const ids = []; for (let k = e; k >= 0; k = from[k]) ids.push(k); ids.reverse();
    // string pulling
    const out = []; let i = 0;
    while (i < ids.length - 1) { let j = Math.min(ids.length - 1, i + 22); while (j > i + 1 && !this.walkable(ids[i], ids[j])) j -= j - i > 8 ? 3 : 1; i = j; out.push({ x: x[ids[i]], y: this.y[ids[i]], z: z[ids[i]], node: ids[i] }); }
    if (!out.length) out.push({ x: x[e], y: this.y[e], z: z[e], node: e });
    return out;
  }

  // Can a bot walk in a straight line between two nodes without scraping walls or falling off a ledge?
  walkable(a, b) {
    const ax = this.x[a], az = this.z[a], dx = this.x[b] - ax, dz = this.z[b] - az, n = Math.ceil(Math.hypot(dx, dz) / (S * 0.5)); let y = this.y[a];
    for (let i = 1; i < n; i++) {
      const c = Math.floor((ax + dx * i / n - ORG) / S), r = Math.floor((az + dz * i / n - ORG) / S), l = this.at.get(r * N + c); if (!l) return false;
      let ok = -1; for (const k of l) if (Math.abs(this.y[k] - y) < 18) ok = k; if (ok < 0 || this.clear[ok] < 2) return false; y = this.y[ok];
    }
    return Math.abs(this.y[b] - y) < 20;
  }

  // Random reachable node within a radius, used for wandering, spreading out and dodging.
  around(x, y, z, r, rand = Math.random) {
    for (let t = 0; t < 12; t++) { const a = rand() * 6.283, d = Math.sqrt(rand()) * r, k = this.nearest(x + Math.cos(a) * d, y, z + Math.sin(a) * d, 2); if (k >= 0 && this.clear[k] >= 2 && Math.abs(this.y[k] - y) < 70) return k; }
    return this.nearest(x, y, z);
  }
}

export function zoneOf(map, x, z) { for (const q of map.zones) if (x >= q[1] && z >= q[2] && x <= q[3] && z <= q[4]) return q[0]; return ''; }
