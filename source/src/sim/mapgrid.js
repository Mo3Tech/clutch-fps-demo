// Turns a coarse 32-unit grid of carved rooms into collision brushes and clean, hole-free wall/floor/ceiling polygons.
import { Level, PLAYER, SHOT, SIGHT, NADE, SOLID } from './level.js';

export const CELL = 32, GRID = 128, ORG = -2048;
const SKY = 1e9;

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export class MapBuilder {
  constructor() {
    this.level = new Level();
    const n = GRID * GRID;
    this.open = new Uint8Array(n); this.floor = new Float32Array(n); this.ceil = new Float32Array(n).fill(SKY); this.ramp = new Uint8Array(n);
    this.fmat = new Array(n).fill(null); this.cmat = new Array(n).fill('wood_dark'); this.wallIn = new Array(n).fill(null);
    this.style = new Array(n).fill(null); this.runs = []; this.meshes = []; this.props = []; this.lights = [];
  }
  _cells(x0, z0, x1, z1, fn) {
    const a = Math.round((x0 - ORG) / CELL), b = Math.round((x1 - ORG) / CELL), c = Math.round((z0 - ORG) / CELL), d = Math.round((z1 - ORG) / CELL);
    for (let j = Math.max(0, c); j < Math.min(GRID, d); j++) for (let i = Math.max(0, a); i < Math.min(GRID, b); i++) fn(j * GRID + i, i, j);
  }
  // Building mass: what solid cells look like from outside.
  build(x0, z0, x1, z1, s) { this._cells(x0, z0, x1, z1, k => { this.style[k] = s; }); }
  // Carves walkable space. `top` = ceiling height, omit for open sky.
  room(x0, z0, x1, z1, { y = 0, top = SKY, floor = 'floor_dirt', ceil = 'wood_dark', wall = null } = {}) {
    this._cells(x0, z0, x1, z1, k => { this.open[k] = 1; this.floor[k] = y; this.ceil[k] = top; this.fmat[k] = floor; this.cmat[k] = ceil; this.wallIn[k] = wall; this.ramp[k] = 0; });
  }
  fill(x0, z0, x1, z1) { this._cells(x0, z0, x1, z1, k => { this.open[k] = 0; }); }
  // Smooth ramp along 'x' or 'z' going from height y0 (at the low coordinate) to y1. steps > 0 draws stairs on top of it.
  slope(x0, z0, x1, z1, axis, y0, y1, { top = SKY, floor = 'floor_pave', ceil, wall, steps = 0, side = 'stone_blocks' } = {}) {
    const lo = Math.min(y0, y1);
    this.room(x0, z0, x1, z1, { y: lo, top, floor, ceil, wall });
    this._cells(x0, z0, x1, z1, k => { this.ramp[k] = 1; });
    const a0 = axis === 'x' ? x0 : z0, a1 = axis === 'x' ? x1 : z1, tri = y0 < y1 ? [[a0, lo], [a1, lo], [a1, y1]] : [[a0, lo], [a1, lo], [a0, y0]];
    const pts = axis === 'x' ? [tri, 'z', z0, z1] : [tri, 'x', x0, x1];
    const mats = tri.map((p, i) => { const q = tri[(i + 1) % 3]; return p[1] !== q[1] && p[0] !== q[0] ? floor : side; });
    this.level.prism(...pts, { mat: side, mats, mask: steps ? PLAYER : SOLID, visible: !steps, base: lo });
    if (!steps) return;
    const run = (a1 - a0) / steps, rise = Math.abs(y1 - y0) / steps;
    for (let i = 0; i < steps; i++) {
      const up = y0 < y1, s0 = a0 + run * i, h = lo + rise * (up ? i + 1 : steps - i), o = { mat: side, mats: [side, side, floor, side, side, side], mask: SHOT | SIGHT | NADE, base: lo };
      if (axis === 'x') this.level.box(s0, lo - 1, z0, s0 + run, h, z1, o); else this.level.box(x0, lo - 1, s0, x1, h, s0 + run, o);
    }
  }
  // Curved underside for a doorway. axis = direction you walk through it.
  arch(x0, z0, x1, z1, axis, yTop, rise, mat, segs = 14) {
    const a0 = axis === 'z' ? x0 : z0, a1 = axis === 'z' ? x1 : z1, c = (a0 + a1) / 2, r = (a1 - a0) / 2;
    const y = u => yTop - rise * (1 - Math.sqrt(Math.max(0, 1 - ((u - c) / r) ** 2)));
    for (let i = 0; i < segs; i++) {
      // cosine spacing puts more slices near the steep ends
      const u0 = c - r * Math.cos(Math.PI * i / segs), u1 = c - r * Math.cos(Math.PI * (i + 1) / segs);
      if (yTop - Math.min(y(u0), y(u1)) < 0.6) continue;
      const pts = [[u0, y(u0)], [u1, y(u1)], [u1, yTop + 0.5], [u0, yTop + 0.5]];
      if (axis === 'z') this.level.prism(pts, 'z', z0, z1, { mat }); else this.level.prism(pts, 'x', x0, x1, { mat });
    }
  }
  deco(x0, y0, z0, x1, y1, z1, o = {}) { return this.level.box(x0, y0, z0, x1, y1, z1, { mask: 0, texel: 12, ...o }); }

  finish(defaultStyle) {
    const L = this.level, n = GRID * GRID;
    for (let k = 0; k < n; k++) if (!this.style[k]) this.style[k] = defaultStyle;
    const X = i => ORG + i * CELL;
    // greedy rectangles over cells sharing a key
    const rects = (keyOf, emit) => {
      const done = new Uint8Array(n);
      for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
        const k = j * GRID + i, key = done[k] ? null : keyOf(k); if (key === null) continue;
        let w = 1; while (i + w < GRID && !done[k + w] && keyOf(k + w) === key) w++;
        let h = 1; grow: while (j + h < GRID) { for (let q = 0; q < w; q++) { const m = (j + h) * GRID + i + q; if (done[m] || keyOf(m) !== key) break grow; } h++; }
        for (let a = 0; a < h; a++) for (let b = 0; b < w; b++) done[(j + a) * GRID + i + b] = 1;
        emit(k, X(i), X(j), X(i + w), X(j + h));
      }
    };
    const face = (v, nrm, mat, base, o = {}) => L.faces.push({ v, n: nrm, mat, base, texel: 0, tint: 0, ...o });
    rects(k => this.open[k] ? null : this.style[k].h + '', (k, x0, z0, x1, z1) => L.box(x0, -320, z0, x1, this.style[k].h, z1, { mat: this.style[k].wall, visible: false }));
    rects(k => this.open[k] ? this.floor[k] + '|' + this.fmat[k] : null, (k, x0, z0, x1, z1) => L.box(x0, -320, z0, x1, this.floor[k], z1, { mat: this.fmat[k], visible: false }));
    rects(k => this.open[k] && this.ceil[k] < SKY ? this.ceil[k] + '|' + this.style[k].h : null, (k, x0, z0, x1, z1) => L.box(x0, this.ceil[k], z0, x1, Math.max(this.style[k].h, this.ceil[k] + 24), z1, { mat: this.cmat[k], visible: false }));
    // floors, ceilings, roofs
    rects(k => this.open[k] && !this.ramp[k] ? this.floor[k] + '|' + this.fmat[k] : null, (k, x0, z0, x1, z1) => { const y = this.floor[k]; face([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], [0, 1, 0], this.fmat[k], y, { floor: true }); });
    rects(k => this.open[k] && this.ceil[k] < SKY ? this.ceil[k] + '|' + this.cmat[k] : null, (k, x0, z0, x1, z1) => { const y = this.ceil[k]; face([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, -1, 0], this.cmat[k], y - 200); });
    rects(k => !this.open[k] || this.ceil[k] < SKY ? this.style[k].h + '|' + (this.style[k].roof || 'concrete') : null, (k, x0, z0, x1, z1) => { const y = Math.max(this.style[k].h, this.open[k] ? this.ceil[k] + 24 : 0); face([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], [0, 1, 0], this.style[k].roof || 'concrete', y, { texel: 48 }); });
    // walls: for every open cell look at its four neighbours
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const alongZ = dx !== 0;
      for (let line = 0; line < GRID; line++) {
        let runs = new Map();
        for (let p = 0; p <= GRID; p++) {
          const now = new Map();
          if (p < GRID) {
            const i = alongZ ? line : p, j = alongZ ? p : line, k = j * GRID + i;
            if (this.open[k]) {
              const ni = i + dx, nj = j + dz, inGrid = ni >= 0 && nj >= 0 && ni < GRID && nj < GRID, m = nj * GRID + ni, fA = this.floor[k], cA = this.ceil[k];
              const st = inGrid ? this.style[m] : defaultStyle, spans = [];
              if (!inGrid || !this.open[m]) spans.push([-SKY, st.h, true]);
              else { if (this.floor[m] > fA) spans.push([-SKY, this.floor[m], false]); if (this.ceil[m] < SKY) spans.push([this.ceil[m], Math.max(st.h, this.ceil[m] + 24), true]); }
              for (const [b0, b1, wall] of spans) {
                const y0 = Math.max(fA, b0), y1 = Math.min(cA, b1); if (y1 - y0 < 0.5) continue;
                const roofed = cA < SKY, mat = roofed && this.wallIn[k] ? this.wallIn[k] : wall ? st.wall : (st.ledge || 'stone_blocks');
                now.set([y0, y1, mat, fA, roofed, this.ramp[k], wall && y1 === st.h, st.id].join('|'), { y0, y1, mat, base: fA, roofed, ramp: this.ramp[k], top: wall && y1 >= st.h - 0.5, st, touches: y0 <= fA + 0.5 });
              }
            }
          }
          for (const [key, r] of runs) if (!now.has(key)) this._wall(r, r.p0, p, line, dx, dz, face);
          const next = new Map();
          for (const [key, v] of now) next.set(key, runs.get(key) || { ...v, p0: p });
          runs = next;
        }
      }
    }
  }
  _wall(r, p0, p1, line, dx, dz, face) {
    const a = ORG + p0 * CELL, b = ORG + p1 * CELL, plane = ORG + (line + (dx > 0 || dz > 0 ? 1 : 0)) * CELL, y0 = r.y0 - 1.5, y1 = r.y1 + (r.roofed ? 1.5 : 0), nrm = [-dx, 0, -dz];
    const v = dx > 0 ? [[plane, y0, a], [plane, y0, b], [plane, y1, b], [plane, y1, a]] : dx < 0 ? [[plane, y0, b], [plane, y0, a], [plane, y1, a], [plane, y1, b]]
      : dz > 0 ? [[b, y0, plane], [a, y0, plane], [a, y1, plane], [b, y1, plane]] : [[a, y0, plane], [b, y0, plane], [b, y1, plane], [a, y1, plane]];
    face(v, nrm, r.mat, r.base, { wall: true });
    this.runs.push({ a, b, plane, n: nrm, y0, y1, base: r.base, roofed: r.roofed, ramp: !!r.ramp, top: r.top, touches: r.touches, style: r.st });
    // stone plinth and roof cornice give the walls depth and shadow lines
    if (r.roofed || r.y1 - r.y0 < 60) return;
    const strip = (h0, h1, out, mat) => dx !== 0 ? this.deco(Math.min(plane, plane - dx * out), h0, a - out, Math.max(plane, plane - dx * out), h1, b + out, { mat, base: r.base }) : this.deco(a - out, h0, Math.min(plane, plane - dz * out), b + out, h1, Math.max(plane, plane - dz * out), { mat, base: r.base });
    if (r.st.plinth && r.touches && !r.ramp) strip(r.y0, r.y0 + (r.st.plinthH || 26), 3, r.st.plinth);
    if (r.st.cap && r.top) { strip(y1 - 12, y1 + 3, 7, r.st.cap); strip(y1 - 20, y1 - 12, 3.5, r.st.cap); }
    if (r.st.band && r.y1 - r.base > r.st.band + 60) strip(r.base + r.st.band, r.base + r.st.band + 7, 3, r.st.cap || 'stone_blocks');
  }
}
