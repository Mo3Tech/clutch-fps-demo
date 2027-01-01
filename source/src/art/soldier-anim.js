// Procedural animation of a soldier: turns the game state (position, velocity, aim, crouch, ...) into bone transforms.
// Everything is computed relative to the feet position ("root") with world-aligned axes. No allocations per frame.
//   R  3x3 rotations, column-major, one per bone (relative to the bind pose, which has identity rotations)
//   P  bone positions relative to root
import { NB, B, BIND, PARENT, HEAD_C, GRIP_R, GRIP_L, GRIP_L_AXIS } from './soldier-rig.js';

export const D = Math.PI / 180;
const PI = Math.PI, TAU = PI * 2;
export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const ramp = (x, a, b) => smooth((x - a) / (b - a));
const wrap = a => { a = (a + PI) % TAU; return a < 0 ? a + PI : a - PI; };
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

// ------------------------------------------------------------------ small matrix kit (column-major 3x3 inside arrays)
export function ypr(m, o, yaw, pitch, roll) { // Ry * Rx * Rz. pitch > 0 looks up, roll > 0 leans left
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
  m[o] = cy * cz + sy * sx * sz; m[o + 1] = cx * sz; m[o + 2] = -sy * cz + cy * sx * sz;
  m[o + 3] = -cy * sz + sy * sx * cz; m[o + 4] = cx * cz; m[o + 5] = sy * sz + cy * sx * cz;
  m[o + 6] = sy * cx; m[o + 7] = -sx; m[o + 8] = cy * cx;
}
export function mul(m, o, a, ao, b, bo) { // m = a * b (m may not alias a or b)
  for (let c = 0; c < 9; c += 3) {
    const x = b[bo + c], y = b[bo + c + 1], z = b[bo + c + 2];
    m[o + c] = a[ao] * x + a[ao + 3] * y + a[ao + 6] * z;
    m[o + c + 1] = a[ao + 1] * x + a[ao + 4] * y + a[ao + 7] * z;
    m[o + c + 2] = a[ao + 2] * x + a[ao + 5] * y + a[ao + 8] * z;
  }
}
export function axisAngle(m, o, x, y, z, a) {
  const c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  m[o] = t * x * x + c; m[o + 1] = t * x * y + s * z; m[o + 2] = t * x * z - s * y;
  m[o + 3] = t * x * y - s * z; m[o + 4] = t * y * y + c; m[o + 5] = t * y * z + s * x;
  m[o + 6] = t * x * z + s * y; m[o + 7] = t * y * z - s * x; m[o + 8] = t * z * z + c;
}
// Orthonormal frame with x = d and z as close to n as possible.
export function frame(m, o, dx, dy, dz, nx, ny, nz) {
  let l = 1 / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1); dx *= l; dy *= l; dz *= l;
  const k = nx * dx + ny * dy + nz * dz; nx -= k * dx; ny -= k * dy; nz -= k * dz;
  l = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1); nx *= l; ny *= l; nz *= l;
  m[o] = dx; m[o + 1] = dy; m[o + 2] = dz;
  m[o + 3] = ny * dz - nz * dy; m[o + 4] = nz * dx - nx * dz; m[o + 5] = nx * dy - ny * dx;
  m[o + 6] = nx; m[o + 7] = ny; m[o + 8] = nz;
}
export function mulT(m, o, a, ao, b, bo) { // m = a * transpose(b)
  for (let c = 0; c < 3; c++) {
    const x = b[bo + c], y = b[bo + 3 + c], z = b[bo + 6 + c], k = o + c * 3;
    m[k] = a[ao] * x + a[ao + 3] * y + a[ao + 6] * z;
    m[k + 1] = a[ao + 1] * x + a[ao + 4] * y + a[ao + 7] * z;
    m[k + 2] = a[ao + 2] * x + a[ao + 5] * y + a[ao + 8] * z;
  }
}
const bx = i => BIND[i * 3], by = i => BIND[i * 3 + 1], bz = i => BIND[i * 3 + 2];

// ------------------------------------------------------------------ limb bind data
// A limb is root -> mid -> end. The hinge normal in the bind pose comes from the same formula the IK uses.
function makeLimb(a, b, c) {
  const ux = bx(c) - bx(a), uy = by(c) - by(a), uz = bz(c) - bz(a), L = Math.hypot(ux, uy, uz);
  const ex = bx(b) - bx(a), ey = by(b) - by(a), ez = bz(b) - bz(a);
  const k = (ex * ux + ey * uy + ez * uz) / (L * L);
  const qx = ex - k * ux, qy = ey - k * uy, qz = ez - k * uz;
  const nx = uy * qz - uz * qy, ny = uz * qx - ux * qz, nz = ux * qy - uy * qx;
  const fx = bx(c) - bx(b), fy = by(c) - by(b), fz = bz(c) - bz(b);
  const F1 = new Float64Array(9), F2 = new Float64Array(9);
  frame(F1, 0, ex, ey, ez, nx, ny, nz); frame(F2, 0, fx, fy, fz, nx, ny, nz);
  const l2 = Math.hypot(fx, fy, fz);
  return { a, b, c, l1: Math.hypot(ex, ey, ez), l2, F1, F2, ax: fx / l2, ay: fy / l2, az: fz / l2 };
}
export const ARM = [makeLimb(B.armL, B.foreL, B.handL), makeLimb(B.armR, B.foreR, B.handR)];
export const LEG = [makeLimb(B.thighL, B.shinL, B.footL), makeLimb(B.thighR, B.shinR, B.footR)];
const LEG_LEN = LEG[0].l1 + LEG[0].l2;

const T1 = new Float64Array(9), T2 = new Float64Array(9), T3 = new Float64Array(9), AIM = new Float64Array(9), YAW = new Float64Array(9);

// Maps one pair of axes to another: used to describe how a hand sits on a weapon.
function mapAxes(b, n, b2, n2) {
  const a = new Float64Array(9), c = new Float64Array(9), m = new Float64Array(9);
  frame(a, 0, b[0], b[1], b[2], n[0], n[1], n[2]); frame(c, 0, b2[0], b2[1], b2[2], n2[0], n2[1], n2[2]);
  mulT(m, 0, c, 0, a, 0); return m;
}
const euler = (y, p, r) => { const m = new Float64Array(9); ypr(m, 0, y * D, p * D, r * D); return m; };
const GUARD = mapAxes(GRIP_L_AXIS, [1, 0, 0], [0, 0.08, -1], [0.42, 0.9, 0]);            // palm up under a handguard
const CUP = mapAxes(GRIP_L_AXIS, [1, 0, 0], [0, 0.95, -0.3], [0.9, 0.12, 0.42]);         // support hand of a pistol

// ------------------------------------------------------------------ how each weapon class is held
// off: grip relative to the base of the neck, in aim space. chest: torso yaw relative to the aim.
// elR / elL: directions the elbows point to. left: 'gun' = on the weapon's leftHand anchor, 'free' = own position.
const HOLDS = {
  rifle: { off: [4.1, -4.4, -11.6], chest: -24, head: -8, left: 'gun', L: GUARD, R: euler(0, 2, 0), elR: [0.72, -0.66, 0.2], elL: [-0.5, -0.85, 0.1], anchor: [0, 0.6, -12.5] },
  sniper: { off: [4.1, -3.9, -11.8], chest: -28, head: -10, left: 'gun', L: GUARD, R: euler(0, 2, 0), elR: [0.78, -0.58, 0.2], elL: [-0.45, -0.88, 0.1], anchor: [0, 0.4, -13] },
  shotgun: { off: [4.1, -4.6, -11.4], chest: -26, head: -8, left: 'gun', L: GUARD, R: euler(0, 0, 0), elR: [0.75, -0.62, 0.2], elL: [-0.5, -0.85, 0.1], anchor: [0, 0.2, -13] },
  smg: { off: [3.7, -4.2, -12.4], chest: -20, head: -7, left: 'gun', L: GUARD, R: euler(0, 2, 0), elR: [0.7, -0.68, 0.15], elL: [-0.5, -0.85, 0.1], anchor: [0, 0.2, -8] },
  pistol: { off: [1.2, -1.9, -19.2], chest: -7, head: -3, left: 'gun', L: CUP, R: euler(3, 4, 0), elR: [0.72, -0.68, 0.1], elL: [-0.72, -0.68, 0.1], anchor: [-0.9, -0.9, -0.7] },
  knife: { off: [6.2, -8.5, -14.5], chest: -6, head: -2, left: 'free', free: [-5.5, -7.5, -14], L: euler(-18, 22, -28), R: euler(8, -12, 12), elR: [0.8, -0.58, 0.3], elL: [-0.8, -0.58, 0.3], anchor: [0, 0, 0] },
  nade: { off: [6.8, -3.6, -9.5], chest: -24, head: -2, left: 'free', free: [-4.2, -6.0, -15.5], L: euler(-12, 30, -30), R: euler(10, 40, 10), elR: [0.85, -0.5, 0.35], elL: [-0.7, -0.7, 0.2], anchor: [0, 0, 0] },
  c4: { off: [3.4, -13.5, -13.0], chest: -3, head: 0, left: 'free', free: [-3.4, -13.5, -13.0], L: euler(-10, 18, -14), R: euler(10, 18, 14), elR: [0.85, -0.5, 0.35], elL: [-0.85, -0.5, 0.35], anchor: [0, 0, 0] }
};

// Feet in the standing and in the crouched stance: ankle x, z, yaw, pitch (negative = heel up)
const STAND = [[-5.1, -1.9, 4 * D, 0], [5.3, 3.3, -30 * D, 0]];
const CROUCH = [[-5.6, -6.6, 6 * D, 0], [5.0, 9.2, -14 * D, -50 * D]];
const BALL = 5.4, HEEL = 2.3, ANK = BIND[B.footR * 3 + 1]; // foot pivots relative to the point under the ankle

// Swing leg curves, 5 keys over the swing (u = 0, .25, .5, .75, 1)
const RUN_PITCH = [-55, -80, -50, -12, 6], WALK_PITCH = [-38, -40, -14, 10, 17];
function curve(k, u) { // Catmull-Rom through 5 keys
  const x = clamp(u, 0, 0.99999) * 4, i = x | 0, t = x - i;
  const a = k[i ? i - 1 : 0], b = k[i], c = k[i + 1], d = k[i < 3 ? i + 2 : 4];
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

const canon = new Float64Array(5); // x, z (relative to root), yaw, height, pitch
const makeFoot = () => ({ x: 0, z: 0, yaw: 0, y: 0, pitch: 0, ox: 0, oz: 0, oyaw: 0, oy: 0, op: 0, down: false, step: -1, sx: 0, sz: 0, syaw: 0 });

export class Animator {
  constructor() {
    this.R = new Float64Array(NB * 9); this.P = new Float64Array(NB * 3);
    this.gunR = new Float64Array(9); this.gunP = new Float64Array(3); this.headC = new Float64Array(3);
    this.slung = 0; this.hold = HOLDS.rifle; this.holdName = 'rifle';
    this.anchorL = new Float64Array(3); this.anchorMag = new Float64Array(3); this.hasWeapon = false;
    this.feet = [makeFoot(), makeFoot()];
    this.off = new Float64Array(3); this.leftP = new Float64Array(3);
    this.reset();
  }

  reset() {
    this.fresh = true; this.x = this.y = this.z = 0; this.vx = this.vz = 0; this.ax = this.az = 0; this.lastVx = this.lastVz = 0;
    this.ph = 0; this.moving = false; this.back = false; this.feetYaw = 0; this.turning = false; this.hipYaw = 0;
    this.air = 0; this.land = 0; this.landV = 0; this.lastVy = 0; this.time = 0; this.crouch = 0; this.act = 0; this.actKind = 'plant';
    this.throwT = -1; this.prevAction = null; this.flash = 0; this.rel = 0; this.moveW = 0; this.chestYaw = 0; this.headRoll = 0; this.holdT = 1;
    this.airborne = false; this.leanA = this.leanYaw = 0;
  }

  setHold(name, anchorLeft, anchorMag, hasWeapon) {
    this.holdName = HOLDS[name] ? name : 'rifle'; this.hold = HOLDS[this.holdName]; this.hasWeapon = hasWeapon;
    const h = this.hold;
    for (let i = 0; i < 3; i++) this.anchorL[i] = h.anchor[i];
    if (anchorLeft) { this.anchorL[0] = anchorLeft.x; this.anchorL[1] = anchorLeft.y; this.anchorL[2] = anchorLeft.z; }
    if (anchorMag) { this.anchorMag[0] = anchorMag.x; this.anchorMag[1] = anchorMag.y; this.anchorMag[2] = anchorMag.z; }
    else { this.anchorMag[0] = 0; this.anchorMag[1] = name === 'pistol' ? -4.2 : -3.6; this.anchorMag[2] = name === 'pistol' ? 0.6 : this.anchorL[2] * 0.36; }
    this.holdT = 0; // blends from the previous pose
  }

  child(i) { // places bone i at its bind offset from its parent
    const p = PARENT[i], R = this.R, P = this.P, x = bx(i) - bx(p), y = by(i) - by(p), z = bz(i) - bz(p), r = p * 9, q = p * 3, o = i * 3;
    P[o] = P[q] + R[r] * x + R[r + 3] * y + R[r + 6] * z;
    P[o + 1] = P[q + 1] + R[r + 1] * x + R[r + 4] * y + R[r + 7] * z;
    P[o + 2] = P[q + 2] + R[r + 2] * x + R[r + 5] * y + R[r + 8] * z;
  }

  // Two-bone IK. (tx,ty,tz) = target of the end joint, (qx,qy,qz) = direction the middle joint should point to.
  ik(limb, tx, ty, tz, qx, qy, qz) {
    const P = this.P, a = limb.a * 3, l1 = limb.l1, l2 = limb.l2;
    let ux = tx - P[a], uy = ty - P[a + 1], uz = tz - P[a + 2], L = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
    ux /= L; uy /= L; uz /= L;
    const max = l1 + l2; // ease into full extension so the joint never snaps straight
    if (L > max * 0.97) L = max * (0.97 + 0.0295 * (1 - Math.exp(-(L / max - 0.97) / 0.0295)));
    if (L < 5) L = 5;
    const x = (l1 * l1 - l2 * l2 + L * L) / (2 * L), h = Math.sqrt(Math.max(0.0001, l1 * l1 - x * x));
    const k = qx * ux + qy * uy + qz * uz; qx -= k * ux; qy -= k * uy; qz -= k * uz;
    const l = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1); qx *= l; qy *= l; qz *= l;
    const nx = uy * qz - uz * qy, ny = uz * qx - ux * qz, nz = ux * qy - uy * qx;
    const ex = ux * x + qx * h, ey = uy * x + qy * h, ez = uz * x + qz * h, b = limb.b * 3, c = limb.c * 3;
    P[b] = P[a] + ex; P[b + 1] = P[a + 1] + ey; P[b + 2] = P[a + 2] + ez;
    P[c] = P[a] + ux * L; P[c + 1] = P[a + 1] + uy * L; P[c + 2] = P[a + 2] + uz * L;
    frame(T1, 0, ex, ey, ez, nx, ny, nz); mulT(this.R, limb.a * 9, T1, 0, limb.F1, 0);
    frame(T1, 0, ux * L - ex, uy * L - ey, uz * L - ez, nx, ny, nz); mulT(this.R, limb.b * 9, T1, 0, limb.F2, 0);
  }

  torso(i, y, p, r, lean) { // one spine segment: yaw, pitch and roll plus its share of the body lean
    const q = wrap(this.leanYaw - y), a = this.leanA * lean; ypr(this.R, i * 9, y, p - Math.cos(q) * a, r + Math.sin(q) * a);
  }

  // Forearm twist bone: takes 55% of the hand's rotation around the forearm axis so the wrist does not wring.
  twist(side) {
    const limb = ARM[side], R = this.R, f = limb.b * 9, h = limb.c * 9, t = (limb.b + 1) * 9, ax = limb.ax, ay = limb.ay, az = limb.az;
    // relative rotation M = Rf^T * Rh (row/col products of columns)
    const d = (i, j) => R[f + i * 3] * R[h + j * 3] + R[f + i * 3 + 1] * R[h + j * 3 + 1] + R[f + i * 3 + 2] * R[h + j * 3 + 2];
    const tr = d(0, 0) + d(1, 1) + d(2, 2);
    const a = 2 * Math.atan2((d(2, 1) - d(1, 2)) * ax + (d(0, 2) - d(2, 0)) * ay + (d(1, 0) - d(0, 1)) * az, 1 + tr);
    axisAngle(T2, 0, ax, ay, az, clamp(wrap(a), -2, 2) * 0.55);
    mul(R, t, R, f, T2, 0);
    const P = this.P, p = limb.b * 3; P[p + 3] = P[p]; P[p + 4] = P[p + 1]; P[p + 5] = P[p + 2];
  }

  update(dt, s) {
    const R = this.R, P = this.P, fresh = this.fresh, hold = this.hold;
    dt = clamp(dt || 0, 0, 0.1); this.time += dt;
    const yaw = s.yaw || 0, pitch = clamp(s.pitch || 0, -1.5, 1.5), vx = s.vx || 0, vy = s.vy || 0, vz = s.vz || 0, ground = s.onGround !== false;
    let mdx = s.x - this.x, mdz = s.z - this.z;
    const jump = fresh || mdx * mdx + mdz * mdz > 3600;
    if (jump) { mdx = mdz = 0; }
    const dist = Math.sqrt(mdx * mdx + mdz * mdz);
    this.x = s.x; this.y = s.y; this.z = s.z;
    if (fresh) { this.feetYaw = this.hipYaw = yaw; this.vx = vx; this.vz = vz; this.lastVx = vx; this.lastVz = vz; this.chestYaw = hold.chest * D; this.headRoll = hold.head * D; for (let i = 0; i < 3; i++) this.off[i] = hold.off[i]; }

    // ---- actions
    const action = s.action || null;
    if (action === 'throw' && this.prevAction !== 'throw') this.throwT = 0;
    this.prevAction = action;
    if (this.throwT >= 0) { this.throwT += dt / 0.55; if (this.throwT > 1) this.throwT = -1; }
    const busy = action === 'plant' || action === 'defuse'; if (busy) this.actKind = action;
    this.act = clamp(this.act + (busy ? dt : -dt) * 4.5, 0, 1);
    const act = smooth(this.act);
    const fl = s.flashed === true ? 1 : clamp(+s.flashed || 0, 0, 1);
    this.flash += (fl - this.flash) * damp(fl > this.flash ? 22 : 5, dt);
    const flash = smooth(this.flash * 1.3);
    this.crouch = fresh ? clamp(s.crouch || 0, 0, 1) : this.crouch + (clamp(s.crouch || 0, 0, 1) - this.crouch) * damp(28, dt);
    const c = Math.max(smooth(this.crouch), act);
    const kick = clamp(s.fireKick || 0, 0, 1);

    // ---- motion
    const kv = damp(13, dt); this.vx += (vx - this.vx) * kv; this.vz += (vz - this.vz) * kv;
    if (dt > 0) {
      const ka = damp(9, dt);
      this.ax += (clamp((vx - this.lastVx) / dt, -1500, 1500) - this.ax) * ka; this.az += (clamp((vz - this.lastVz) / dt, -1500, 1500) - this.az) * ka;
      this.lastVx = vx; this.lastVz = vz;
    }
    const rawSp = Math.hypot(vx, vz), sp = Math.hypot(this.vx, this.vz);
    const wasMoving = this.moving, wasAir = this.airborne;
    this.airborne = !ground;
    this.moving = ground && (rawSp > 18 || (wasMoving && rawSp > 9));
    const startMove = this.moving && !wasMoving, stopMove = !this.moving && wasMoving;
    this.moveW += ((this.moving ? 1 : 0) - this.moveW) * damp(11, dt); if (fresh) this.moveW = this.moving ? 1 : 0;
    const mw = this.moveW, dirYaw = sp > 4 ? Math.atan2(-this.vx, -this.vz) : yaw, dX = -Math.sin(dirYaw), dZ = -Math.cos(dirYaw);
    const rel = wrap(dirYaw - yaw), ar = Math.abs(rel);
    this.back = this.back ? ar > 96 * D : ar > 122 * D;
    const relH = this.back ? wrap(rel + PI) : rel;
    const run = ramp(sp, 120, 215) * (1 - c * 0.8);

    // ---- air and landing
    this.air = clamp(this.air + (ground ? -dt * 9 : dt * 7), 0, 1);
    if (ground && wasAir) this.landV = -clamp(-this.lastVy / 420, 0, 1.15) * 46;
    this.lastVy = ground ? 0 : vy;
    this.landV += (-this.land * 190 - this.landV * 21) * dt; this.land = clamp(this.land + this.landV * dt, -9, 2);

    // ---- hips and standing direction
    const diff = wrap(yaw - this.feetYaw);
    if (this.moving || !ground) { this.feetYaw = yaw; this.turning = false; }
    else {
      if (Math.abs(diff) > 52 * D) this.turning = true;
      if (this.turning) { this.feetYaw += clamp(diff, -8.5 * dt, 8.5 * dt); if (Math.abs(diff) < 3 * D) this.turning = false; }
      if (Math.abs(wrap(yaw - this.feetYaw)) > 78 * D) this.feetYaw = yaw - Math.sign(wrap(yaw - this.feetYaw)) * 78 * D;
    }
    const standHip = this.feetYaw + wrap(yaw - this.feetYaw) * 0.45 + lerp(-15, -12, c) * D * (1 - act);
    const moveHip = yaw + clamp(relH * 0.74, -64 * D, 64 * D) - 5 * D;
    const hipTarget = standHip + wrap(moveHip - standHip) * mw;
    this.hipYaw = fresh ? hipTarget : this.hipYaw + wrap(hipTarget - this.hipYaw) * damp(15, dt);
    const hip = this.hipYaw;

    // ---- gait
    const S = lerp(26 + 0.5 * sp, 20 + 0.44 * sp, c), duty = clamp(0.625 - 0.00145 * sp, 0.26, 0.6), Lst = duty * S * smooth(sp / 50);
    if (this.moving || sp > 8) this.ph = (this.ph + dist / S) % 1;
    if (startMove || fresh) { // begin with the foot that is further behind in the direction of travel
      const fl2 = this.feet[0], fr = this.feet[1], behindR = (fr.x - fl2.x) * dX + (fr.z - fl2.z) * dZ < 0;
      this.ph = behindR ? duty : (duty + 0.5) % 1;
    }
    const phR = this.ph, phL = (this.ph + 0.5) % 1;
    const align = Math.cos(wrap(dirYaw - hip)); // 1 = walking where the hips face, -1 = backwards

    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], side = i ? 1 : -1, st = STAND[i], cr = CROUCH[i], ph = i ? phR : phL;
      let down = true, step = -1;
      if (!ground) { // legs hang and tuck while rising, reach for the floor while falling
        const tuck = ramp(vy, -260, 60), lx = side * 4.2, lz = i ? 5.5 * tuck + 1.5 : -6.5 * tuck - 1;
        const sh = Math.sin(hip), ch = Math.cos(hip);
        canon[0] = lx * ch + lz * sh; canon[1] = -lx * sh + lz * ch; canon[2] = hip - side * 5 * D;
        canon[3] = (i ? 4.5 : 9) * tuck * (1 - c * 0.5); canon[4] = (i ? -38 : -14) * tuck * D - 8 * D; down = false;
      } else if (this.moving) {
        const w = lerp(lerp(4.1, 2.5, run), 5.6, c), rx = Math.cos(hip) * side * w, rz = -Math.sin(hip) * side * w;
        const L1 = Lst * lerp(0.43, 0.36, run); let fwd, up = 0, pt;
        if (ph < duty) {
          const t = ph / duty; fwd = L1 - t * Lst;
          const strike = 1 - ramp(t, 0, 0.22), push = ramp(t, 0.5, 1.08);
          const pf = strike * lerp(17, 6, run) - push * lerp(40, 60, run), pb = -strike * 24 + push * 10;
          pt = lerp(pb, pf, clamp(align * 0.5 + 0.5, 0, 1));
        } else {
          down = false;
          const u = (ph - duty) / (1 - duty), u2 = u * u, u3 = u2 * u, m = -Lst * (1 - duty) / duty * lerp(0.5, 0.45, run);
          fwd = (2 * u3 - 3 * u2 + 1) * (L1 - Lst) + (u3 - 2 * u2 + u) * m + (3 * u2 - 2 * u3) * L1 + (u3 - u2) * m;
          const hmax = lerp(lerp(1.9, 13, run), 2.6, c) * lerp(0.55, 1, clamp(align, 0, 1)) + 0.6;
          up = hmax * Math.pow(Math.sin(PI * Math.pow(u, 0.78)), 1.15) * smooth(sp / 40);
          const pf = lerp(curve(WALK_PITCH, u), curve(RUN_PITCH, u), run), pb = lerp(10, -24, smooth(u)) - 12 * Math.sin(PI * u);
          pt = lerp(pb, pf, clamp(align * 0.5 + 0.5, 0, 1));
        }
        canon[0] = rx + dX * fwd; canon[1] = rz + dZ * fwd;
        canon[2] = hip + wrap((this.back ? dirYaw + PI : dirYaw) - hip) * 0.45 - side * 5 * D; canon[3] = up; canon[4] = pt * D * smooth(sp / 60);
      } else {
        const lx = lerp(st[0], cr[0], c), lz = lerp(st[1], cr[1], c), sh = Math.sin(this.feetYaw), ch = Math.cos(this.feetYaw);
        canon[0] = lx * ch + lz * sh; canon[1] = -lx * sh + lz * ch; canon[2] = this.feetYaw + lerp(st[2], cr[2], c); canon[3] = 0; canon[4] = lerp(st[3], cr[3], c);
        step = f.step;
      }

      if (jump) { f.x = canon[0]; f.z = canon[1]; f.yaw = canon[2]; f.y = canon[3]; f.pitch = canon[4]; f.step = -1; f.down = down; continue; }
      f.x -= mdx; f.z -= mdz; // keep the world position while the root moves
      // height and pitch: canonical value plus an offset that fades, so mode changes are continuous
      if (startMove || stopMove || ground === wasAir) { f.oy = f.y - canon[3]; f.op = f.pitch - canon[4]; }
      const kf = ground && wasAir ? 1 : Math.exp(-dt * (this.airborne ? 11 : 20));
      f.oy *= kf; f.op *= kf;

      if (ground && !this.moving) { // standing: planted feet, corrected by quick little steps
        const other = this.feet[1 - i];
        if (stopMove || wasAir) { f.step = -1; if (f.y > 1.2) { f.step = 0; f.sx = f.x - canon[0]; f.sz = f.z - canon[1]; f.syaw = wrap(f.yaw - canon[2]); } }
        if (f.step < 0) {
          const ex = f.x - canon[0], ez = f.z - canon[1], e = Math.sqrt(ex * ex + ez * ez) + Math.abs(wrap(f.yaw - canon[2])) * 6;
          const ox = other.ex || 0;
          f.ex = e;
          if (e > (this.turning ? 2.2 : 1.4) && (other.step < 0 || other.step > 0.72) && e >= ox * 0.98) { f.step = 0; f.sx = ex; f.sz = ez; f.syaw = wrap(f.yaw - canon[2]); }
        }
        if (f.step >= 0) {
          const big = Math.min(1, Math.hypot(f.sx, f.sz) / 16);
          f.step += dt / lerp(0.2, 0.27, big); f.ex = 0;
          const k = 1 - smooth(f.step);
          f.x = canon[0] + f.sx * k; f.z = canon[1] + f.sz * k; f.yaw = canon[2] + f.syaw * k;
          canon[3] += Math.sin(PI * clamp(f.step, 0, 1)) * (1.3 + 1.6 * big); canon[4] -= Math.sin(PI * clamp(f.step * 1.3, 0, 1)) * 14 * D;
          if (f.step >= 1) f.step = -1;
        }
        f.down = f.step < 0;
      } else if (down) { // planted: fixed in the world unless the leg gets dragged too far
        f.step = -1;
        if (!f.down) { f.ox = 0; f.oz = 0; }
        const ex = f.x - canon[0], ez = f.z - canon[1], e = Math.hypot(ex, ez), lim = 9;
        if (e > lim) { f.x = canon[0] + ex / e * lim; f.z = canon[1] + ez / e * lim; }
        f.yaw += wrap(canon[2] - f.yaw) * damp(4, dt); f.down = true;
      } else { // in the air: glide back onto the ideal path
        f.step = -1;
        if (f.down || startMove || ground === wasAir) { f.ox = f.x - canon[0]; f.oz = f.z - canon[1]; f.oyaw = wrap(f.yaw - canon[2]); f.down = false; }
        const k = Math.exp(-dt * (ground ? 11 : 9)); f.ox *= k; f.oz *= k; f.oyaw *= k;
        f.x = canon[0] + f.ox; f.z = canon[1] + f.oz; f.yaw = canon[2] + f.oyaw;
      }
      f.y = Math.max(0, canon[3] + f.oy); f.pitch = canon[4] + f.op;
    }

    // ---- torso: pitch is shared by the spine, lean follows speed and acceleration
    const t = this.time, breathe = Math.sin(t * 1.75), sway = Math.sin(t * 0.61 + 1.3) + 0.6 * Math.sin(t * 0.37);
    const still = 1 - mw;
    let leanX = this.vx * lerp(0.00042, 0.00055, run) + this.ax * 0.00007, leanZ = this.vz * lerp(0.00042, 0.00055, run) + this.az * 0.00007;
    const leanA = Math.min(0.3, Math.hypot(leanX, leanZ)) * (1 - this.air * 0.5), leanYaw = Math.atan2(-leanX, -leanZ);
    const cyc = TAU * phR, tr = this.throwT, wind = tr >= 0 ? Math.sin(PI * clamp(tr / 0.5, 0, 1)) : 0, rel2 = tr >= 0 ? Math.sin(PI * clamp((tr - 0.3) / 0.7, 0, 1)) : 0;
    const chestT = lerp(hold.chest * D * (1 - run * 0.15), -4 * D, act) + (-34 * wind + 30 * rel2) * D;
    this.chestYaw += (chestT - this.chestYaw) * damp(tr >= 0 ? 40 : 12, dt);
    this.headRoll += (hold.head * D * (1 - act) * (1 - flash) - this.headRoll) * damp(10, dt);
    const chestYaw = yaw + this.chestYaw, twistC = wrap(chestYaw - hip);
    const pelvisSwing = Math.cos(cyc) * lerp(4, 8, run) * D * mw * (this.back ? -0.6 : 1) * (1 - c * 0.5), roll = Math.sin(cyc - duty * PI) * lerp(2.2, 3.4, run) * D * mw;
    const dn = Math.min(0, pitch), upP = Math.max(0, pitch), bend = dn * 0.5 + upP * 0.38;
    const rBack = kick * 1.6 * D, land = this.land;
    const A = -lerp(3, 8, c) * D, squash = land * 0.9 * D;
    this.leanA = leanA; this.leanYaw = leanYaw;
    this.torso(B.pelvis, hip + pelvisSwing, A * 0.8 + bend * 0.1 + squash, roll + sway * 0.5 * D * still, 0.9);
    this.torso(B.spine1, hip + pelvisSwing * 0.4 + twistC * 0.25, A * 1.1 + bend * 0.38 - 5 * D * c - act * 16 * D + squash * 1.6, roll * 0.2, 1);
    this.torso(B.spine2, hip + twistC * 0.62, A * 1.7 + bend * 0.72 - 7 * D * c - act * 26 * D + squash * 2 + breathe * 0.25 * D, -roll * 0.3, 1);
    this.torso(B.chest, chestYaw, A * 2.2 + bend - 4 * D * c - act * 30 * D + squash * 1.6 + breathe * 0.5 * D + rBack, -roll * 0.3, 0.9);
    const hy = yaw + this.chestYaw * 0.3, headPitch = pitch * (1 - act * 0.6) - act * 30 * D - flash * 22 * D - 1.5 * D - kick * 0.8 * D;
    this.torso(B.neck, hy, lerp(A * 2.4, headPitch, 0.35) + bend * 0.45 - 17 * D, this.headRoll * 0.4, 0.5);
    ypr(R, B.head * 9, yaw + flash * 24 * D + this.chestYaw * 0.06, headPitch, this.headRoll + flash * 6 * D);

    // ---- place the pelvis so that the head ends up where the game's hitbox is
    P[0] = P[1] = P[2] = 0;
    for (let i = 1; i <= B.head; i++) this.child(i);
    const H = B.head * 9, hq = B.head * 3, hx = HEAD_C[0], hyy = HEAD_C[1] - by(B.head), hz = HEAD_C[2] - bz(B.head);
    const HX = P[hq] + R[H] * hx + R[H + 3] * hyy + R[H + 6] * hz, HY = P[hq + 1] + R[H + 1] * hx + R[H + 4] * hyy + R[H + 7] * hz, HZ = P[hq + 2] + R[H + 2] * hx + R[H + 5] * hyy + R[H + 8] * hz;
    const sy = Math.sin(yaw), cy = Math.cos(yaw);
    const wz = lerp(-3.25, -4, c) - act * 5, wy = lerp(66, 48, c) - act * 5; // wanted head centre, aim-yaw space
    const nz = lerp(0.9, 3.2, c), limit = 4.5 + act * 5;
    let px = wz * sy - HX, pz = wz * cy - HZ; // pelvis position that satisfies it
    let lx = px * cy - pz * sy, lz = px * sy + pz * cy; lx = clamp(lx, -4, 4); lz = clamp(lz, nz - limit, nz + limit);
    lx += sway * 0.55 * still + Math.sin(cyc - duty * PI) * lerp(-0.9, -0.35, run) * mw;
    px = lx * cy + lz * sy; pz = -lx * sy + lz * cy;
    const bobP = Math.cos(2 * (cyc - duty * PI));
    let py = Math.min(wy - HY, 37.1 + (1 - c) * 0.2) + breathe * 0.06 * still - lerp(0.35, 1.25, run) * mw + (-bobP * lerp(-0.35, 1.25, run)) * mw * (1 - c * 0.6) + land;
    py += this.air * 0.6;
    // keep both feet reachable
    const pr = B.pelvis * 9;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], b = LEG[i].a, ox = bx(b) - bx(0), oy = by(b) - by(0), oz = bz(b) - bz(0);
      const tx = px + R[pr] * ox + R[pr + 3] * oy + R[pr + 6] * oz, tyo = R[pr + 1] * ox + R[pr + 4] * oy + R[pr + 7] * oz, tz = pz + R[pr + 2] * ox + R[pr + 5] * oy + R[pr + 8] * oz;
      this.ankle(f, i); const dx = this.tx - tx, dz = this.tz - tz, m = LEG_LEN * 0.988, q = m * m - dx * dx - dz * dz;
      const top = this.ty + Math.sqrt(Math.max(64, q)) - tyo;
      if (f.y < 4 && py > top - 0.6) { const e = py - (top - 0.6); py -= e * e / (e + 0.6) * (1 - f.y / 4); } // soft minimum
    }
    for (let i = 0; i <= B.head; i++) { P[i * 3] += px; P[i * 3 + 1] += py; P[i * 3 + 2] += pz; }
    this.headC[0] = HX + px; this.headC[1] = HY + py; this.headC[2] = HZ + pz;

    // ---- legs
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i], L = LEG[i], side = i ? 1 : -1;
      this.child(L.a); this.ankle(f, i);
      const ky = hip + wrap(f.yaw - hip) * 0.55 - side * lerp(3, 9, c) * D;
      this.ik(L, this.tx, this.ty, this.tz, -Math.sin(ky), lerp(0.12, 0.05, c), -Math.cos(ky));
      const foot = L.c, toe = foot + 1;
      ypr(R, foot * 9, f.yaw, f.pitch, 0); this.child(toe);
      const bendT = clamp(-f.pitch, 0, 1.05) * clamp(1 - f.y / 4, 0, 1);
      ypr(R, toe * 9, f.yaw, f.pitch + bendT, 0);
    }

    // ---- weapon: rides on the base of the neck, points exactly along the aim
    const hk = damp(14, dt), hb = this.holdT = clamp(this.holdT + dt * 4, 0, 1);
    for (let i = 0; i < 3; i++) this.off[i] += (hold.off[i] - this.off[i]) * (fresh ? 1 : hk);
    const rl = s.reload === undefined || s.reload === null ? -1 : s.reload, reloading = rl >= 0 && rl <= 1 && hold.left === 'gun';
    const rt = reloading ? ramp(rl, 0, 0.12) * (1 - ramp(rl, 0.86, 1)) : 0;
    ypr(AIM, 0, yaw, pitch + kick * 1.9 * D + rt * (this.holdName === 'pistol' ? 18 : 13) * D, rt * (this.holdName === 'pistol' ? 10 : -16) * D);
    ypr(T3, 0, yaw, pitch * 0.94, 0);
    let ox = this.off[0] - rt * 0.6, oy = this.off[1] - rt * 1.6 - land * 0.1, oz = this.off[2] + kick * 1.25 + rt * 2.2;
    if (upP > 0) { oy -= upP * 3.5; oz -= upP * 1.2; } // looking up: push the gun away from the face
    if (dn < 0) { oz += dn * 1.5; }
    if (mw > 0.01) { ox += Math.sin(cyc) * 0.35 * mw * (0.4 + run); oy += bobP * 0.3 * run * mw; }
    if (tr >= 0) { // overarm throw
      ox += 2.5 * wind - 4.5 * rel2; oy += 7.5 * wind + 1.5 * rel2; oz += 9.5 * wind - 11 * rel2;
    }
    const nq = B.neck * 3, G = this.gunP;
    G[0] = P[nq] + T3[0] * ox + T3[3] * oy + T3[6] * oz; G[1] = P[nq + 1] + T3[1] * ox + T3[4] * oy + T3[7] * oz; G[2] = P[nq + 2] + T3[2] * ox + T3[5] * oy + T3[8] * oz;
    for (let i = 0; i < 9; i++) this.gunR[i] = AIM[i];

    // ---- hand targets. Right: on the grip. Left: on the weapon, free, or busy with the magazine.
    ypr(YAW, 0, yaw, 0, 0);
    let RHx = G[0], RHy = G[1], RHz = G[2], LHx, LHy, LHz;
    const Lg = this.anchorL, gun = hold.left === 'gun';
    if (gun) { LHx = G[0] + AIM[0] * Lg[0] + AIM[3] * Lg[1] + AIM[6] * Lg[2]; LHy = G[1] + AIM[1] * Lg[0] + AIM[4] * Lg[1] + AIM[7] * Lg[2]; LHz = G[2] + AIM[2] * Lg[0] + AIM[5] * Lg[1] + AIM[8] * Lg[2]; }
    else {
      const q = hold.free, swing = tr >= 0 ? wind * 4 : 0, x = q[0] - swing * 0.3, y = q[1] + swing + breathe * 0.1, z = q[2] - swing * 0.5 + Math.sin(cyc) * mw * 1.6;
      LHx = P[nq] + T3[0] * x + T3[3] * y + T3[6] * z; LHy = P[nq + 1] + T3[1] * x + T3[4] * y + T3[7] * z; LHz = P[nq + 2] + T3[2] * x + T3[5] * y + T3[8] * z;
    }
    const HR = B.handR * 9, HL = B.handL * 9;
    mul(R, HR, AIM, 0, hold.R, 0); mul(R, HL, gun ? AIM : T3, 0, hold.L, 0);
    let magW = 0;
    if (rt > 0) { // left hand: magazine -> belt -> magazine -> bolt -> back
      const M = this.anchorMag, mx = G[0] + AIM[0] * M[0] + AIM[3] * M[1] + AIM[6] * M[2], my = G[1] + AIM[1] * M[0] + AIM[4] * M[1] + AIM[7] * M[2], mz = G[2] + AIM[2] * M[0] + AIM[5] * M[1] + AIM[8] * M[2];
      const s2 = B.spine2 * 9, sq = B.spine2 * 3, qx = -5.5, qy = -1.5, qz = -9.5;
      const gx = P[sq] + R[s2] * qx + R[s2 + 3] * qy + R[s2 + 6] * qz, gy = P[sq + 1] + R[s2 + 1] * qx + R[s2 + 4] * qy + R[s2 + 7] * qz, gz = P[sq + 2] + R[s2 + 2] * qx + R[s2 + 5] * qy + R[s2 + 8] * qz;
      const a = ramp(rl, 0.02, 0.14), b = ramp(rl, 0.2, 0.34), c2 = ramp(rl, 0.42, 0.6), d = ramp(rl, 0.7, 0.8), e = ramp(rl, 0.86, 0.98);
      const pull = ramp(rl, 0.14, 0.24) * (1 - b) * 3 + (1 - ramp(rl, 0.56, 0.66)) * c2 * 2.5;
      let x = lerp(LHx, mx - AIM[3] * pull, a), y = lerp(LHy, my - AIM[4] * pull, a), z = lerp(LHz, mz - AIM[5] * pull, a);
      const bb = b * (1 - c2); x = lerp(x, gx, bb); y = lerp(y, gy, bb); z = lerp(z, gz, bb);
      const kx = G[0] + AIM[0] * -1.2 + AIM[3] * 2.6 + AIM[6] * -2, ky = G[1] + AIM[1] * -1.2 + AIM[4] * 2.6 + AIM[7] * -2, kz = G[2] + AIM[2] * -1.2 + AIM[5] * 2.6 + AIM[8] * -2;
      const back = Math.sin(PI * clamp((rl - 0.78) / 0.09, 0, 1)) * 2.5; x = lerp(x, kx + AIM[6] * back, d); y = lerp(y, ky + AIM[7] * back, d); z = lerp(z, kz + AIM[8] * back, d);
      LHx = lerp(x, LHx, e); LHy = lerp(y, LHy, e); LHz = lerp(z, LHz, e); magW = a * (1 - e);
      mul(T1, 0, AIM, 0, CUP, 0); blend(R, HL, T1, 0, magW);
    }
    if (flash > 0.01) { // forearm in front of the eyes
      const x = this.headC[0] + YAW[0] * 1.5 + YAW[6] * -6.5, y = this.headC[1] + 1.5, z = this.headC[2] + YAW[2] * 1.5 + YAW[8] * -6.5;
      LHx = lerp(LHx, x, flash); LHy = lerp(LHy, y, flash); LHz = lerp(LHz, z, flash);
      ypr(T1, 0, yaw - 62 * D, 52 * D, 20 * D); blend(R, HL, T1, 0, flash);
    }
    this.slung = 0;
    if (act > 0.001) { // kneeling over the bomb, both hands working on it
      const w1 = Math.sin(t * 7.3) * Math.sin(t * 2.1), w2 = Math.sin(t * 6.1 + 2) * Math.sin(t * 1.7 + 1), plant = this.actKind === 'plant';
      const ry = plant ? 9 : 8, rz = plant ? -19 : -20, x1 = 2.6 + w1 * 0.7, y1 = ry + w1 * 0.9, z1 = rz + w2 * 0.9, x2 = -2.8 + w2 * 0.6, y2 = ry + w2 * 0.7, z2 = rz - 0.8 + w1 * 0.7;
      RHx = lerp(RHx, YAW[0] * x1 + YAW[6] * z1, act); RHy = lerp(RHy, y1, act); RHz = lerp(RHz, YAW[2] * x1 + YAW[8] * z1, act);
      LHx = lerp(LHx, YAW[0] * x2 + YAW[6] * z2, act); LHy = lerp(LHy, y2, act); LHz = lerp(LHz, YAW[2] * x2 + YAW[8] * z2, act);
      ypr(T1, 0, yaw + 14 * D, -48 * D, 38 * D); blend(R, HR, T1, 0, act); ypr(T1, 0, yaw - 14 * D, -48 * D, -38 * D); blend(R, HL, T1, 0, act);
      if (this.holdName !== 'c4') { // the gun hangs on the back meanwhile
        this.slung = act; const ch = B.chest * 9, cq = B.chest * 3, x = 1, y = 3, z = 8.2;
        G[0] = lerp(G[0], P[cq] + R[ch] * x + R[ch + 3] * y + R[ch + 6] * z, act); G[1] = lerp(G[1], P[cq + 1] + R[ch + 1] * x + R[ch + 4] * y + R[ch + 7] * z, act); G[2] = lerp(G[2], P[cq + 2] + R[ch + 2] * x + R[ch + 5] * y + R[ch + 8] * z, act);
        ypr(T1, 0, PI / 2, -52 * D, 0); mul(T2, 0, R, ch, T1, 0); blend(this.gunR, 0, T2, 0, act);
      } else { G[0] = RHx; G[1] = RHy; G[2] = RHz; }
    }

    // ---- shoulders reach towards the hands, then the arms follow
    const CH = B.chest * 9;
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, cl = i ? B.clavR : B.clavL, L = ARM[i], hnd = L.c, h = hnd * 9, g = i ? GRIP_R : GRIP_L;
      const wx0 = bx(hnd) - g[0], wy0 = by(hnd) - g[1], wz0 = bz(hnd) - g[2];
      const tx = (i ? RHx : LHx) + R[h] * wx0 + R[h + 3] * wy0 + R[h + 6] * wz0, ty = (i ? RHy : LHy) + R[h + 1] * wx0 + R[h + 4] * wy0 + R[h + 7] * wz0, tz = (i ? RHz : LHz) + R[h + 2] * wx0 + R[h + 5] * wy0 + R[h + 8] * wz0;
      this.child(cl);
      // reach in chest space decides how far the shoulder protracts and lifts
      const cq = cl * 3, dx = tx - P[cq], dy = ty - P[cq + 1], dz = tz - P[cq + 2];
      const fz = -(R[CH + 6] * dx + R[CH + 7] * dy + R[CH + 8] * dz), fy = R[CH + 3] * dx + R[CH + 4] * dy + R[CH + 5] * dz, reach = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const pro = clamp((reach - 15) / 11, 0, 1) * clamp(fz / 20, 0, 1) * 24 * D, lift = (3 + clamp((fy + 8) / 20, 0, 1) * 10 + breathe * 0.5) * D;
      ypr(T1, 0, side * pro, 0, side * lift); mul(R, cl * 9, R, CH, T1, 0); this.child(L.a);
      const e = i ? hold.elR : hold.elL; let ex = e[0], ey = e[1], ez = e[2];
      if (act > 0) { ex = lerp(ex, side * 0.8, act); ey = lerp(ey, -0.1, act); ez = lerp(ez, 0.6, act); }
      if (!i && flash > 0) { ex = lerp(ex, -0.75, flash); ey = lerp(ey, -0.6, flash); }
      if (i && wind > 0) { ex = lerp(ex, 0.8, wind); ey = lerp(ey, 0.1, wind); ez = lerp(ez, 0.5, wind); }
      if (!i && magW > 0) { ex = lerp(ex, -0.75, magW); ey = lerp(ey, -0.65, magW); ez = lerp(ez, 0.35, magW); }
      this.ik(L, tx, ty, tz, YAW[0] * ex + T3[3] * ey * 0.5 + YAW[6] * ez, ey * 0.5 + T3[4] * ey * 0.5, YAW[2] * ex + T3[5] * ey * 0.5 + YAW[8] * ez);
      this.twist(i);
      this.child(hnd + 1);
      const curl = (i ? (this.holdName === 'nade' ? -18 : 0) : gun && magW < 0.5 ? 0 : 6) * side * D * (1 - act) - act * 28 * side * D;
      axisAngle(T2, 0, 0, 1, 0, curl); mul(R, (hnd + 1) * 9, R, h, T2, 0);
    }
    this.fresh = false;
  }

  // Ankle position for a foot state: the foot rolls over its heel or its ball.
  ankle(f) {
    const p = f.pitch, c = Math.cos(p), s = Math.sin(p), piv = p < 0 ? BALL : -HEEL; // distance of the pivot ahead of the ankle
    const along = piv - piv * c - ANK * s, up = -piv * s + ANK * c;
    this.tx = f.x - Math.sin(f.yaw) * along; this.ty = f.y + up; this.tz = f.z - Math.cos(f.yaw) * along;
  }

  write(m) { // skinning matrices (column-major 4x4) into a Float32Array
    const R = this.R, P = this.P;
    for (let i = 0, r = 0, p = 0, o = 0; i < NB; i++, r += 9, p += 3, o += 16) {
      const x = BIND[p], y = BIND[p + 1], z = BIND[p + 2];
      m[o] = R[r]; m[o + 1] = R[r + 1]; m[o + 2] = R[r + 2]; m[o + 4] = R[r + 3]; m[o + 5] = R[r + 4]; m[o + 6] = R[r + 5]; m[o + 8] = R[r + 6]; m[o + 9] = R[r + 7]; m[o + 10] = R[r + 8];
      m[o + 12] = P[p] - (R[r] * x + R[r + 3] * y + R[r + 6] * z); m[o + 13] = P[p + 1] - (R[r + 1] * x + R[r + 4] * y + R[r + 7] * z); m[o + 14] = P[p + 2] - (R[r + 2] * x + R[r + 5] * y + R[r + 8] * z); m[o + 15] = 1;
    }
  }
}

// a = orthonormalised mix of a and b. Good enough for rotations less than ~120 degrees apart.
export function blend(a, ao, b, bo, w) {
  if (w <= 0) return;
  if (w >= 1) { for (let i = 0; i < 9; i++) a[ao + i] = b[bo + i]; return; }
  const v = 1 - w;
  let zx = a[ao + 6] * v + b[bo + 6] * w, zy = a[ao + 7] * v + b[bo + 7] * w, zz = a[ao + 8] * v + b[bo + 8] * w;
  let x = a[ao] * v + b[bo] * w, y = a[ao + 1] * v + b[bo + 1] * w, z = a[ao + 2] * v + b[bo + 2] * w;
  let l = 1 / (Math.sqrt(x * x + y * y + z * z) || 1); x *= l; y *= l; z *= l;
  const k = zx * x + zy * y + zz * z; zx -= k * x; zy -= k * y; zz -= k * z;
  l = 1 / (Math.sqrt(zx * zx + zy * zy + zz * zz) || 1); zx *= l; zy *= l; zz *= l;
  a[ao] = x; a[ao + 1] = y; a[ao + 2] = z; a[ao + 6] = zx; a[ao + 7] = zy; a[ao + 8] = zz;
  a[ao + 3] = zy * z - zz * y; a[ao + 4] = zz * x - zx * z; a[ao + 5] = zx * y - zy * x;
}
