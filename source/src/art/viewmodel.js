// First-person animator. Everything lives in camera space (camera at the origin looking along -Z, inches).
// The gun group is posed from: base pose + procedural motion (breathing, bob, sway, recoil springs) + keyframed action.
// Hands are children of the gun group, so they never leave it unless an action moves them to a magazine, bolt or knob.
import * as THREE from 'three';
import { createWeaponModel, createShellGeometry, weaponMaterials, WEAPON_IDS } from './weapons.js';
import { Hand, grasps, handMaterial } from './hands.js';

const D = Math.PI / 180, clamp = (v, a, b) => v < a ? a : v > b ? b : v, ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// pos (x, y, z) of the grip, rot = pitch, yaw, roll in degrees. kick = back (in), muzzle rise (deg), sideways (deg), recovery speed
const POSE = {
  ak47: { p: [4.7, -5.5, -12.6], r: [1.2, 5.2, 0], kick: [0.75, 1.5, 0.7, 21], m: 1 },
  m4a4: { p: [4.6, -5.5, -12.4], r: [1.2, 5.2, 0], kick: [0.55, 1.1, 0.5, 24], m: 0.95 },
  galil: { p: [4.7, -5.5, -12.8], r: [1.2, 5.0, 0], kick: [0.6, 1.2, 0.6, 22], m: 1.05 },
  famas: { p: [4.5, -5.7, -11.6], r: [1.6, 5.4, 0], kick: [0.55, 1.1, 0.5, 24], m: 1 },
  awp: { p: [4.9, -5.9, -12.2], r: [1.0, 4.8, 0], kick: [2.4, 6.5, 1.2, 12], m: 1.35 },
  ssg08: { p: [4.8, -5.8, -12.4], r: [1.1, 4.8, 0], kick: [1.7, 4.6, 0.9, 14], m: 1.1 },
  nova: { p: [4.8, -5.7, -12.4], r: [1.2, 5.0, 0], kick: [1.8, 5.2, 1.0, 14], m: 1.15 },
  mac10: { p: [4.3, -5.0, -14.0], r: [1.5, 4.5, 0], kick: [0.5, 1.5, 0.9, 25], m: 0.8 },
  mp9: { p: [4.3, -5.3, -13.6], r: [1.5, 4.8, 0], kick: [0.32, 0.8, 0.45, 28], m: 0.8 },
  glock: { p: [3.5, -4.5, -15.6], r: [1.0, 3.6, 0], kick: [0.7, 4.2, 0.8, 22], m: 0.7 },
  usp: { p: [3.5, -4.6, -15.4], r: [1.0, 3.6, 0], kick: [0.55, 3.2, 0.6, 22], m: 0.75 },
  p250: { p: [3.5, -4.5, -15.6], r: [1.0, 3.6, 0], kick: [0.75, 4.6, 0.9, 22], m: 0.7 },
  deagle: { p: [3.6, -4.8, -15.4], r: [1.0, 3.6, 0], kick: [1.5, 10, 1.6, 15], m: 0.95 },
  knife: { p: [5.6, -4.9, -13.5], r: [58, 24, -10], kick: [0, 0, 0, 20], m: 0.6 },
  c4: { p: [0.6, -4.9, -13.6], r: [34, 2, 0], kick: [0, 0, 0, 20], m: 0.9 }
};
const NADE = { p: [5.0, -4.6, -13.0], r: [4, 10, -8], kick: [0, 0, 0, 20], m: 0.6 };
for (const id of ['he', 'flash', 'smoke', 'molotov', 'incendiary']) POSE[id] = { ...NADE }; POSE.molotov.p = [5.2, -5.6, -13.4];

const BOLT = new Set(['awp', 'ssg08']), PISTOL = new Set(['glock', 'usp', 'p250', 'deagle']), NADES = new Set(['he', 'flash', 'smoke', 'molotov', 'incendiary']);

// monotone cubic through [t, v0, v1, ...] keys, writes into out
function track(K, t, out) {
  const n = K.length, w = out.length; if (t <= K[0][0]) { for (let i = 0; i < w; i++) out[i] = K[0][i + 1]; return out; } if (t >= K[n - 1][0]) { for (let i = 0; i < w; i++) out[i] = K[n - 1][i + 1]; return out; }
  let k = 0; while (t > K[k + 1][0]) k++; const a = K[k], b = K[k + 1], h = b[0] - a[0], s = (t - a[0]) / h, p = k > 0 ? K[k - 1] : null, q = k + 2 < n ? K[k + 2] : null, s2 = s * s, s3 = s2 * s;
  for (let i = 1; i <= w; i++) {
    const d = (b[i] - a[i]) / h, d0 = p ? (a[i] - p[i]) / (a[0] - p[0]) : 0, d1 = q ? (q[i] - b[i]) / (q[0] - b[0]) : 0, m0 = p && d0 * d > 0 ? 2 * d0 * d / (d0 + d) : 0, m1 = q && d1 * d > 0 ? 2 * d1 * d / (d1 + d) : 0;
    out[i - 1] = (2 * s3 - 3 * s2 + 1) * a[i] + (s3 - 2 * s2 + s) * h * m0 + (3 * s2 - 2 * s3) * b[i] + (s3 - s2) * h * m1;
  }
  return out;
}
class Spring { constructor(w, z) { this.w = w; this.z = z; this.x = 0; this.v = 0; } step(dt, target = 0) { const n = dt > 0.02 ? 3 : 1, h = dt / n; for (let i = 0; i < n; i++) { this.v += (this.w * this.w * (target - this.x) - 2 * this.z * this.w * this.v) * h; this.x += this.v * h; } return this.x; } }

// ---------------------------------------------------------------- choreography. Times are fractions of the action.
// gun: x y z pitch yaw roll (camera space offsets, degrees).  mag: x y z pitch (weapon space), vis.  hold: left hand 0 = home, 1 = magazine
const RELOAD = {
  rifle: {
    gun: [[0, 0, 0, 0, 0, 0, 0], [0.12, -0.9, 0.5, 0.5, 7, -3, -16], [0.3, -1.1, 0.9, 0.8, 10, -4, -22], [0.42, -1.0, 0.4, 0.6, 8, -4, -20], [0.66, -1.1, 0.8, 0.8, 11, -4, -23], [0.715, -1.0, 1.25, 0.7, 13, -3, -20], [0.78, -0.8, 0.7, 0.5, 8, -2, -14], [0.9, -0.2, 0.1, 0.1, 1.5, 0, -3], [1, 0, 0, 0, 0, 0, 0]],
    mag: [[0, 0, 0, 0, 0], [0.19, 0, 0, 0, 0], [0.25, 0, -0.9, -0.4, 10], [0.31, -0.9, -4.6, 0.6, 16], [0.38, -4.2, -12, 4, 24], [0.42, -4.8, -14, 4.6, 24], [0.46, -4.4, -12, 4, 22], [0.54, -1.9, -6, 1.7, 18], [0.62, -0.25, -2.0, 0.1, 14], [0.68, 0, -0.6, -0.25, 8], [0.715, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
    hold: [[0, 0], [0.05, 0.02], [0.17, 1], [0.76, 1], [0.93, 0], [1, 0]]
  },
  pistol: {
    gun: [[0, 0, 0, 0, 0, 0, 0], [0.13, -0.7, 0.9, 0.9, 12, 6, -14], [0.3, -0.8, 1.2, 1.1, 15, 8, -17], [0.58, -0.8, 1.1, 1.1, 15, 8, -16], [0.66, -0.7, 1.7, 1.0, 18, 7, -14], [0.76, -0.4, 0.8, 0.6, 8, 3, -8], [0.9, 0, 0.1, 0.1, 1, 0, -1], [1, 0, 0, 0, 0, 0, 0]],
    mag: [[0, 0, 0, 0, 0], [0.13, 0, 0, 0, 0], [0.24, 0, -5, 1.8, 0], [0.34, 0, -16, 5, 20], [0.4, -4, -15, 5, 10], [0.52, -1.6, -7.5, 2.6, 0], [0.6, 0, -4.1, 1.5, 0], [0.66, 0, 0, 0, 0], [1, 0, 0, 0, 0]],
    hold: [[0, 0], [0.04, 0], [0.36, 1], [0.71, 1], [0.9, 0], [1, 0]], drop: 0.36
  }
};
const INSPECT = [[0, 0, 0, 0, 0, 0, 0], [0.12, -1.8, 1.2, 0.6, 6, 30, 10], [0.24, -2.2, 1.6, 0.8, 8, 46, 16], [0.42, -2.1, 1.7, 0.8, 7, 50, 20], [0.56, -1.2, 1.2, 0.6, 18, 4, -34], [0.66, -1.0, 1.1, 0.4, 20, -6, -46], [0.82, -1.0, 1.0, 0.5, 19, -8, -48], [0.93, -0.2, 0.2, 0.1, 3, 0, -6], [1, 0, 0, 0, 0, 0, 0]];
const INSPECT_KNIFE = [[0, 0, 0, 0, 0, 0, 0], [0.15, -2.4, 1.6, 1, -10, 20, 20], [0.4, -3, 2.0, 1.4, -30, 55, 30], [0.62, -2.6, 2.0, 1.2, -18, -30, -40], [0.84, -1.4, 1.0, 0.6, -6, -10, -12], [1, 0, 0, 0, 0, 0, 0]];
const SLASH = [
  [[0, 0, 0, 0, 0, 0, 0], [0.16, 2.2, 1.6, 1.2, 8, -34, -24], [0.34, -6.5, 1.0, -6.0, -34, 42, -46], [0.46, -10.5, -1.6, -4.5, -44, 74, -58], [0.66, -6, -5, 0, -26, 40, -30], [0.8, -1.5, -3.2, 0.5, -8, 8, -8], [1, 0, 0, 0, 0, 0, 0]],
  [[0, 0, 0, 0, 0, 0, 0], [0.18, -7.0, 1.4, 0.5, -10, 58, 30], [0.36, -1.5, 1.2, -6.5, -40, 10, 52], [0.48, 3.2, -0.6, -4.0, -42, -34, 62], [0.68, 2.4, -3.0, 0, -20, -20, 26], [0.84, 0.6, -1.4, 0.3, -6, -4, 6], [1, 0, 0, 0, 0, 0, 0]]
];
const STAB = [[0, 0, 0, 0, 0, 0, 0], [0.18, 1.0, 1.4, 3.8, -22, -4, -14], [0.27, 0.6, 1.6, 4.2, -30, -4, -16], [0.37, -3.6, 1.6, -9.5, -56, -12, -20], [0.5, -3.4, 1.4, -8.5, -55, -12, -20], [0.74, -1.0, -1.6, 0.5, -24, -2, -8], [1, 0, 0, 0, 0, 0, 0]];
const PRIME = [[0, 0, 0, 0, 0, 0, 0], [0.3, -2.4, 1.3, 1.4, 4, 16, 6], [0.48, -2.5, 1.5, 1.5, 6, 18, 8], [0.62, -1.8, 1.4, 1.4, 6, 10, 2], [1, 1.5, 3.3, 4.2, 30, -10, -16]];
const THROW = [[0, 1.5, 3.3, 4.2, 30, -10, -16], [0.14, 2.0, 4.4, 5.4, 46, -12, -20], [0.36, -1.0, 5.2, -7.5, -40, 6, -6], [0.5, -3.4, 0.5, -8, -78, 14, 4], [0.72, -3, -9, -3, -80, 14, 4], [1, 0, -14, 0, -40, 0, 0]];
const LOB = [[0, 1.5, 3.3, 4.2, 30, -10, -16], [0.28, 1.2, -3.4, 3.6, -26, -4, 0], [0.5, -0.8, -0.6, -6, 26, 4, 0], [0.64, -1.4, 2.4, -7.5, 50, 6, 0], [0.82, -1, -5, -4, 20, 0, 0], [1, 0, -14, 0, -20, 0, 0]];

const V = () => new THREE.Vector3(), QT = () => new THREE.Quaternion(), OVER = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
const eul = new THREE.Euler(0, 0, 0, 'YXZ'), setQ = (q, p, y, r) => q.setFromEuler(eul.set(p * D, y * D, r * D, 'YXZ'));
const HOOK = Float32Array.from([0.75, 1.35, 0.6, 0, 0.95, 1.4, 0.7, 0, 1.1, 1.4, 0.7, 0, 1.2, 1.4, 0.7, 0, 0.35, 0.35, 0.3, 0]), FIST = Float32Array.from([1.3, 1.55, 0.9, 0, 1.35, 1.6, 0.9, 0, 1.4, 1.6, 0.9, 0, 1.4, 1.5, 0.9, 0, 0.5, 0.5, 0.5, 0]), PINCH = Float32Array.from([0.7, 0.75, 0.4, 0, 0.8, 0.8, 0.4, 0, 0.95, 0.9, 0.5, 0, 1.05, 1.0, 0.5, 0, 0.35, 0.3, 0.3, 0]);
const at = (q, local, world) => V().set(...world).sub(V().set(...local).applyQuaternion(q));
// hand placements for bolts, slides and knobs, in weapon space (left ones already mirrored)
function extras(id, model) {
  const a = model.userData.anchors, i = model.userData.info, b = a.bolt, o = {};
  { const q = setQ(QT(), -14, 12, BOLT.has(id) ? 52 : 28); o.boltR = { quat: q, pos: at(q, [-0.72, 0.85, -4.1], [b.x + 0.1, b.y, b.z]), pose: HOOK }; }
  { const q = OVER.clone().premultiply(setQ(QT(), 0, 24, -14)), top = PISTOL.has(id) ? i.sight[1] - 0.1 : b.y + 0.1, p = at(q, [-0.5, 0.25, -3.5], [0, top, b.z + 0.1]); o.over = { quat: QT().set(q.x, -q.y, -q.z, q.w), pos: V().set(-p.x, p.y, p.z), pose: Float32Array.from([0.95, 0.7, 0.35, 0, 1.0, 0.7, 0.35, 0, 1.05, 0.75, 0.35, 0, 1.1, 0.8, 0.4, 0, 0.5, 0.4, 0.4, 0]) }; }
  { const q = setQ(QT(), 10, -12, 0), p = at(q, [-0.55, 0.3, -3.6], [0.7, 1.45, -3.1]); o.slap = { quat: QT().set(q.x, -q.y, -q.z, q.w), pos: V().set(-p.x, p.y, p.z), pose: Float32Array.from([0.3, 0.35, 0.2, 0.03, 0.3, 0.35, 0.2, 0, 0.35, 0.4, 0.2, 0, 0.4, 0.45, 0.25, -0.03, 0.0, 0.2, 0.2, 0]) }; }
  return o;
}

export class ViewModel {
  constructor({ team = 'CT' } = {}) {
    this.root = new THREE.Group(); this.root.name = 'viewmodel'; this.gun = new THREE.Group(); this.root.add(this.gun);
    this.models = new Map(); this.hands = {}; this.time = 0; this.phase = 0; this.visible = true; this.speed = 0; this.air = 0; this.crouch = 0;
    this.sp = { back: new Spring(26, 0.62), pitch: new Spring(24, 0.55), side: new Spring(22, 0.5), roll: new Spring(18, 0.5), swx: new Spring(13, 0.72), swy: new Spring(13, 0.72), land: new Spring(15, 0.55), shellTilt: new Spring(13, 1) };
    this.act = null; this.fireT = 9; this.cycleT = 9; this.trig = 0; this.slashN = 0; this.planting = false; this.plantT = 0; this.seed = 1;
    this.g = new Float32Array(6); this.m = new Float32Array(4); this.h1 = new Float32Array(1); this.h2 = new Float32Array(1); this.h3 = new Float32Array(2);
    this.P = V(); this.R = QT(); this.L = { pos: V(), quat: QT(), pose: new Float32Array(20) }; this.Rr = { pos: V(), quat: QT(), pose: new Float32Array(20) }; this.T = { pos: V(), quat: QT(), pose: new Float32Array(20) };
    this.t1 = V(); this.t2 = V(); this.tq = QT(); this.tq2 = QT(); this.inv = QT();
    this.shell = new THREE.Mesh(createShellGeometry('shotgun'), new THREE.MeshStandardMaterial({ name: 'shell-view', vertexColors: true, roughness: 0.35, metalness: 0.35 })); this.shell.visible = false; this.gun.add(this.shell);
    this.materials = [weaponMaterials()[0], handMaterial('CT'), handMaterial('T'), this.shell.material];
    this.setTeam(team); this.setWeapon('ak47', { instant: true });
  }
  setTeam(team) {
    if (this.team === team) return; this.team = team; if (this.right) this.gun.remove(this.right.group, this.left.group);
    const h = this.hands[team] ||= { right: new Hand(team, false), left: new Hand(team, true) }; this.right = h.right; this.left = h.left; this.gun.add(this.right.group, this.left.group);
  }
  // builds every model up front so the first weapon switch does not hitch
  preload(ids = WEAPON_IDS) { for (const id of ids) this.model(id); }
  model(id) { let m = this.models.get(id); if (!m) { const g = createWeaponModel(id); m = { id, group: g, parts: g.userData.parts, info: g.userData.info, anchors: g.userData.anchors, grasp: grasps(id), travel: g.userData.boltTravel }; m.extra = extras(id, g); this.models.set(id, m); } return m; }
  setWeapon(id, { instant = false } = {}) {
    const m = this.model(id); if (this.cur && this.cur !== m) this.gun.remove(this.cur.group); this.cur = m; this.id = id; this.gun.add(m.group); this.base = POSE[id]; this.pistolK = PISTOL.has(id) || id === 'mac10' ? 1 : 0; this.resetParts(); m.group.visible = true;
    this.act = null; this.fireT = this.cycleT = 9; this.planting = false; this.plantT = 0; this.shell.visible = false; for (const k in this.sp) { this.sp[k].x = 0; this.sp[k].v = 0; }
    const t = this.sp; t.back.w = this.base.kick[3] * 1.15; t.pitch.w = this.base.kick[3]; if (!instant) this.act = { type: 'draw', t: 0, dur: BOLT.has(id) ? 0.62 : NADES.has(id) || id === 'knife' ? 0.42 : 0.5 };
    this.update(0, IDLE);
  }
  resetParts() { const p = this.cur.parts; for (const k in p) { const o = p[k]; if (!o) continue; o.position.copy(o.userData.home); o.quaternion.identity(); o.visible = true; } }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 1073741823.5 - 1; }

  fire() {
    const k = this.base.kick, s = this.sp, w = s.back.w; if (this.act && (this.act.type === 'inspect' || this.act.type === 'draw')) this.act = null;
    s.back.v += k[0] * w * 1.55; s.pitch.v += k[1] * s.pitch.w * 1.5; s.side.v += this.rnd() * k[2] * 22; s.roll.v += this.rnd() * k[2] * 34; this.fireT = 0; this.trig = 1; if (BOLT.has(this.id) || this.id === 'nova') this.cycleT = 0;
  }
  reload(duration, { empty = false } = {}) { if (!this.cur.parts.mag) return; this.resetParts(); this.cycleT = 9; this.act = { type: 'reload', t: 0, dur: duration, empty }; }
  reloadShell(duration) { this.cycleT = 9; this.act = { type: 'shell', t: 0, dur: duration }; }
  cancelReload() { if (this.act && (this.act.type === 'reload' || this.act.type === 'shell')) { this.act = null; this.shell.visible = false; this.resetParts(); } }
  inspect() { if (!this.act && !this.planting) this.act = { type: 'inspect', t: 0, dur: this.id === 'knife' ? 2.6 : 4.2 }; }
  slash(heavy) { this.act = { type: heavy ? 'stab' : 'slash', t: 0, dur: heavy ? 0.95 : 0.48, n: this.slashN++ % 2 }; }
  nade(stage) { const from = this.act && this.act.type; if (stage === 'prime') { this.cur.group.visible = true; if (this.cur.parts.pin) this.cur.parts.pin.visible = true; this.act = { type: 'prime', t: 0, dur: 0.55 }; } else this.act = { type: stage === 'lob' ? 'lob' : 'throw', t: 0, dur: 0.5, from }; }
  plant(on) { this.planting = !!on; if (on) this.plantT = 0; }
  setVisible(v) { this.visible = !!v; this.root.visible = this.visible; }

  // ------------------------------------------------------------ per frame
  update(dt, state) {
    const S = state || IDLE, m = this.cur, B = this.base, sp = this.sp, p = m.parts, info = m.info, G = this.g, id = this.id; dt = Math.min(dt, 0.1);
    this.time += dt; this.fireT += dt; this.cycleT += dt; const ez = 1 - Math.exp(-dt * 9);
    this.speed += ((S.onGround === false ? 0 : S.speed01 || 0) - this.speed) * ez; this.air += ((S.onGround === false ? 1 : 0) - this.air) * ez; this.crouch += ((+S.crouch || 0) - this.crouch) * ez; this.phase += dt * (4.2 + 5.6 * this.speed) * (this.speed > 0.02 ? 1 : 0);
    if (S.landed) sp.land.v -= 11 * Math.min(1.6, S.landed === true ? 1 : Math.abs(S.landed));
    const back = sp.back.step(dt), pitch = sp.pitch.step(dt), side = sp.side.step(dt), roll = sp.roll.step(dt), land = sp.land.step(dt), sx = sp.swx.step(dt, clamp(S.yawRate || 0, -7, 7)), sy = sp.swy.step(dt, clamp(S.pitchRate || 0, -7, 7)), t = this.time;
    // action keyframes
    G.fill(0); const A = this.act; let left = 0, leftKind = null, rightW = 0, rightKind = null, slide = 0, boltRot = 0, pump = 0, openL = 0, hideL = m.grasp.left ? 0 : 1, u = 0; const M = this.m; M.fill(0); let magVis = true;
    if (A) {
      A.t += dt; u = clamp(A.t / A.dur, 0, 1);
      switch (A.type) {
        case 'draw': { const e = 1 - (1 - u) ** 3, q = 1 - e, over = Math.sin(Math.min(1, u * 1.25) * Math.PI) * 0.5 * (1 - u); G[0] = q * 1.5; G[1] = -q * 9 + over * 0.7; G[2] = q * 3; G[3] = -q * 46 + over * 7; G[4] = q * 14; G[5] = q * 20 - over * 5; break; }
        case 'reload': {
          const R = PISTOL.has(id) || id === 'mac10' || id === 'mp9' ? RELOAD.pistol : RELOAD.rifle, tail = A.empty ? 0.72 : 1, q = u / tail, r = Math.min(1, q); track(R.gun, r, G); track(R.mag, r, M); left = track(R.hold, r, this.h1)[0]; leftKind = 'mag';
          if (R.drop && r < R.drop && left > 0) leftKind = 'magHome'; if (R === RELOAD.rifle && (id === 'm4a4' || id === 'famas' || BOLT.has(id))) M[3] *= 0.3;
          openL = Math.sin(clamp(left, 0, 1) * Math.PI) * 0.75;
          if (A.empty) { const e = clamp((u - tail * 0.84) / (1 - tail * 0.84), 0, 1); [left, leftKind, rightW, rightKind, slide, boltRot, openL] = this.chamber(e, G, left, leftKind, openL, r); }
          if (u > 0.74 && r < 0.99) { /* settled */ } break; }
        case 'shell': { left = ss(0, 0.28, u) * (1 - ss(0.72, 1, u) * 0.55); leftKind = 'shell'; break; }
        case 'inspect': track(id === 'knife' ? INSPECT_KNIFE : INSPECT, u, G); break;
        case 'slash': track(SLASH[A.n], u, G); break;
        case 'stab': track(STAB, u, G); break;
        case 'prime': track(PRIME, u, G); left = ss(0, 0.3, u) * (1 - ss(0.62, 0.95, u)); leftKind = 'pin'; hideL = 0; if (p.pin) p.pin.visible = u < 0.5; break;
        case 'throw': case 'lob': track(A.type === 'lob' ? LOB : THROW, u, G); m.group.visible = u < (A.type === 'lob' ? 0.56 : 0.4); break;
      }
      if (u >= 1 && A.type !== 'prime' && A.type !== 'throw' && A.type !== 'lob') { this.act = null; if (A.type === 'reload' || A.type === 'shell') { this.shell.visible = false; } }
    }
    // shotgun loading posture eases in and out between shells
    const tilt = sp.shellTilt.step(dt, A && A.type === 'shell' ? 1 : 0); if (Math.abs(tilt) > 0.001) { G[0] -= tilt * 1.0; G[1] += tilt * 1.6; G[3] += tilt * 9; G[4] -= tilt * 2; G[5] -= tilt * 26; if (A && A.type === 'shell') G[1] += Math.sin(ss(0.42, 0.62, u) * Math.PI) * 0.35; }
    // automatic cycling of slides and bolts
    if (this.fireT < 0.14 && !BOLT.has(id) && id !== 'nova') { const c = this.fireT; slide = Math.max(slide, c < 0.028 ? c / 0.028 : 1 - ss(0.04, 0.11, c)); }
    if (this.cycleT < 1.5) {
      if (id === 'nova') { const c = this.cycleT; pump = ss(0.2, 0.34, c) * (1 - ss(0.4, 0.56, c)); const w = ss(0.12, 0.26, c) * (1 - ss(0.56, 0.8, c)); G[5] -= w * 7; G[3] += w * 3 + pump * 2.5; G[1] += w * 0.3; G[2] += pump * 0.7; slide = pump; }
      else if (BOLT.has(id)) { const k = id === 'awp' ? 1 : 0.86, c = this.cycleT / k, w = ss(0.22, 0.4, c) * (1 - ss(1.08, 1.34, c)); boltRot = ss(0.42, 0.54, c) * (1 - ss(0.98, 1.1, c)); slide = ss(0.54, 0.7, c) * (1 - ss(0.8, 0.98, c)); rightW = Math.max(rightW, w); rightKind = 'boltR'; G[5] -= w * 9 + boltRot * 4; G[3] += w * 2.5 + slide * 2.2; G[0] -= w * 0.8; G[1] += w * 0.35 - slide * 0.2; G[2] += slide * 0.7; G[4] += w * 2; }
    }
    if (this.planting) { this.plantT += dt; const w = ss(0, 0.35, this.plantT); G[1] += w * 1.6; G[2] += w * 1.2; G[3] += w * 10; G[1] -= Math.max(0, Math.sin(this.plantT * 14)) * 0.12 * w; }

    // ---- compose the gun transform
    const mass = B.m, br = 1 - this.speed * 0.6, bx = Math.sin(this.phase) * this.speed, by = Math.sin(this.phase * 2 + 0.6) * this.speed, bz = Math.cos(this.phase) * this.speed, act = A && A.type !== 'inspect' ? 0.4 : 1, ap = (S.aimPunchPitch || 0) / D, ay = (S.aimPunchYaw || 0) / D;
    const P = this.P, R = this.R;
    P.set(B.p[0] + G[0] + bx * 0.3 * act + sx * 0.085 * mass - this.crouch * 0.35, B.p[1] + G[1] + by * 0.16 * act - Math.abs(bx) * 0.1 + Math.sin(t * 1.35) * 0.05 * br - sy * 0.07 * mass + land * 0.9 - this.air * -0.35 + this.crouch * 0.12 + pitch * 0.018, B.p[2] + G[2] + back + bz * 0.1 * act + this.crouch * 0.3);
    setQ(this.tq, pitch + by * 0.35 * act - sy * 0.55 * mass + land * 3.2 + this.air * 1.6 + Math.sin(t * 1.35 + 0.9) * 0.16 * br + ap * 0.25, side - sx * 0.6 * mass + bx * 0.5 * act + Math.sin(t * 0.83) * 0.14 * br + ay * 0.25, roll + sx * 1.0 * mass - bx * 0.9 * act - this.crouch * 2.5);
    setQ(this.tq2, B.r[0], B.r[1], B.r[2]); R.copy(this.tq).multiply(this.tq2); setQ(this.tq, G[3], G[4], G[5]); if (id === 'knife' || NADES.has(id) || id === 'c4') R.premultiply(this.tq); else R.multiply(this.tq);
    this.gun.position.copy(P); this.gun.quaternion.copy(R);

    // ---- moving parts
    const tr = m.travel || 0; if (p.slide) p.slide.position.z = p.slide.userData.home.z + slide * tr; if (p.bolt) { p.bolt.position.z = p.bolt.userData.home.z + slide * tr; if (BOLT.has(id)) p.bolt.quaternion.set(0, 0, Math.sin(boltRot * 0.52), Math.cos(boltRot * 0.52)); }
    if (p.charging && A && A.type === 'reload') p.charging.position.z = p.charging.userData.home.z + (rightKind === 'boltR' || leftKind === 'over' ? slide * tr : 0);
    if (p.pump) p.pump.position.z = p.pump.userData.home.z + pump * tr; this.trig = Math.max(0, this.trig - dt * 9); if (p.trigger) setQ(p.trigger.quaternion, this.trig * 14, 0, 0); if (p.hammer) setQ(p.hammer.quaternion, slide * 42, 0, 0);
    if (p.mag) { const o = p.mag; o.position.set(M[0], M[1], M[2]).add(o.userData.home); setQ(o.quaternion, M[3], 0, 0); o.visible = magVis; }
    if (this.planting || this.plantT > 0) for (let i = 0; i < 7; i++) { const d = p['digit' + i]; if (d) d.visible = this.planting ? this.plantT > 0.45 + i * 0.36 : false; } else if (p.digit0) for (let i = 0; i < 7; i++) p['digit' + i].visible = false;

    this.poseRight(rightW, rightKind, boltRot, slide, tr, u);
    this.poseLeft(left, leftKind, openL, hideL, pump * tr, slide * tr, u);
    // forearms point at elbows that stay near the body
    this.inv.copy(R).invert(); const pi = this.pistolK; this.right.aimArm(this.t1.set(7.5 + P.x * 0.35 + pi * 3, -14.5, P.z + 14).sub(P).applyQuaternion(this.inv)); this.left.aimArm(this.t1.set(-7.5 + P.x * 0.25 - pi * 5, -14.5, P.z + 9 + pi * 2).sub(P).applyQuaternion(this.inv));
    if (this.root.parent === null) this.root.updateMatrixWorld(true);
  }
  // chambering after an empty reload. Returns the values it drives.
  chamber(e, G, left, leftKind, openL, r) {
    const C = this.chm ||= [0, null, 0, null, 0, 0, 0], id = this.id; C[0] = left; C[1] = leftKind; C[2] = 0; C[3] = null; C[4] = 0; C[5] = 0; C[6] = openL;
    if (id === 'ak47' || id === 'galil' || BOLT.has(id)) { const w = ss(0.02, 0.3, e) * (1 - ss(0.72, 0.98, e)), pull = BOLT.has(id) ? ss(0.42, 0.56, e) * (1 - ss(0.6, 0.7, e)) : ss(0.34, 0.52, e) * (1 - ss(0.56, 0.62, e)); C[2] = w; C[3] = 'boltR'; C[4] = pull; if (BOLT.has(id)) C[5] = ss(0.3, 0.42, e) * (1 - ss(0.68, 0.76, e)); G[5] -= w * 16; G[3] += w * 5 + pull * 3; G[0] -= w * 1.2; G[1] += w * 0.9; G[2] += pull * 0.8; G[4] += w * 4; }
    else if (id === 'm4a4') { const w = ss(0.0, 0.34, e) * (1 - ss(0.56, 1, e)); if (e > 0) { C[0] = w; C[1] = 'slap'; C[6] = 0; } C[4] = 1 - ss(0.38, 0.44, e); if (r < 0.3) C[4] = 1; G[5] += w * 14; G[4] += w * 5; G[0] -= w * 0.6; G[1] += w * 0.5 - ss(0.36, 0.42, e) * (1 - ss(0.42, 0.6, e)) * 0.3; }
    else { const w = ss(0.0, 0.34, e) * (1 - ss(0.6, 1, e)), pull = PISTOL.has(id) ? 0.86 + 0.14 * ss(0.34, 0.44, e) - ss(0.47, 0.53, e) : ss(0.36, 0.5, e) * (1 - ss(0.54, 0.6, e)); if (e > 0) { C[0] = w; C[1] = 'over'; C[6] = 0; } C[4] = Math.max(0, pull); G[3] += w * 4 + (pull - 0.8) * w * 4; G[5] -= w * 10; G[1] += w * 0.5; G[2] += w * 0.6; }
    return C;
  }
  blend(out, a, b, w, arcX, arcY, arcZ) {
    const s = Math.sin(clamp(w, 0, 1) * Math.PI); out.pos.lerpVectors(a.pos, b.pos, w); out.pos.x += arcX * s; out.pos.y += arcY * s; out.pos.z += arcZ * s; out.quat.slerpQuaternions(a.quat, b.quat, w); for (let i = 0; i < 20; i++) out.pose[i] = a.pose[i] + (b.pose[i] - a.pose[i]) * w; return out;
  }
  poseRight(w, kind, rot, slide, tr, u) {
    const m = this.cur, g = m.grasp, h = this.right, O = this.Rr, T = this.T; let src = g.right; O.pos.copy(src.pos); O.quat.copy(src.quat); O.pose.set(src.pose);
    if (w > 0.0001 && kind) {
      const b = m.extra[kind]; T.pos.copy(b.pos); T.quat.copy(b.quat); T.pose.set(b.pose);
      if (rot) { const a = rot * 1.04, c = Math.cos(a), s = Math.sin(a), B = m.parts.bolt.userData.home.y, x = T.pos.x, y = T.pos.y - B; T.pos.x = x * c - y * s; T.pos.y = B + x * s + y * c; T.quat.premultiply(this.tq.set(0, 0, Math.sin(a / 2), Math.cos(a / 2))); }
      T.pos.z += slide * tr; this.blend(O, src, T, w, 1.3, 0.3, 0.6); O.pose.set(O.pose);
    } else if (g.ready && this.trig > 0) { /* finger follows the trigger */ O.pose[1] += this.trig * 0.12; O.pose[0] += this.trig * 0.05; }
    if (this.planting) { const c = this.plantT * 2.78 * Math.PI, k = ss(0.1, 0.4, this.plantT); O.pos.x += (-2.9 - 0.5 * Math.sin(this.plantT * 5.1)) * k; O.pos.y += (2.7 + Math.max(0, Math.cos(c)) * 0.5) * k; O.pos.z += (-0.4 + 0.5 * Math.cos(this.plantT * 3.7)) * k; this.tq.setFromAxisAngle(ZAX, 1.9 * k); O.quat.premultiply(this.tq); for (let i = 1; i < 4; i++) { O.pose[i * 4] += (1.2 - O.pose[i * 4]) * k; O.pose[i * 4 + 1] += (1.4 - O.pose[i * 4 + 1]) * k; } O.pose[0] += (0.35 - O.pose[0]) * k; O.pose[1] += (0.3 - O.pose[1]) * k; O.pose[2] += (0.2 - O.pose[2]) * k; }
    h.group.position.copy(O.pos); h.group.quaternion.copy(O.quat); h.setPose(O.pose);
  }
  poseLeft(w, kind, open, hide, pump, slide, u) {
    const m = this.cur, g = m.grasp, h = this.left, O = this.L, T = this.T, home = g.left || g.open; h.group.visible = !(hide && !kind); if (!h.group.visible) return;
    O.pos.copy(home.pos); O.quat.copy(home.quat); O.pose.set(home.pose); O.pos.z += pump; this.shell.visible = false;
    if (w > 0.0001 && kind) {
      if (kind === 'mag' || kind === 'magHome') {
        const b = g.mag, M = m.parts.mag, H = M.userData.home; T.pos.copy(b.pos); T.quat.copy(b.quat); T.pose.set(b.pose);
        if (kind === 'mag') { T.pos.sub(H).applyQuaternion(M.quaternion).add(M.position); T.quat.premultiply(M.quaternion); } else { T.pos.y -= 9; T.pos.z += 4; T.pos.x -= 3; }
        this.blend(O, O, T, w, -1.6, -1.2, 0.4);
      } else if (kind === 'over' || kind === 'slap') { const b = m.extra[kind]; T.pos.copy(b.pos); T.quat.copy(b.quat); T.pose.set(b.pose); if (kind === 'over') T.pos.z += slide; this.blend(O, O, T, w, kind === 'over' ? -2.6 : -2, kind === 'over' ? 1.6 : 0, 0.5); }
      else if (kind === 'shell') {
        const s = m.info.shellPort, q = this.tq.set(0, 0, 0, 1), push = ss(0.4, 0.62, u), drop = 1 - ss(0, 0.34, u); setQ(q, 12, 38, 24); T.quat.copy(FLATL).premultiply(q); T.pos.set(-0.2, s[1] - 1.5 - drop * 5 + push * 0.5, -s[0] + 2.6 - push * 1.5 + drop * 2); this.t1.set(3.2, 0.3, 0.6).applyQuaternion(q); T.pos.sub(this.t1); T.pose.set(PINCH); this.blend(O, O, T, w, -1, -1.4, 0);
        this.shell.visible = u > 0.02 && u < 0.6; this.shell.position.set(0, s[1] - 0.75 - drop * 5 + push * 0.95, -s[0] + 1.1 - push * 1.6 + drop * 2); setQ(this.shell.quaternion, 14 * (1 - push), 0, 0);
      } else if (kind === 'pin') { const P = m.parts.pin, k = ss(0.34, 0.6, u), q = this.tq; T.pose.set(HOOK); setQ(q, 30, -64, 10); T.quat.copy(q); const px = P ? P.userData.home : ZERO; this.t1.set(0.7, 0.85, -4.1).applyQuaternion(T.quat); T.pos.set(-1.3 - k * 3.6, px.y - 0.3 - k * 1.2, px.z + 0.2 + k * 1.2).sub(this.t1); this.blend(O, O, T, w, -1, -1.5, 0); if (w < 0.999) O.pos.y -= (1 - w) * 7; }
      if (open > 0) for (let i = 0; i < 16; i++) if (i % 4 < 3) O.pose[i] *= 1 - 0.5 * open;
    }
    h.group.position.copy(O.pos); h.group.quaternion.copy(O.quat); h.setPose(O.pose);
  }
  getMuzzle(o) { return o.copy(this.cur.anchors.muzzle).applyQuaternion(this.gun.quaternion).add(this.gun.position); }
  getEject(o) { return o.copy(this.cur.anchors.eject).applyQuaternion(this.gun.quaternion).add(this.gun.position); }
}
const ZAX = new THREE.Vector3(0, 0, 1), ZERO = new THREE.Vector3(), IDLE = { speed01: 0, onGround: true, crouch: 0, yawRate: 0, pitchRate: 0, landed: 0, aimPunchPitch: 0, aimPunchYaw: 0 };
// left hand, palm up, fingers to the right
const FLATL = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(-1, 0, 0)));
