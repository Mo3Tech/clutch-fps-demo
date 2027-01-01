// Gloved hand: signed distance field -> surface nets -> skin weights. Canonical right hand, inches:
// origin = wrist, fingers along -Z, thumb side +Y, palm faces -X. The left hand is the mirror image.
import * as THREE from 'three';

// j = knuckle position, fan = spread in the palm plane, L = bone lengths, r = radii at the joints
export const FINGERS = [
  { j: [0.08, 1.3, -3.66], fan: 0.06, roll: -0.05, L: [1.68, 0.98, 0.62], r: [0.41, 0.37, 0.335, 0.295] },
  { j: [0.2, 0.44, -3.8], fan: 0.01, roll: 0, L: [1.82, 1.12, 0.66], r: [0.42, 0.38, 0.34, 0.3] },
  { j: [0.14, -0.43, -3.55], fan: -0.045, roll: 0.06, L: [1.7, 1.05, 0.64], r: [0.4, 0.36, 0.325, 0.285] },
  { j: [-0.02, -1.2, -3.14], fan: -0.12, roll: 0.12, L: [1.32, 0.78, 0.56], r: [0.36, 0.325, 0.29, 0.255] }
];
export const THUMB = { j: [-0.38, 0.98, -0.9], dir: [-0.5, 0.52, -0.72], flexTo: [-0.42, -0.72, -0.1], L: [1.72, 1.22, 0.72], r: [0.54, 0.43, 0.4, 0.34] };
export const REST = [0.3, 0.42, 0.26, 0, 0.3, 0.42, 0.26, 0, 0.3, 0.42, 0.26, 0, 0.3, 0.42, 0.26, 0, 0, 0.18, 0.2, 0];   // [mcp, pip, dip, spread] x 4, thumb [cmc, mcp, ip, abduct]
export const WRIST = [0, 0, 0.35];

// base frame (columns x, y, z) of a finger: local -Z runs along the straight finger, positive rotation about local Y flexes it
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
export const BASE = FINGERS.map(f => new THREE.Quaternion().setFromEuler(new THREE.Euler(f.fan, 0, f.roll)));
{
  const z = norm(THUMB.dir).map(v => -v), d = THUMB.flexTo, k = d[0] * z[0] + d[1] * z[1] + d[2] * z[2], x = norm(d.map((v, i) => -(v - z[i] * k))), y = cross(z, x);
  BASE.push(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z))));
}
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), va = new THREE.Vector3();
// local rotation of bone b (0..2) of finger i for a pose array
export function boneQuat(out, pose, i, b) {
  const o = i * 4, f = pose[o + b] / 2; qb.set(0, Math.sin(f), 0, Math.cos(f));
  if (b) return out.copy(qb);
  const s = pose[o + 3] / 2; return out.copy(BASE[i]).multiply(qa.set(Math.sin(s), 0, 0, Math.cos(s))).multiply(qb);
}
// joint positions in hand space: out[i] = [knuckle, joint 1, joint 2, tip] as flat xyz
export function forward(pose, out, only = -1) {
  const q = fq, t = ft;
  for (let i = 0; i < 5; i++) {
    if (only >= 0 && i !== only) continue;
    const f = i < 4 ? FINGERS[i] : THUMB, o = out[i]; let x = f.j[0], y = f.j[1], z = f.j[2]; o[0] = x; o[1] = y; o[2] = z;
    for (let b = 0; b < 3; b++) { boneQuat(t, pose, i, b); if (b) q.multiply(t); else q.copy(t); va.set(0, 0, -f.L[b]).applyQuaternion(q); x += va.x; y += va.y; z += va.z; o[b * 3 + 3] = x; o[b * 3 + 4] = y; o[b * 3 + 5] = z; }
    o[12] = q.x; o[13] = q.y; o[14] = q.z; o[15] = q.w;
  }
  return out;
}
const fq = new THREE.Quaternion(), ft = new THREE.Quaternion();
export const newChain = () => Array.from({ length: 5 }, () => new Float32Array(16));

const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export const KINDS = { leather: 0, cloth: 1, skin: 2, rubber: 3 };
const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];
const STYLE = {
  CT: { full: true, end: 1.3, glove: hex(0x3a3d42), palm: hex(0x2a2b2e), plate: hex(0x1f2022), strap: hex(0x26272a), seam: hex(0x191a1c), skin: hex(0xb98a6a), sleeve: hex(0x2c3a54), sleeve2: hex(0x243047) },
  T: { full: false, end: 0.75, glove: hex(0x6b4427), palm: hex(0x54331c), plate: hex(0x45291a), strap: hex(0x3a2417), seam: hex(0x2c1a0f), skin: hex(0xa67c61), sleeve: hex(0x6d674d), sleeve2: hex(0x625c45) }
};

export function buildHandGeometry(team, left) {
  const S = STYLE[team], chain = forward(REST, newChain());
  // cone segments: [ax, ay, az, bx, by, bz, ra, rb]
  const P = (c, k) => [c[k * 3], c[k * 3 + 1], c[k * 3 + 2]];
  const cone = (a, b, ra, rb) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; return { a, d, n: l2 > 1e-9 ? 1 / l2 : 0, ra, dr: rb - ra }; };
  const dist = (c, x, y, z) => { const a = c.a, d = c.d, px = x - a[0], py = y - a[1], pz = z - a[2], t = Math.min(1, Math.max(0, (px * d[0] + py * d[1] + pz * d[2]) * c.n)), qx = px - d[0] * t, qy = py - d[1] * t, qz = pz - d[2] * t; return Math.sqrt(qx * qx + qy * qy + qz * qz) - c.ra - c.dr * t; };
  const g = 0.045, fing = FINGERS.map((f, i) => {
    const c = chain[i], e = S.full ? g * 0.6 : 0, segs = [0, 1, 2].map(b => cone(P(c, b), P(c, b + 1), f.r[b] + e, f.r[b + 1] + e)), J = [1, 2].map(b => cone(P(c, b), P(c, b), f.r[b] + e + 0.004, f.r[b] + e + 0.004));
    const a = P(c, 0), b = P(c, 1), L = f.L[0], cut = 0.86, dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L], rc = f.r[0] + (f.r[1] - f.r[0]) * cut;
    return { segs, J, gl: S.full ? null : cone(a, b, f.r[0] + g, f.r[1] + g), cut: [a[0] + dir[0] * L * cut, a[1] + dir[1] * L * cut, a[2] + dir[2] * L * cut], dir, rc };
  });
  const tc = chain[4], e = S.full ? g * 0.6 : 0, th = { segs: [0, 1, 2].map(b => cone(P(tc, b), P(tc, b + 1), THUMB.r[b] + (b ? e : 0), THUMB.r[b + 1] + e)) };
  { const a = P(tc, 1), b = P(tc, 2), L = THUMB.L[1]; th.dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L]; th.gl = S.full ? null : cone(a, b, THUMB.r[1] + g, THUMB.r[2] + g); th.cut = [a[0] + th.dir[0] * L * 0.55, a[1] + th.dir[1] * L * 0.55, a[2] + th.dir[2] * L * 0.55]; }
  const palm = [
    [[0.04, 0.58, -0.55], [0.08, 1.26, -3.55], 0.5, 0.45], [[0.1, 0.22, -0.5], [0.19, 0.44, -3.7], 0.53, 0.47], [[0.08, -0.18, -0.5], [0.13, -0.42, -3.45], 0.52, 0.45], [[-0.02, -0.52, -0.5], [-0.03, -1.17, -3.05], 0.49, 0.41],
    [[-0.28, 0.66, -0.7], [-0.5, 1.0, -2.0], 0.52, 0.5], [[-0.2, -0.66, -0.7], [-0.32, -1.02, -2.5], 0.5, 0.42], [[-0.2, 0.95, -3.15], [-0.22, -0.9, -2.8], 0.33, 0.3]
  ].map(q => cone(...q));
  const wrist = [[[0, 0.4, -0.4], [0, 0.44, 2.4], 0.74, 0.8], [[0, -0.4, -0.4], [0, -0.44, 2.4], 0.74, 0.8]].map(q => cone(...q));
  const pods = S.full ? [0, 1, 2, 3].map(i => { const j = FINGERS[i].j, r = FINGERS[i].r[0]; return cone([j[0] + 0.24, j[1], j[2] + 0.34], [j[0] + 0.22, j[1] + 0.0, j[2] - 0.24], r * 0.74, r * 0.72); }) : [];
  const pads = S.full ? FINGERS.flatMap((f, i) => [0, 1].map(b => { const a = P(chain[i], b), c = P(chain[i], b + 1), q = new THREE.Quaternion(); { const t = new THREE.Quaternion(); boneQuat(q, REST, i, 0); for (let k = 1; k <= b; k++) q.multiply(boneQuat(t, REST, i, k)); } const n = new THREE.Vector3(1, 0, 0).applyQuaternion(q), off = 0.13, m = (t) => [a[0] + (c[0] - a[0]) * t + n.x * off, a[1] + (c[1] - a[1]) * t + n.y * off, a[2] + (c[2] - a[2]) * t + n.z * off]; return cone(m(0.36), m(0.74), f.r[b] * 0.82, f.r[b + 1] * 0.82); })) : [];

  const fingerD = (i, x, y, z) => { const f = fing[i]; let d = smin(smin(dist(f.segs[0], x, y, z), dist(f.segs[1], x, y, z), 0.08), dist(f.segs[2], x, y, z), 0.08); d = smin(d, Math.min(dist(f.J[0], x, y, z), dist(f.J[1], x, y, z)), 0.1); if (f.gl) { const c = f.cut, k = (x - c[0]) * f.dir[0] + (y - c[1]) * f.dir[1] + (z - c[2]) * f.dir[2]; d = Math.min(d, Math.max(dist(f.gl, x, y, z), k)); } return d; };
  const sdf = (x, y, z) => {
    let w = smin(dist(wrist[0], x, y, z), dist(wrist[1], x, y, z), 0.5), p = dist(palm[0], x, y, z);
    for (let i = 1; i < 7; i++) p = smin(p, dist(palm[i], x, y, z), 0.32);
    let t = smin(smin(dist(th.segs[0], x, y, z), dist(th.segs[1], x, y, z), 0.14), dist(th.segs[2], x, y, z), 0.1);
    if (th.gl) { const c = th.cut, k = (x - c[0]) * th.dir[0] + (y - c[1]) * th.dir[1] + (z - c[2]) * th.dir[2]; t = Math.min(t, Math.max(dist(th.gl, x, y, z), k)); }
    p = smin(p, t, 0.42); p = smin(p, w, 0.5);
    const strapC = S.end - 0.62; if (S.full) { const b = Math.abs(z - strapC) - 0.36; p = smin(p, Math.max(w - 0.075, b), 0.03); } else { const b = Math.abs(z - strapC) - 0.26; p = smin(p, Math.max(w - 0.06, b), 0.03); }
    p = Math.min(p, Math.max(w - 0.05, Math.abs(z - S.end + 0.07) - 0.07));
    let d = 9; for (let i = 0; i < 4; i++) d = Math.min(d, smin(p, fingerD(i, x, y, z), 0.2));
    for (const c of pods) d = smin(d, dist(c, x, y, z), 0.05); for (const c of pads) d = smin(d, dist(c, x, y, z), 0.04);
    return Math.max(d, z - S.end);
  };

  // ---- surface nets over the blocks that can contain the surface
  const H = 0.122, lo = [-3.6, -2.1, -8.1], n = [Math.ceil(5.0 / H), Math.ceil(5.2 / H), Math.ceil((S.end + 0.3 - lo[2]) / H)], nx = n[0], ny = n[1], nz = n[2], F = new Float32Array(nx * ny * nz).fill(1), B = 6;
  for (let bz = 0; bz < nz; bz += B) for (let by = 0; by < ny; by += B) for (let bx = 0; bx < nx; bx += B) {
    const c = sdf(lo[0] + (bx + B / 2) * H, lo[1] + (by + B / 2) * H, lo[2] + (bz + B / 2) * H); if (Math.abs(c) > B * H * 0.87 + 0.3) { if (c < 0) for (let z = bz; z < Math.min(nz, bz + B); z++) for (let y = by; y < Math.min(ny, by + B); y++) for (let x = bx; x < Math.min(nx, bx + B); x++) F[(z * ny + y) * nx + x] = -1; continue; }
    for (let z = bz; z < Math.min(nz, bz + B); z++) for (let y = by; y < Math.min(ny, by + B); y++) for (let x = bx; x < Math.min(nx, bx + B); x++) F[(z * ny + y) * nx + x] = sdf(lo[0] + x * H, lo[1] + y * H, lo[2] + z * H);
  }
  const pos = [], idx = [], map = new Int32Array(nx * ny * nz).fill(-1), E = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]], v = new Float32Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const o = (z * ny + y) * nx + x; let m = 0; for (let c = 0; c < 8; c++) { v[c] = F[o + (c & 1) + (c >> 1 & 1) * nx + (c >> 2) * nx * ny]; if (v[c] < 0) m |= 1 << c; }
    if (m === 0 || m === 255) continue; let sx = 0, sy = 0, sz = 0, k = 0;
    for (const [a, b] of E) if ((m >> a & 1) !== (m >> b & 1)) { const t = v[a] / (v[a] - v[b]); sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += (a >> 1 & 1) + ((b >> 1 & 1) - (a >> 1 & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t; k++; }
    map[o] = pos.length / 3; pos.push(lo[0] + (x + sx / k) * H, lo[1] + (y + sy / k) * H, lo[2] + (z + sz / k) * H);
  }
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; flip ? idx.push(a, c, b, a, d, c) : idx.push(a, b, c, a, c, d); };
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const o = (z * ny + y) * nx + x, a = F[o] < 0;
    if (a !== F[o + 1] < 0) quad(map[o - nx - nx * ny], map[o - nx * ny], map[o], map[o - nx], !a);
    if (a !== F[o + nx] < 0) quad(map[o - 1 - nx * ny], map[o - nx * ny], map[o], map[o - 1], a);
    if (a !== F[o + nx * ny] < 0) quad(map[o - 1 - nx], map[o - nx], map[o], map[o - 1], !a);
  }
  // ---- pull vertices onto straight seams so colour borders stay crisp
  const planes = [-1, 1].map(s => [0, 0, S.end - 0.62 + s * (S.full ? 0.36 : 0.26), 0, 0, 1, 9]).concat([[0, 0, S.end - 0.14, 0, 0, 1, 9]]);
  if (!S.full) { for (const f of fing) planes.push([...f.cut, ...f.dir, 0.62]); planes.push([...th.cut, ...th.dir, 0.66]); }
  for (let i = 0; i < pos.length; i += 3) for (const q of planes) { const dx = pos[i] - q[0], dy = pos[i + 1] - q[1], dz = pos[i + 2] - q[2], k = dx * q[3] + dy * q[4] + dz * q[5]; if (Math.abs(k) < H * 0.5 && dx * dx + dy * dy + dz * dz - k * k < q[6] * q[6]) { pos[i] -= q[3] * k; pos[i + 1] -= q[4] * k; pos[i + 2] -= q[5] * k; break; } }
  // ---- attributes: normal from the field, occlusion, colour regions, weights
  const nv = pos.length / 3, out = { pos: [], nor: [], tint: [], surf: [], si: [], sw: [], idx };
  const bis = (i) => { const c = chain[i], j = [P(c, 0), P(c, 1), P(c, 2), P(c, 3)], dir = k => norm([j[k + 1][0] - j[k][0], j[k + 1][1] - j[k][1], j[k + 1][2] - j[k][2]]), D = [dir(0), dir(1), dir(2)]; const pre = i < 4 ? [0, 0, -1] : norm([-0.3, 0.5, -0.8]); return [[j[0], norm([D[0][0] + pre[0], D[0][1] + pre[1], D[0][2] + pre[2]])], [j[1], norm([D[0][0] + D[1][0], D[0][1] + D[1][1], D[0][2] + D[1][2]])], [j[2], norm([D[1][0] + D[2][0], D[1][1] + D[2][1], D[1][2] + D[2][2]])]]; };
  const PL = [0, 1, 2, 3, 4].map(bis), BW = [0.42, 0.26, 0.2];
  const weigh = (x, y, z) => {
    const w = new Float32Array(17); let tot = 0; const m = [0, 0, 0, 0, 0];
    for (let i = 0; i < 5; i++) { const d = i < 4 ? Math.max(0, fingerD(i, x, y, z)) : Math.max(0, Math.min(dist(th.segs[0], x, y, z), dist(th.segs[1], x, y, z), dist(th.segs[2], x, y, z))); m[i] = Math.exp(-d / 0.1); tot += m[i]; }
    const arm = sstep(-0.5, 1.0, z);
    for (let i = 0; i < 5; i++) {
      const k = m[i] / tot, s = PL[i].map(([j, q], b) => { const t = (x - j[0]) * q[0] + (y - j[1]) * q[1] + (z - j[2]) * q[2]; const bw = i === 4 && b === 0 ? 0.6 : BW[b]; return sstep(-bw, bw, t); }); const near = i < 4 ? 1 : 1 - sstep(0.25, 0.8, Math.max(0, dist(th.segs[0], x, y, z), 0) * (s[1] > 0.5 ? 0 : 1));
      const a = s[0] * near, b = a * s[1], c = b * s[2]; w[0] += k * (1 - a); w[1 + i * 3] += k * (a - b); w[2 + i * 3] += k * (b - c); w[3 + i * 3] += k * c;
    }
    for (let b = 0; b < 16; b++) w[b] *= 1 - arm; w[16] += arm; return w;
  };
  const put = (x, y, z, nx_, ny_, nz_, col, ao, rough, kind, w) => {
    const order = [...w.keys()].sort((a, b) => w[b] - w[a]).slice(0, 4), s = order.reduce((q, k) => q + w[k], 0);
    out.pos.push(x, y, z); out.nor.push(nx_, ny_, nz_); out.tint.push(col[0], col[1], col[2], ao); out.surf.push(rough, 0, 0, kind / 8); out.si.push(...order); out.sw.push(...order.map(k => w[k] / s));
  };
  const mix = (a, b, t) => a.map((q, i) => q + (b[i] - q) * t);
  for (let i = 0; i < nv; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], h = 0.035; let gx = sdf(x + h, y, z) - sdf(x - h, y, z), gy = sdf(x, y + h, z) - sdf(x, y - h, z), gz = sdf(x, y, z + h) - sdf(x, y, z - h); const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
    let ao = 1; for (const [q, k] of [[0.1, 0.9], [0.22, 0.7], [0.45, 0.45], [0.8, 0.22]]) ao -= Math.max(0, q - sdf(x + gx * q, y + gy * q, z + gz * q)) * k; ao = Math.max(0.15, ao);
    // region
    let fi = 0, fd = 9; for (let k = 0; k < 4; k++) { const d = fingerD(k, x, y, z); if (d < fd) { fd = d; fi = k; } } const td = Math.min(dist(th.segs[1], x, y, z), dist(th.segs[2], x, y, z));
    let col = S.glove, rough = 0.62, kind = KINDS.leather; const palmSide = sstep(0.25, -0.25, gx + (z < -3.6 ? 0.25 : 0));
    col = mix(col, S.palm, palmSide * 0.85);
    const pd = Math.min(...pods.map(c => dist(c, x, y, z)), 9), ad = Math.min(...pads.map(c => dist(c, x, y, z)), 9);
    if (pd < 0.02) { col = S.plate; rough = 0.56; kind = KINDS.rubber; } else if (ad < 0.015) { col = S.plate; rough = 0.6; kind = KINDS.rubber; } else if (pd < 0.09 || ad < 0.05) col = S.seam;
    const sc = S.end - 0.62, sh = S.full ? 0.36 : 0.26; if (Math.abs(z - sc) < sh) { col = S.strap; rough = 0.8; kind = KINDS.cloth; } else if (Math.abs(z - sc) < sh + 0.07) col = S.seam; if (z > S.end - 0.16) { col = S.strap; rough = 0.8; kind = KINDS.cloth; }
    if (!S.full) {                                                       // half-finger glove: bare fingertips
      const f = fing[fi], c = f.cut, k = (x - c[0]) * f.dir[0] + (y - c[1]) * f.dir[1] + (z - c[2]) * f.dir[2], tk = (x - th.cut[0]) * th.dir[0] + (y - th.cut[1]) * th.dir[1] + (z - th.cut[2]) * th.dir[2], thumb = td < fd && td < 0.3;
      const q = thumb ? tk : k, near = thumb ? td < 0.12 : fd < 0.12;
      if (near && q > -0.02) { col = S.skin; rough = 0.5; kind = KINDS.skin; const c3 = chain[thumb ? 4 : fi], tip = P(c3, 3), dt = Math.hypot(x - tip[0], y - tip[1], z - tip[2]); col = mix(col, [0.66, 0.41, 0.34], 0.3 * sstep(0.7, 0.2, dt)); for (const jn of [1, 2]) { const J = P(c3, jn); col = mix(col, [0.62, 0.36, 0.27], 0.28 * sstep(0.42, 0.1, Math.hypot(x - J[0], y - J[1], z - J[2]))); } } else if (near && q > -0.1) col = S.seam;
    }
    put(x, y, z, gx, gy, gz, col, ao, rough, kind, weigh(x, y, z));
  }

  // ---- arm tubes (sleeve, and bare forearm for T)
  const tube = (z0, z1, rings, segs, shape, colour, rough, kind, rim) => {
    const base = out.pos.length / 3, Q = (u, a) => { const z = z0 + (z1 - z0) * u, [rx, ry, d] = shape(z, a); return [Math.cos(a) * (rx + d), Math.sin(a) * (ry + d), z]; }, rows = rim ? rings + 1 : rings;
    for (let i = 0; i <= rows; i++) for (let k = 0; k <= segs; k++) {
      const inner = rim && i === 0, u = rim ? Math.max(0, i - 1) / rings : i / rings, a = k / segs * Math.PI * 2, p = Q(u, a), e1 = 0.02, pa = Q(u, a + e1), pu = Q(u + 0.004, a), pb = Q(u, a - e1), pd = Q(Math.max(0, u - 0.004), a);
      let nn = norm(cross([pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]], [pu[0] - pd[0], pu[1] - pd[1], pu[2] - pd[2]])); if (nn[0] * p[0] + nn[1] * p[1] < 0) nn = nn.map(q => -q);
      const w = new Float32Array(17), arm = sstep(-0.5, 1.0, p[2]); w[16] = arm; w[0] = 1 - arm; const c = colour(p[2], a, shape(p[2], a)[2]);
      if (inner) put(p[0] * 0.84, p[1] * 0.84, p[2] + 0.5, 0, 0, -1, c.slice(0, 3).map(q => q * 0.5), 0.12, rough, kind, w); else put(p[0], p[1], p[2], nn[0], nn[1], nn[2], c, c[3] ?? 1, rough, kind, w);
    }
    for (let i = 0; i < rows; i++) for (let k = 0; k < segs; k++) { const a = base + i * (segs + 1) + k, b = a + 1, c = a + segs + 1, d = c + 1; idx.push(a, b, d, a, d, c); }
  };
  // cloth wrinkles: ridged value noise, periodic around the arm, sheared so folds run diagonally
  const rnd = (i, j) => { const h = Math.sin(i * 127.1 + j * 311.7 + 17) * 43758.5453; return h - Math.floor(h); };
  const noise = (a, z, na, fz, sh) => { const u = ((a / 6.28318 + 2) * na) % na, v = z * fz + 40 + sh * Math.sin(a + z * 0.35), i = Math.floor(u), j = Math.floor(v), s = sstep(0, 1, u - i), t = sstep(0, 1, v - j), i1 = (i + 1) % na; return (rnd(i, j) * (1 - s) + rnd(i1, j) * s) * (1 - t) + (rnd(i, j + 1) * (1 - s) + rnd(i1, j + 1) * s) * t; };
  const ridge = n => 1 - Math.abs(n * 2 - 1);
  const fold = (z, a, amp) => amp * (ridge(noise(a, z, 3, 0.55, 1.1)) ** 2 * 1.05 + ridge(noise(a + 1.3, z, 4, 1.15, 0.9)) ** 3 * 0.5 + noise(a, z, 7, 2.1, 0.4) * 0.16 - 0.45);
  const shade = (c, d, amp) => { const t = Math.max(0, Math.min(1, (d / amp + 0.35) * 0.9)); return [...c, 0.5 + 0.5 * t]; };
  if (S.full) {
    const amp = 0.17, z0 = 0.92; tube(z0, 13.5, 46, 30, (z, a) => { const c = sstep(2.35, 2.6, z), rx = 0.95 + 0.05 * (1 - c) + c * 0.1 + Math.max(0, z - 2.4) * 0.085, ry = 1.34 + c * 0.08 + Math.max(0, z - 2.4) * 0.062, hem = z < z0 + 0.1 ? -0.03 * (1 - (z - z0) / 0.1) : 0, st = Math.abs(z - 2.2) < 0.06 || Math.abs(z - 1.1) < 0.05 ? -0.018 : 0; return [rx, ry, hem + st + fold(z, a, amp) * sstep(2.4, 3.6, z)]; },
      (z, a, d) => z < 2.45 ? [...S.sleeve2, Math.abs(z - 2.2) < 0.06 || Math.abs(z - 1.1) < 0.05 ? 0.6 : 1] : shade(S.sleeve, d, amp), 0.88, KINDS.cloth, true);
  } else {
    const arm = (z) => { const q = sstep(0.55, 1.5, z); return [0.66 + 0.18 * q + Math.max(0, z - 1) * 0.085 - Math.max(0, z - 4.5) * 0.05, 1.04 + 0.2 * q + Math.max(0, z - 1) * 0.05]; }; tube(0.2, 6.4, 14, 24, (z, a) => [...arm(z), 0.03 * Math.sin(a * 2 + z * 0.4)], (z, a) => mix(S.skin, [0.5, 0.3, 0.2], 0.16 * sstep(0.2, 1, Math.cos(a)) * (0.5 + 0.5 * Math.sin(z * 3.1 + a * 5))), 0.52, KINDS.skin, false);
    const amp = 0.2; tube(4.1, 13.5, 38, 30, (z, a) => { const q = z - 4.1, r1 = q < 0.52 ? Math.sqrt(Math.max(0, 1 - ((q - 0.26) / 0.26) ** 2)) * 0.2 : q < 1.06 ? Math.sqrt(Math.max(0, 1 - ((q - 0.79) / 0.27) ** 2)) * 0.15 : 0; return [1.28 + q * 0.07, 1.5 + q * 0.055, r1 + fold(z, a, amp) * (q < 1.06 ? 0.25 : 1)]; },
      (z, a, d) => { const q = z - 4.1; return q < 1.06 ? [...S.sleeve2, Math.abs(q - 0.52) < 0.09 ? 0.45 : Math.abs(q - 1.06) < 0.1 ? 0.5 : 1] : shade(S.sleeve, d, amp); }, 0.9, KINDS.cloth, true);
  }

  // ---- buffers, mirrored for the left hand
  const c = out.pos.length / 3, geo = new THREE.BufferGeometry(), f32 = a => new Float32Array(a), u8 = a => Uint8Array.from(a, q => Math.max(0, Math.min(255, Math.round(q * 255))));
  const p = f32(out.pos), q = f32(out.nor); let id = out.idx; if (left) { for (let i = 0; i < c; i++) { p[i * 3] *= -1; q[i * 3] *= -1; } id = id.slice(); for (let i = 0; i < id.length; i += 3) { const t = id[i + 1]; id[i + 1] = id[i + 2]; id[i + 2] = t; } }
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(q, 3)); geo.setAttribute('aTint', new THREE.BufferAttribute(u8(out.tint), 4, true)); geo.setAttribute('aSurf', new THREE.BufferAttribute(u8(out.surf), 4, true));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(Uint8Array.from(out.si), 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(u8(out.sw), 4, true)); geo.setIndex(new THREE.BufferAttribute(c > 65535 ? new Uint32Array(id) : new Uint16Array(id), 1));
  return geo;
}
