// Packs every visible face into one lightmap. Deterministic, so the game and the Node baker agree on the layout.
// Sample points sit exactly on texel centres from edge to edge, so charts need no padding.
export const ATLAS_W = 1024;
export const LM_SCALE = 3;          // stored value = sqrt(irradiance / PI / LM_SCALE)

export function packFaces(faces) {
  const charts = faces.map((f, i) => {
    const n = f.n, U = Math.abs(n[1]) > 0.9 ? norm([1 - n[0] * n[0], -n[0] * n[1], -n[0] * n[2]]) : norm([n[2], 0, -n[0]]), V = cross(n, U);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of f.v) { const u = dot(p, U), v = dot(p, V); u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const tx = f.texel || (f.own ? 9 : 7), cap = 400;
    return { i, U, V, u0, v0, du: u1 - u0, dv: v1 - v0, w: Math.min(cap, Math.max(2, Math.ceil((u1 - u0) / tx) + 1)), h: Math.min(cap, Math.max(2, Math.ceil((v1 - v0) / tx) + 1)), d: dot(f.v[0], n), x: 0, y: 0, rot: false };
  });
  const order = charts.slice().sort((a, b) => b.h - a.h || b.w - a.w || a.i - b.i);
  let x = 0, y = 0, row = 0;
  for (const c of order) { if (x + c.w > ATLAS_W) { x = 0; y += row; row = 0; } c.x = x; c.y = y; x += c.w; row = Math.max(row, c.h); }
  return { charts, width: ATLAS_W, height: Math.ceil((y + row) / 16) * 16 };
}
// Lightmap coordinate (in texels) of a world point lying on the face.
export function chartUV(c, p, out) {
  out[0] = c.x + 0.5 + (c.du > 0 ? Math.min(1, Math.max(0, (dot(p, c.U) - c.u0) / c.du)) : 0) * (c.w - 1);
  out[1] = c.y + 0.5 + (c.dv > 0 ? Math.min(1, Math.max(0, (dot(p, c.V) - c.v0) / c.dv)) : 0) * (c.h - 1);
  return out;
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };

// ---------- light probes: ambient cubes on a 64-unit grid, two heights, used to light moving things ----------
export const PROBE_CELL = 64, PROBE_N = 64, PROBE_Y = [34, 104];
export function probeColumns(map) { // floor height per column, or null inside walls
  const L = map.level, cols = [], t = { };
  const tr = new (L._tmp ? L._tmp.constructor : TraceLike)();
  for (let j = 0; j < PROBE_N; j++) for (let i = 0; i < PROBE_N; i++) {
    const x = -2048 + (i + 0.5) * PROBE_CELL, z = -2048 + (j + 0.5) * PROBE_CELL; let y = null;
    for (const top of [200, 120, 20]) { if (L.inside(x, top, z, 2)) continue; L.trace(tr, x, top, z, x, -400, z, 0, 0, 0, 1); if (tr.fraction < 1) y = tr.y; break; }
    cols.push(y);
  }
  return cols;
}
class TraceLike { }
