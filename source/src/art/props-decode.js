// Turns one mesh record of the inflated assets/props/geometry.bin into plain float arrays.
// Used by src/art/props.js (browser) and tools/props-geometry.mjs (Node), so both see exactly the same vertices.
export function decodeMesh(data, m) {
  const n = m.verts, positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), uvs = new Float32Array(n * 2), indices = new Uint32Array(m.indices);
  let at = m.at;
  const unzig = v => (v >> 1) ^ -(v & 1);
  const read16 = (out, comps, c, scale, offset) => { for (let i = 0, v = 0; i < n; i++) { v = (v + unzig(data[at + i] | data[at + n + i] << 8)) & 65535; out[i * comps + c] = offset + v / 65535 * scale; } at += n * 2; };
  for (let c = 0; c < 3; c++) read16(positions, 3, c, m.ext[c], m.min[c]);
  for (let c = 0; c < 3; c++) { for (let i = 0, v = 0; i < n; i++) { v = (v + unzig(data[at + i])) << 24 >> 24; normals[i * 3 + c] = v; } at += n; }
  for (let c = 0; c < 2; c++) read16(uvs, 2, c, 1, 0);
  for (let i = 0, high = 0; i < m.indices; i++) { const back = data[at + i] | data[at + m.indices + i] << 8; indices[i] = high - back; if (!back) high++; }
  for (let i = 0; i < n * 3; i += 3) { const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1; normals[i] /= l; normals[i + 1] /= l; normals[i + 2] /= l; }
  return { positions, normals, uvs, indices };
}
