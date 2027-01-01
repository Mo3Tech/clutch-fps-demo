// Puts a prop's mesh into the world. Shared by the renderer and the light baker so vertex order and position match exactly.
// q: { x, y, z, w, h, d, yaw }. w/h/d all set = stretch to that box. Only h set = uniform scale to that height.
export function placeProp(q, positions, normals) {
  const n = positions.length, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) { const k = i % 3, v = positions[i]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  const sz = [0, 1, 2].map(k => Math.max(1e-3, mx[k] - mn[k]));
  let sx, sy, sz2, turn = 0;
  if (q.w && q.d) { // long side of the mesh follows the long side of the box
    if ((q.w > q.d) !== (sz[0] > sz[2]) && Math.abs(q.w - q.d) > 6) { turn = Math.PI / 2; sx = q.d / sz[0]; sz2 = q.w / sz[2]; } else { sx = q.w / sz[0]; sz2 = q.d / sz[2]; }
    sy = q.h / sz[1];
  } else sx = sy = sz2 = q.h / sz[1];
  const wall = q.mount === 'wall', ceil = q.mount === 'ceiling', cx = (mn[0] + mx[0]) / 2, cy = ceil ? mx[1] : mn[1], cz = wall ? mn[2] : (mn[2] + mx[2]) / 2;
  const a = q.yaw + turn, c = Math.cos(a), s = Math.sin(a), p = new Float32Array(n), m = new Float32Array(n);
  for (let i = 0; i < n; i += 3) {
    const x = (positions[i] - cx) * sx, y = (positions[i + 1] - cy) * sy, z = (positions[i + 2] - cz) * sz2;
    p[i] = q.x + x * c + z * s; p[i + 1] = q.y + y; p[i + 2] = q.z - x * s + z * c;
    let nx = normals[i] / sx, ny = normals[i + 1] / sy, nz = normals[i + 2] / sz2; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    m[i] = nx * c + nz * s; m[i + 1] = ny; m[i + 2] = -nx * s + nz * c;
  }
  return { p, n: m };
}
