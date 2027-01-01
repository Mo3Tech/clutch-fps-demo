// Body hit volumes (capsules) in player space: feet at the origin, facing -Z. Standing pose, crouched pose, radius.
// [group, ax,ay,az, bx,by,bz, crouched ax,ay,az, bx,by,bz, radius]
const C = [
  ['head', 0, 64.5, -3, 0, 67.5, -3.5, 0, 46.8, -3.8, 0, 49.6, -4.3, 4.6],
  ['chest', -4, 57, 0, 4, 57, 0, -4, 40.5, -1, 4, 40.5, -1, 6],
  ['chest', -4.5, 50, 0, 4.5, 50, 0, -4.5, 35, 0, 4.5, 35, 0, 7],
  ['stomach', -3.5, 42, 1, 3.5, 42, 1, -3.5, 28, 2, 3.5, 28, 2, 6.5],
  ['stomach', -3.5, 36, 1, 3.5, 36, 1, -3.5, 20, 3, 3.5, 20, 3, 6.5],
  ['leg', 4, 36, 0, 5, 19, -2, 4, 20, 2, 6.5, 19, -13, 4.3], ['leg', 5, 19, -2, 5, 3, 1, 6.5, 19, -13, 5.5, 3, -3, 3.5],
  ['leg', -4, 36, 0, -5, 19, -2, -4, 20, 2, -6.5, 17, -11, 4.3], ['leg', -5, 19, -2, -5, 3, 1, -6.5, 17, -11, -5.5, 3, 3, 3.5],
  ['arm', 7.5, 56, 0, 9, 46.5, -5, 7.5, 40, -1, 9, 31, -6, 2.7], ['arm', 9, 46.5, -5, 3, 54, -13, 9, 31, -6, 3, 38, -14, 2.4],
  ['arm', -7.5, 56, 0, -7, 47.5, -10, -7.5, 40, -1, -7, 31.5, -11, 2.7], ['arm', -7, 47.5, -10, -1, 54.5, -20, -7, 31.5, -11, -1, 38.5, -21, 2.4]
];

// Nearest hit of a ray with a player's body. Returns distance or Infinity; fills out.group.
export function rayPlayer(p, ox, oy, oz, dx, dy, dz, maxDist, out) {
  // quick reject with a bounding sphere
  const cx = p.x - ox, cy = p.y + 36 - 9 * p.duck - oy, cz = p.z - oz, along = cx * dx + cy * dy + cz * dz;
  if (along < -50 || along > maxDist + 50) return Infinity;
  if (cx * cx + cy * cy + cz * cz - along * along > 2000) return Infinity;
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), k = p.duck, rx = ox - p.x, ry = oy - p.y, rz = oz - p.z;
  // ray into player space
  const lx = rx * c - rz * s, lz = rx * s + rz * c, ldx = dx * c - dz * s, ldz = dx * s + dz * c; let best = Infinity;
  for (let i = 0; i < C.length; i++) {
    const q = C[i], m = (a, b) => a + (b - a) * k;
    const t = capsule(lx, ry, lz, ldx, dy, ldz, m(q[1], q[7]), m(q[2], q[8]), m(q[3], q[9]), m(q[4], q[10]), m(q[5], q[11]), m(q[6], q[12]), q[13]);
    if (t < best && t <= maxDist) { best = t; out.group = q[0]; }
  }
  return best;
}

function capsule(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, r) {
  const bax = bx - ax, bay = by - ay, baz = bz - az, oax = ox - ax, oay = oy - ay, oaz = oz - az;
  const baba = bax * bax + bay * bay + baz * baz, bard = bax * dx + bay * dy + baz * dz, baoa = bax * oax + bay * oay + baz * oaz, rdoa = dx * oax + dy * oay + dz * oaz, oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard; let b = baba * rdoa - baoa * bard, c = baba * oaoa - baoa * baoa - r * r * baba, h = b * b - a * c;
  if (h < 0) return Infinity;
  const t = a > 1e-9 ? (-b - Math.sqrt(h)) / a : -rdoa - r, y = baoa + t * bard;
  if (a > 1e-9 && y > 0 && y < baba) return t >= 0 ? t : Infinity;
  const e = y <= 0, qx = e ? oax : ox - bx, qy = e ? oay : oy - by, qz = e ? oaz : oz - bz;
  b = dx * qx + dy * qy + dz * qz; c = qx * qx + qy * qy + qz * qz - r * r; h = b * b - c; if (h < 0) return Infinity;
  const u = -b - Math.sqrt(h); return u >= 0 ? u : Infinity;
}

export const headPos = (p, o) => { const y = 66 - 17.8 * p.duck, z = -3.2; o.x = p.x + z * Math.sin(p.yaw); o.y = p.y + y; o.z = p.z + z * Math.cos(p.yaw); return o; };
export const chestPos = (p, o) => { o.x = p.x; o.y = p.y + 53 - 15.5 * p.duck; o.z = p.z; return o; };
export const HIT_CAPSULES = C;
