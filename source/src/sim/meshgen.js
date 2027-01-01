// Small generators for non-boxy scenery. Plain arrays only, so the Node light baker can use them too.
// Every mesh: { p: positions, n: normals, uv, i: indices, mat, tint, double, sway }
function rng(seed) { let a = seed * 7919 >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function computeNormals(p, idx) {
  const n = new Float32Array(p.length);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k] * 3, b = idx[k + 1] * 3, c = idx[k + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const q of [a, b, c]) { n[q] += x; n[q + 1] += y; n[q + 2] += z; }
  }
  for (let k = 0; k < n.length; k += 3) { const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1; n[k] /= l; n[k + 1] /= l; n[k + 2] /= l; }
  return n;
}
const mesh = (p, uv, i, mat, o = {}) => { p = Float32Array.from(p); return { p, n: o.n || computeNormals(p, i), uv: Float32Array.from(uv), i: Uint32Array.from(i), mat, tint: null, double: false, ...o }; };

// Four corners in order; the middle hangs down by `sag`.
export function clothSail(c, sag, tint, seg = 12) {
  const p = [], uv = [], idx = [], stripe = [];
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) {
    const u = i / seg, v = j / seg, w = k => (c[0][k] * (1 - u) + c[1][k] * u) * (1 - v) + (c[3][k] * (1 - u) + c[2][k] * u) * v;
    const hang = 4 * u * (1 - u) * 0.5 + 4 * v * (1 - v) * 0.5, edge = Math.sin(u * 19) * Math.sin(v * 17) * 1.2;
    p.push(w(0), w(1) - sag * hang * (0.55 + 0.45 * 16 * u * (1 - u) * v * (1 - v)) + edge, w(2)); uv.push(u * 5, v * 5); stripe.push(u);
  }
  const s = seg + 1;
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * s + i; idx.push(a, a + s, a + 1, a + 1, a + s, a + s + 1); }
  const m = mesh(p, uv, idx, 'cloth', { tint, double: true });
  // make the normals point up so both sides share the baked light from above and below
  let up = 0; for (let k = 1; k < m.n.length; k += 3) up += m.n[k]; if (up < 0) { for (let k = 0; k < m.n.length; k++) m.n[k] = -m.n[k]; for (let k = 0; k < m.i.length; k += 3) { const t = m.i[k]; m.i[k] = m.i[k + 1]; m.i[k + 1] = t; } }
  return m;
}

export function cable(a, b, sag, r = 0.8, seg = 18) {
  const p = [], n = [], uv = [], idx = [], dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1, sx = -dz / l, sz = dx / l;
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, x = a[0] + dx * t, z = a[2] + dz * t, y = a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t);
    for (let k = 0; k < 4; k++) { const q = k * Math.PI / 2 + 0.78, c = Math.cos(q), s = Math.sin(q); p.push(x + sx * c * r, y + s * r, z + sz * c * r); n.push(sx * c, s, sz * c); uv.push(k / 4, t * 8); }
  }
  for (let i = 0; i < seg; i++) for (let k = 0; k < 4; k++) { const a0 = i * 4 + k, a1 = i * 4 + (k + 1) % 4; idx.push(a0, a0 + 4, a1, a1, a0 + 4, a1 + 4); }
  return mesh(p, uv, idx, 'cable', { n: Float32Array.from(n), double: true });
}

export function dome(x, y, z, r, tint, seg = 24, rings = 10) {
  const p = [], n = [], uv = [], idx = [];
  for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, t = j / rings, e = t * Math.PI / 2, c = Math.cos(e), s = Math.sin(e), rib = 1;
    p.push(x + Math.cos(a) * c * r * rib, y + s * r * 1.08, z + Math.sin(a) * c * r * rib); n.push(Math.cos(a) * c, s, Math.sin(a) * c); uv.push(i / seg * 10, t * 4);
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i; idx.push(a, a + seg + 1, a + 1, a + 1, a + seg + 1, a + seg + 2); }
  return mesh(p, uv, idx, 'plaster_plain', { n: Float32Array.from(n), tint });
}

// Date palm: slightly bent ringed trunk and arching fronds made of real leaflets (no alpha textures needed).
export function palm(x, y, z, h, seed) {
  const R = rng(seed + 3), bendA = R() * 6.28, bend = h * (0.06 + R() * 0.07), T = { p: [], n: [], uv: [], i: [] }, seg = 14, sides = 9;
  const at = t => [x + Math.cos(bendA) * bend * t * t, y + h * t, z + Math.sin(bendA) * bend * t * t];
  for (let j = 0; j <= seg; j++) { const t = j / seg, c = at(t), r = (9.5 - 3.5 * t) * (j === 0 ? 1.35 : 1); for (let i = 0; i <= sides; i++) { const a = i / sides * 6.2832; T.p.push(c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r); T.n.push(Math.cos(a), 0.1, Math.sin(a)); T.uv.push(i / sides, t * 7); } }
  for (let j = 0; j < seg; j++) for (let i = 0; i < sides; i++) { const a = j * (sides + 1) + i; T.i.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2); }
  const F = { p: [], n: [], uv: [], i: [] }, top = at(1), N = 30;
  for (let f = 0; f < N; f++) {
    const az = f / N * 6.2832 * 2.4 + R() * 0.5, lift = 1.15 - (f / N) * 1.75 + R() * 0.2, len = 92 + R() * 30, ca = Math.cos(az), sa = Math.sin(az), K = 15;
    let px = top[0] + ca * 4, py = top[1], pz = top[2] + sa * 4, ang = lift;
    for (let k = 0; k < K; k++) {
      const step = len / K, dx = Math.cos(ang) * ca, dy = Math.sin(ang), dz = Math.cos(ang) * sa, qx = px + dx * step, qy = py + dy * step, qz = pz + dz * step, t = k / K;
      const L = (24 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.16)) + 3) * (0.9 + R() * 0.2);
      for (const s of [-1, 1]) for (let h2 = 0; h2 < 2; h2++) {
        const bx = px + (qx - px) * h2 / 2, by = py + (qy - py) * h2 / 2, bz = pz + (qz - pz) * h2 / 2, wx = -sa * s, wz = ca * s;
        const tx = bx + wx * L * 0.86 + dx * L * 0.5, ty = by + dy * L * 0.4 - L * 0.34, tz = bz + wz * L * 0.86 + dz * L * 0.5, b = F.p.length / 3, w = 1.5;
        F.p.push(bx - dx * w, by - dy * w, bz - dz * w, bx + dx * w, by + dy * w, bz + dz * w, tx, ty, tz);
        let nx = dy * wz * s, ny = 0.9, nz = -dy * wx * s; const l = Math.hypot(nx, ny, nz); for (let q = 0; q < 3; q++) F.n.push(nx / l, ny / l, nz / l);
        F.uv.push(0, t, 0, t, 1, t); F.i.push(b, b + 1, b + 2);
      }
      const b = F.p.length / 3, r = 1.6 * (1 - t) + 0.4; F.p.push(px - sa * r, py, pz + ca * r, px + sa * r, py, pz - ca * r, qx, qy, qz); for (let q = 0; q < 3; q++) F.n.push(0, 1, 0); F.uv.push(0.2, 0, 0.2, 0, 0.2, 0); F.i.push(b, b + 1, b + 2);
      px = qx; py = qy; pz = qz; ang -= 0.085 + t * 0.07;
    }
  }
  return [mesh(T.p, T.uv, T.i, 'bark', { n: Float32Array.from(T.n) }), mesh(F.p, F.uv, F.i, 'palm', { n: Float32Array.from(F.n), double: true, sway: y + h })];
}
