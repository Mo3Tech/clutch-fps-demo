// Death ragdoll: 18 particles with distance limits (position based dynamics), swept against the world through trace().
// Works directly on the Animator's bone arrays, so the same skinning code draws it. Free once it has fallen asleep.
import { NB, B, BIND, HEAD_C } from './soldier-rig.js';
import { ARM, LEG, D, axisAngle, blend, clamp, frame, mul, mulT } from './soldier-anim.js';

const PEL = 0, HIL = 1, HIR = 2, CHE = 3, NEC = 4, HEA = 5, SHL = 6, SHR = 7, ELL = 8, ELR = 9, WRL = 10, WRR = 11, KNL = 12, KNR = 13, ANL = 14, ANR = 15, TOL = 16, TOR = 17, N = 18;
const JOINT = [B.pelvis, B.thighL, B.thighR, B.chest, B.neck, -1, B.armL, B.armR, B.foreL, B.foreR, B.handL, B.handR, B.shinL, B.shinR, B.footL, B.footR, B.toeL, B.toeR];
const RADIUS = [5.2, 4.7, 4.7, 5.8, 3.4, 4.6, 3.9, 3.9, 2.4, 2.4, 1.9, 1.9, 2.9, 2.9, 2.7, 2.7, 1.5, 1.5];
const W = [12, 7, 7, 14, 5, 5, 7, 7, 2.6, 2.6, 1.8, 1.8, 5, 5, 3, 3, 1, 1].map(m => 1 / m);
const GRAVITY = 420, MU = 0.85;

const bindP = new Float64Array(N * 3);
for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) bindP[i * 3 + k] = JOINT[i] < 0 ? HEAD_C[k] : BIND[JOINT[i] * 3 + k];
const bd = (a, b) => Math.hypot(bindP[a * 3] - bindP[b * 3], bindP[a * 3 + 1] - bindP[b * 3 + 1], bindP[a * 3 + 2] - bindP[b * 3 + 2]);

// [a, b, min, max] as absolute lengths
const con = [];
const rigid = (a, b) => con.push([a, b, bd(a, b), bd(a, b)]);
const range = (a, b, lo, hi) => con.push([a, b, bd(a, b) * lo, bd(a, b) * hi]);
const apart = (a, b, d) => con.push([a, b, d, 999]);
for (const [a, b] of [[HIL, HIR], [PEL, HIL], [PEL, HIR], [SHL, SHR], [CHE, NEC], [CHE, SHL], [CHE, SHR], [NEC, SHL], [NEC, SHR], [NEC, HEA]]) rigid(a, b);
range(PEL, CHE, 0.94, 1.01); range(HIL, CHE, 0.86, 1.06); range(HIR, CHE, 0.86, 1.06);
range(SHL, HIL, 0.8, 1.06); range(SHR, HIR, 0.8, 1.06); range(SHL, HIR, 0.84, 1.06); range(SHR, HIL, 0.84, 1.06); range(NEC, PEL, 0.84, 1.01);
range(HEA, CHE, 0.84, 1.01); range(HEA, SHL, 0.78, 1.16); range(HEA, SHR, 0.78, 1.16);
for (const [a, b, c, d] of [[SHL, ELL, WRL, 0], [SHR, ELR, WRR, 0]]) { rigid(a, b); rigid(b, c); con.push([a, c, 7.5, (bd(a, b) + bd(b, c)) * 0.985]); }
for (const [a, b, c, d] of [[HIL, KNL, ANL, TOL], [HIR, KNR, ANR, TOR]]) { rigid(a, b); rigid(b, c); rigid(c, d); con.push([a, c, 10.5, (bd(a, b) + bd(b, c)) * 0.99]); con.push([b, d, bd(b, d) * 0.9, bd(b, d) * 1.17]); }
apart(KNL, KNR, 6.2); apart(ANL, ANR, 6); apart(KNL, ANR, 5.5); apart(KNR, ANL, 5.5); apart(KNL, CHE, 13); apart(KNR, CHE, 13); apart(ANL, PEL, 11); apart(ANR, PEL, 11);
for (const [e, w] of [[ELL, WRL], [ELR, WRR]]) { apart(e, CHE, 8.5); apart(e, PEL, 8.2); apart(w, CHE, 8); apart(w, PEL, 7.6); apart(w, HEA, 7); apart(e, HEA, 7.5); }
apart(WRL, WRR, 4); apart(WRL, KNL, 4.5); apart(WRR, KNR, 4.5); apart(WRL, KNR, 4.5); apart(WRR, KNL, 4.5);
const NC = con.length, CA = new Uint8Array(NC), CB = new Uint8Array(NC), CMIN = new Float64Array(NC), CMAX = new Float64Array(NC);
con.forEach((c, i) => { CA[i] = c[0]; CB[i] = c[1]; CMIN[i] = c[2]; CMAX[i] = c[3]; });

// Bind frames for turning particle pairs into bone rotations
const f0 = (dx, dy, dz, nx, ny, nz) => { const m = new Float64Array(9); frame(m, 0, dx, dy, dz, nx, ny, nz); return m; };
const diff = (a, b) => [bindP[a * 3] - bindP[b * 3], bindP[a * 3 + 1] - bindP[b * 3 + 1], bindP[a * 3 + 2] - bindP[b * 3 + 2]];
const F_PEL = f0(...diff(HIR, HIL), ...diff(CHE, PEL)), F_CHE = f0(...diff(SHR, SHL), ...diff(NEC, CHE)), F_HEAD = f0(...diff(HEA, NEC), 1, 0, 0);
const F_FOOT = [f0(...diff(TOL, ANL), LEG[0].F1[6], LEG[0].F1[7], LEG[0].F1[8]), f0(...diff(TOR, ANR), LEG[1].F1[6], LEG[1].F1[7], LEG[1].F1[8])];
const T = new Float64Array(9), T2 = new Float64Array(9), T3 = new Float64Array(9), I3 = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const floorHit = { fraction: 1, nx: 0, ny: 1, nz: 0 };

// share of the hit impulse per particle
const SHARE = {
  head: { [HEA]: 1.3, [NEC]: 0.85, [SHL]: 0.3, [SHR]: 0.3, [CHE]: 0.28, all: 0.07 },
  chest: { [CHE]: 0.8, [SHL]: 0.75, [SHR]: 0.75, [NEC]: 0.7, [HEA]: 0.35, [PEL]: 0.3, [HIL]: 0.26, [HIR]: 0.26, all: 0.14 },
  stomach: { [PEL]: 0.75, [HIL]: 0.65, [HIR]: 0.65, [CHE]: 0.45, [SHL]: 0.25, [SHR]: 0.25, all: 0.1 },
  arm: { [SHR]: 0.9, [ELR]: 1.2, [CHE]: 0.35, [SHL]: 0.1, [NEC]: 0.3, all: 0.08 },
  leg: { [KNR]: 1.1, [ANR]: 0.9, [HIR]: 0.45, [PEL]: 0.25, [KNL]: 0.3, all: 0.06 }
};

export class Ragdoll {
  constructor(anim) {
    this.a = anim; this.p = new Float64Array(N * 3); this.q = new Float64Array(N * 3); this.v = new Float64Array(N * 3);
    this.hinge = new Float64Array(12); this.dR = new Float64Array(NB * 9); this.dP = new Float64Array(NB * 3);
    this.active = false; this.asleep = false; this.time = 0; this.calm = 0; this.seed = 1; this.contacts = new Uint8Array(N);
    this.hipAnk = new Float64Array(2); this.relHand = new Float64Array(18); this.headUp = 0; this.kneeDrive = new Float64Array(2);
  }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }

  start(hit, trace, vx, vy, vz) {
    const a = this.a, p = this.p, v = this.v, P = a.P;
    this.active = true; this.asleep = false; this.time = 0; this.calm = 0; this.trace = trace || null;
    this.seed = ((Math.abs(a.x * 13.7 + a.z * 7.3 + a.yawSeed * 911) | 0) % 9973) + 17; this.rnd();
    for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) { p[i * 3 + k] = JOINT[i] < 0 ? a.headC[k] : P[JOINT[i] * 3 + k]; }
    this.contacts.fill(0);
    // a hand or a foot may start inside a wall: pull every particle back to where it is reachable from the torso
    for (let i = 0; i < N; i++) {
      if (i === CHE) continue;
      const o = i === PEL || i === NEC ? CHE : i === HEA ? NEC : i >= KNL || i === HIL || i === HIR ? PEL : CHE, h = this.sweep(p[o * 3], p[o * 3 + 1], p[o * 3 + 2], p[i * 3], p[i * 3 + 1], p[i * 3 + 2], RADIUS[i] * 0.9);
      if (h.fraction < 1) for (let k = 0; k < 3; k++) p[i * 3 + k] = p[o * 3 + k] + (p[i * 3 + k] - p[o * 3 + k]) * Math.max(0, h.fraction - 0.01);
    }
    let dx = hit.dx || 0, dy = hit.dy || 0, dz = hit.dz || 0; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const f = hit.force === undefined ? 1 : hit.force, F = f <= 12 ? f * 150 : f, group = SHARE[hit.group] ? hit.group : 'chest', sh = SHARE[group];
    const mirror = this.rnd() < 0.5;
    const R = a.R, fx = -R[6], fz = -R[8]; // pelvis forward
    for (let i = 0; i < N; i++) {
      const j = mirror && i !== PEL && i !== CHE && i !== NEC && i !== HEA ? ((i & 1) ? (i === HIL ? HIR : i - 1) : (i === HIR ? HIL : i + 1)) : i;
      const s = F * (sh[j] === undefined ? sh.all : sh[j]);
      v[i * 3] = vx + dx * s + (this.rnd() - 0.5) * 14; v[i * 3 + 1] = vy + dy * s * 0.7; v[i * 3 + 2] = vz + dz * s + (this.rnd() - 0.5) * 14;
    }
    for (const [k, h] of [[KNL, 0], [KNR, 1]]) { // the legs give way at the knees, never both in the same way
      const b = 25 + this.rnd() * 55; v[k * 3] += fx * b; v[k * 3 + 2] += fz * b; v[k * 3 + 1] -= 10;
      const hp = h ? HIR : HIL, an = h ? ANR : ANL;
      this.hipAnk[h] = Math.hypot(p[hp * 3] - p[an * 3], p[hp * 3 + 1] - p[an * 3 + 1], p[hp * 3 + 2] - p[an * 3 + 2]); this.kneeDrive[h] = 0.35 + this.rnd() * 0.4;
    }
    // hinge normals from the animated limbs
    for (let i = 0; i < 4; i++) { const L = i < 2 ? ARM[i] : LEG[i - 2], r = L.a * 9, F1 = L.F1; for (let k = 0; k < 3; k++) this.hinge[i * 3 + k] = R[r + k] * F1[6] + R[r + 3 + k] * F1[7] + R[r + 6 + k] * F1[8]; }
    for (let i = 0; i < 2; i++) { const L = ARM[i]; mulTransposed(this.relHand, i * 9, R, L.b * 9, R, L.c * 9); }
    // remember how the first ragdoll pose differs from the animated pose, and fade that out
    this.dR.set(R); this.dP.set(P); this.pose(0);
    const keepR = this.dR.slice(), keepP = this.dP.slice();
    for (let i = 0; i < NB; i++) { mulTransposed(this.dR, i * 9, R, i * 9, keepR, i * 9); for (let k = 0; k < 3; k++) this.dP[i * 3 + k] = keepP[i * 3 + k] - P[i * 3 + k]; }
    this.pose(1);
  }

  sweep(x0, y0, z0, x1, y1, z1, r) {
    const a = this.a;
    if (this.trace) return this.trace(x0 + a.x, y0 + a.y, z0 + a.z, x1 + a.x, y1 + a.y, z1 + a.z, r) || floorHit;
    floorHit.fraction = y1 < r && y0 > y1 ? clamp((y0 - r) / (y0 - y1), 0, 1) : 1; return floorHit;
  }

  step(h) {
    const p = this.p, q = this.q, v = this.v, t = this.time, drag = Math.exp(-h * (t < 1 ? 0.35 : 1.4));
    for (let i = 0; i < N * 3; i += 3) {
      const c = this.contacts[i / 3] ? Math.exp(-h * 2.5) : 1;
      v[i] *= drag * c; v[i + 1] = v[i + 1] * drag - GRAVITY * h; v[i + 2] *= drag * c;
      for (let k = 0; k < 3; k++) { q[i + k] = p[i + k]; p[i + k] += v[i + k] * h; }
    }
    // muscle tone that fades: the hip-ankle distance may only shrink gradually, so the body crumples instead of dropping
    const tone0 = Math.max(0, 1 - t / (0.55 + this.kneeDrive[0])), tone1 = Math.max(0, 1 - t / (0.55 + this.kneeDrive[1]));
    for (let it = 0; it < 7; it++) {
      for (let c = 0; c < NC; c++) this.limit(CA[c], CB[c], CMIN[c], CMAX[c], 1);
      if (tone0 > 0) this.limit(HIL, ANL, Math.max(10.5, this.hipAnk[0] * (0.35 + 0.6 * tone0)), 999, 0.25 * tone0);
      if (tone1 > 0) this.limit(HIR, ANR, Math.max(10.5, this.hipAnk[1] * (0.35 + 0.6 * tone1)), 999, 0.25 * tone1);
      if (it & 1) { this.joints(); }
    }
    // collisions last, so nothing can be pushed through the floor or a wall
    const ih = 1 / h; let fastest = 0;
    for (let i = 0; i < N; i++) {
      const o = i * 3, r = RADIUS[i]; let dx = p[o] - q[o], dy = p[o + 1] - q[o + 1], dz = p[o + 2] - q[o + 2], hit = 0;
      // limit runaway corrections
      const d2 = dx * dx + dy * dy + dz * dz, mx = 14; if (d2 > mx * mx) { const k = mx / Math.sqrt(d2); dx *= k; dy *= k; dz *= k; }
      let x = q[o], y = q[o + 1], z = q[o + 2];
      for (let pass = 0; pass < 3; pass++) {
        if (dx * dx + dy * dy + dz * dz < 1e-7) break;
        const s = this.sweep(x, y, z, x + dx, y + dy, z + dz, r), f = s.fraction;
        if (!(f < 1)) { x += dx; y += dy; z += dz; break; }
        const nx = s.nx, ny = s.ny, nz = s.nz; hit = 1;
        x += dx * f + nx * 0.02; y += dy * f + ny * 0.02; z += dz * f + nz * 0.02;
        dx *= 1 - f; dy *= 1 - f; dz *= 1 - f;
        const n = dx * nx + dy * ny + dz * nz; // remove the part into the surface, rub off the rest
        dx -= nx * n; dy -= ny * n; dz -= nz * n;
        const tl = Math.sqrt(dx * dx + dy * dy + dz * dz), k = tl > 1e-6 ? Math.max(0, 1 - MU * Math.abs(n) / tl) : 0; dx *= k; dy *= k; dz *= k;
      }
      this.contacts[i] = hit;
      p[o] = x; p[o + 1] = y; p[o + 2] = z;
      for (let k = 0; k < 3; k++) v[o + k] = (p[o + k] - q[o + k]) * ih;
      const s2 = v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2];
      if (s2 > 810000) { const k = 900 / Math.sqrt(s2); v[o] *= k; v[o + 1] *= k; v[o + 2] *= k; }
      if (s2 > fastest) fastest = s2;
    }
    return fastest;
  }

  limit(a, b, min, max, k) {
    const p = this.p, i = a * 3, j = b * 3, x = p[j] - p[i], y = p[j + 1] - p[i + 1], z = p[j + 2] - p[i + 2], L = Math.sqrt(x * x + y * y + z * z) || 0.001;
    const t = L < min ? min : L > max ? max : L; if (t === L) return;
    const s = (L - t) / L / (W[a] + W[b]) * k, sa = s * W[a], sb = s * W[b];
    p[i] += x * sa; p[i + 1] += y * sa; p[i + 2] += z * sa; p[j] -= x * sb; p[j + 1] -= y * sb; p[j + 2] -= z * sb;
  }

  // Knees only bend forward, thighs do not swing far backwards or across, the head does not turn through the chest.
  joints() {
    const p = this.p;
    let rx = p[HIR * 3] - p[HIL * 3], ry = p[HIR * 3 + 1] - p[HIL * 3 + 1], rz = p[HIR * 3 + 2] - p[HIL * 3 + 2], l = 1 / (Math.sqrt(rx * rx + ry * ry + rz * rz) || 1); rx *= l; ry *= l; rz *= l;
    let ux = p[CHE * 3] - p[0], uy = p[CHE * 3 + 1] - p[1], uz = p[CHE * 3 + 2] - p[2]; l = 1 / (Math.sqrt(ux * ux + uy * uy + uz * uz) || 1); ux *= l; uy *= l; uz *= l;
    const fx = uy * rz - uz * ry, fy = uz * rx - ux * rz, fz = ux * ry - uy * rx; // up x right = forward
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, h = (i ? HIR : HIL) * 3, k = (i ? KNR : KNL) * 3, a = (i ? ANR : ANL) * 3;
      const kx = p[k] - p[h], ky = p[k + 1] - p[h + 1], kz = p[k + 2] - p[h + 2];
      const fw = kx * fx + ky * fy + kz * fz, sd = (kx * rx + ky * ry + kz * rz) * s;
      let c = fw < -4.5 ? -4.5 - fw : 0; c *= 0.3; p[k] += fx * c; p[k + 1] += fy * c; p[k + 2] += fz * c; p[h] -= fx * c * 0.3; p[h + 1] -= fy * c * 0.3; p[h + 2] -= fz * c * 0.3;
      let d = sd < -3.5 ? -3.5 - sd : sd > 12 ? 12 - sd : 0; d *= 0.3 * s; p[k] += rx * d; p[k + 1] += ry * d; p[k + 2] += rz * d;
      // knee bend direction
      let lx = p[a] - p[h], ly = p[a + 1] - p[h + 1], lz = p[a + 2] - p[h + 2]; const ll = lx * lx + ly * ly + lz * lz || 1;
      const e = (kx * lx + ky * ly + kz * lz) / ll, bx = kx - lx * e, by = ky - ly * e, bz = kz - lz * e; // knee offset from the hip-ankle line
      const g = (fx * lx + fy * ly + fz * lz) / ll; let gx = fx - lx * g, gy = fy - ly * g, gz = fz - lz * g; const gl = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (gl > 0.35) {
        gx /= gl; gy /= gl; gz /= gl; const m = bx * gx + by * gy + bz * gz;
        if (m < 0.8) { const w = (0.8 - m) * 0.3; p[k] += gx * w; p[k + 1] += gy * w; p[k + 2] += gz * w; p[a] -= gx * w * 0.8; p[a + 1] -= gy * w * 0.8; p[a + 2] -= gz * w * 0.8; }
      }
    }
  }

  update(dt) {
    if (this.asleep) return false;
    dt = clamp(dt, 0, 0.1);
    const n = Math.max(1, Math.ceil(dt * 100)), h = dt / n; let fast = 0;
    if (dt > 0) for (let i = 0; i < n; i++) { this.time += h; fast = this.step(h); }
    this.calm = fast < 60 && this.time > 0.6 ? this.calm + dt : 0;
    if (this.time > 3.2 || this.calm > 0.25) this.asleep = true;
    this.pose(Math.max(0, 1 - this.time / 0.22));
    return true;
  }

  // Turns particles into bones. w = how much of the initial difference to the animated pose is still mixed in.
  pose(w) {
    const a = this.a, R = a.R, P = a.P, p = this.p;
    const set = (bone, i) => { P[bone * 3] = p[i * 3]; P[bone * 3 + 1] = p[i * 3 + 1]; P[bone * 3 + 2] = p[i * 3 + 2]; };
    const rot = (bone, i, j, nx, ny, nz, F) => { frame(T, 0, p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2], nx, ny, nz); mulT(R, bone * 9, T, 0, F, 0); };
    set(B.pelvis, PEL); set(B.chest, CHE); set(B.neck, NEC);
    rot(B.pelvis, HIR, HIL, p[CHE * 3] - p[0], p[CHE * 3 + 1] - p[1], p[CHE * 3 + 2] - p[2], F_PEL);
    rot(B.chest, SHR, SHL, p[NEC * 3] - p[CHE * 3], p[NEC * 3 + 1] - p[CHE * 3 + 1], p[NEC * 3 + 2] - p[CHE * 3 + 2], F_CHE);
    const C = B.chest * 9;
    for (const [b, k] of SPINE) { for (let i = 0; i < 9; i++) R[b * 9 + i] = R[i]; blend(R, b * 9, R, C, k); }
    a.child(B.spine1); a.child(B.spine2);
    rot(B.head, HEA, NEC, R[C], R[C + 1], R[C + 2], F_HEAD);
    for (let i = 0; i < 9; i++) R[B.neck * 9 + i] = R[C + i]; blend(R, B.neck * 9, R, B.head * 9, 0.5); a.child(B.head);
    for (let s = 0; s < 2; s++) {
      const A = ARM[s], L = LEG[s], cl = s ? B.clavR : B.clavL;
      for (let i = 0; i < 9; i++) R[cl * 9 + i] = R[C + i]; a.child(cl);
      set(A.a, s ? SHR : SHL); set(A.b, s ? ELR : ELL); set(A.c, s ? WRR : WRL); set(L.a, s ? HIR : HIL); set(L.b, s ? KNR : KNL); set(L.c, s ? ANR : ANL);
      this.limb(A, s, s ? SHR : SHL, s ? ELR : ELL, s ? WRR : WRL); this.limb(L, 2 + s, s ? HIR : HIL, s ? KNR : KNL, s ? ANR : ANL);
      // hands relax from the grip towards a straight wrist
      const k = clamp(this.time / 0.5, 0, 1) * 0.8; for (let i = 0; i < 9; i++) T3[i] = this.relHand[s * 9 + i]; blend(T3, 0, I3, 0, k); mul(R, A.c * 9, R, A.b * 9, T3, 0);
      a.twist(s); const fi = A.c + 1; a.child(fi); axisAngle(T2, 0, 0, 1, 0, (s ? -1 : 1) * 24 * D * k); mul(R, fi * 9, R, A.c * 9, T2, 0);
      const h = (2 + s) * 3, H = this.hinge; rot(L.c, s ? TOR : TOL, s ? ANR : ANL, H[h], H[h + 1], H[h + 2], F_FOOT[s]); a.child(L.c + 1); for (let i = 0; i < 9; i++) R[(L.c + 1) * 9 + i] = R[L.c * 9 + i];
    }
    if (w > 0 && this.time >= 0) {
      for (let i = 0; i < NB; i++) { // R = R * mix(identity, delta)
        for (let k = 0; k < 9; k++) T[k] = I3[k]; blend(T, 0, this.dR, i * 9, w); for (let k = 0; k < 9; k++) T2[k] = R[i * 9 + k]; mul(R, i * 9, T2, 0, T, 0);
        for (let k = 0; k < 3; k++) P[i * 3 + k] += this.dP[i * 3 + k] * w;
      }
    }
    for (let k = 0; k < 3; k++) a.headC[k] = p[HEA * 3 + k];
  }

  limb(L, hi, i0, i1, i2) {
    const p = this.p, R = this.a.R, H = this.hinge, h = hi * 3, a = i0 * 3, b = i1 * 3, c = i2 * 3;
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
    let nx = uy * ez - uz * ey, ny = uz * ex - ux * ez, nz = ux * ey - uy * ex; const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1, k = clamp(l / 45, 0, 1) / l;
    const g = 1 - clamp(l / 45, 0, 1) * 0.85; nx = nx * k + H[h] * g; ny = ny * k + H[h + 1] * g; nz = nz * k + H[h + 2] * g;
    const m = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1); H[h] = nx *= m; H[h + 1] = ny *= m; H[h + 2] = nz *= m;
    frame(T, 0, ex, ey, ez, nx, ny, nz); mulT(R, L.a * 9, T, 0, L.F1, 0);
    frame(T, 0, p[c] - p[b], p[c + 1] - p[b + 1], p[c + 2] - p[b + 2], nx, ny, nz); mulT(R, L.b * 9, T, 0, L.F2, 0);
  }
}
const SPINE = [[B.spine1, 0.3], [B.spine2, 0.68]];

function mulTransposed(m, o, a, ao, b, bo) { // m = transpose(a) * b
  for (let c = 0; c < 3; c++) {
    const x = b[bo + c * 3], y = b[bo + c * 3 + 1], z = b[bo + c * 3 + 2];
    for (let r = 0; r < 3; r++) T2[c * 3 + r] = a[ao + r * 3] * x + a[ao + r * 3 + 1] * y + a[ao + r * 3 + 2] * z;
  }
  for (let i = 0; i < 9; i++) m[o + i] = T2[i];
}
