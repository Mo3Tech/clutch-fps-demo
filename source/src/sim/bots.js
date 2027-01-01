// Bot players. They only use what a human has: a view direction, buttons, sight (blocked by walls, smoke and flashes) and hearing.
import { Game, angDiff, dirOf } from './game.js';
import { WEAPONS, RULES } from './weapons-data.js';
import { eyeHeight } from './move.js';
import { SIGHT } from './level.js';

export const SKILL = {
  easy: { react: 0.56, w: 6.5, err: 2.7, comp: 0.25, head: 0.1, pause: 1.7, fov: 0.55, nade: 0.3 },
  normal: { react: 0.38, w: 9, err: 1.7, comp: 0.5, head: 0.25, pause: 1.2, fov: 0.5, nade: 0.55 },
  hard: { react: 0.27, w: 12.5, err: 1.0, comp: 0.72, head: 0.45, pause: 0.95, fov: 0.42, nade: 0.75 },
  expert: { react: 0.19, w: 16, err: 0.6, comp: 0.88, head: 0.65, pause: 0.8, fov: 0.35, nade: 0.9 }
};
const RAD = Math.PI / 180, V = (a) => ({ x: a[0], y: a[1], z: a[2] });
const H = (p, look, o = {}) => ({ p: V(p), look: V(look), ...o });

// Hand-picked positions. look = the spot to watch.
const HOLD = {
  A: [H([1838, 64, -985], [1712, 118, 40]), H([1660, 64, -1065], [1080, 124, -40]), H([1300, 64, -1050], [1712, 118, 20]), H([1108, 64, -700], [1712, 118, 40]), H([1105, 64, -300], [1046, 124, -30]), H([1575, 64, 100], [1712, 60, 1000], { far: true }), H([1620, 64, -420], [1712, 118, 60])],
  B: [H([-1838, 0, -1165], [-1424, 56, -440]), H([-1640, 0, -1250], [-1424, 56, -440]), H([-1130, 0, -1210], [-1424, 56, -440]), H([-1190, 0, -700], [-1400, 56, -440]), H([-1838, 0, -650], [-1440, 56, -440]), H([-1080, 0, -1330], [-1424, 56, -440])],
  M: [H([40, -96, -960], [34, -38, 120]), H([470, 0, -92], [290, 56, 560]), H([-180, -96, -900], [30, -40, -470]), H([150, -96, -640], [10, -40, -430]), H([860, 64, -60], [470, 60, -30])]
};
const POST = {
  A: [H([1712, 20, 300], [1408, 130, -768]), H([1830, 64, -985], [1060, 118, -1000]), H([1090, 64, -40], [1070, 118, -900]), H([1560, 64, -230], [1060, 118, -960]), H([1300, 64, -1060], [940, 118, -1160]), H([1640, 64, -1060], [1060, 118, -1000])],
  B: [H([-1424, 0, -260], [-1552, 40, -1016]), H([-1838, 0, -1165], [-1120, 56, -1390]), H([-1838, 0, -650], [-1040, 56, -784]), H([-1660, 0, -1260], [-1120, 56, -1390]), H([-1230, 0, -640], [-1040, 56, -784])]
};
const ROUTE = { // T attack routes: via points, staging spot, where the group looks while it waits
  long: { site: 'A', via: [[850, 0, 1560], [1640, 0, 1480]], stage: [1760, 0, 460], look: [1712, 118, 0] },
  short: { site: 'A', via: [[50, 0, 880], [290, 0, 400]], stage: [462, 0, -36], look: [1046, 124, -30] },
  tunnel: { site: 'B', via: [[-750, 0, 1680], [-1296, 0, 1100]], stage: [-1424, 0, -170], look: [-1424, 56, -700] },
  lower: { site: 'B', via: [[50, 0, 880], [-700, 0, 784]], stage: [-1424, 0, -60], look: [-1424, 56, -700] },
  mid: { site: 'B', via: [[50, 0, 880], [30, -96, 100]], stage: [-840, 0, -784], look: [-1030, 56, -784] }
};
const PLANS = [
  { name: 'A long', w: 1, r: ['long', 'long', 'long', 'long', 'long'] }, { name: 'A short', w: 1, r: ['short', 'short', 'short', 'short', 'short'] }, { name: 'A split', w: 1.8, r: ['long', 'long', 'short', 'short', 'long'] },
  { name: 'B tunnels', w: 1.2, r: ['tunnel', 'tunnel', 'lower', 'tunnel', 'lower'] }, { name: 'B rush', w: 0.9, rush: true, r: ['tunnel', 'tunnel', 'tunnel', 'tunnel', 'tunnel'] }, { name: 'B split', w: 1.3, r: ['tunnel', 'lower', 'mid', 'mid', 'tunnel'] }, { name: 'Short rush', w: 0.7, rush: true, r: ['short', 'short', 'short', 'short', 'short'] }
];
const SMOKES = { A: [[1050, 64, -1010], [1000, 64, -1130]], B: [[-1120, 0, -1390], [-1050, 0, -784]] }, FLASHES = { A: [[1450, 260, -600], [1420, 230, -500]], B: [[-1480, 200, -800], [-1500, 180, -900]] };
const RETAKE = { A: [[925, 64, -1130], [880, 64, -40], [1712, 20, 300]], B: [[-960, 0, -1660], [-800, 0, -784], [-1424, 0, -100]] };

export class Bots {
  constructor(game, nav, difficulty = 'normal') {
    this.g = game; this.nav = nav; this.skill = SKILL[difficulty] || SKILL.normal; this.intel = { T: {}, CT: {} }; this.radioAt = {}; this.pathBudget = 0;
    game.onRound = () => this.newRound(); const prev = game.onEvent; const emit = game.emit.bind(game); game.emit = (type, o = {}) => { emit(type, o); this.hear(type, o); prev?.(o); };
    this.newRound();
  }
  rnd(a = 1, b) { return b === undefined ? this.g.rand() * a : a + this.g.rand() * (b - a); }
  pick(l) { return l[(this.g.rand() * l.length) | 0]; }
  radio(p, line, gap = 6) { const k = p.team + line, n = this.g.time; if (n - (this.radioAt[k] ?? -99) < gap || n - (this.radioAt[p.team] ?? -99) < 1.2) return; this.radioAt[k] = this.radioAt[p.team] = n; this.g.emit('radio', { p, line }); }

  newRound() {
    const g = this.g; this.intel = { T: {}, CT: {} };
    for (const p of g.players) { p.ai = null; if (p.bot) this.reset(p); }
    // ---------- terrorists ----------
    const T = g.team('T'), tot = PLANS.reduce((a, q) => a + q.w, 0); let r = this.rnd(tot), plan = PLANS[0]; for (const q of PLANS) { r -= q.w; if (r <= 0) { plan = q; break; } }
    const tb = T.filter(p => p.bot).sort(() => this.rnd() - 0.5); this.plan = { ...plan, site: ROUTE[plan.r[0]].site, go: false, goAt: plan.rush ? 0 : this.rnd(26, 46), smoked: 0 };
    tb.forEach((p, i) => { const b = p.ai; b.route = plan.r[i % 5]; b.stageI = 0; b.order = i; });
    // ---------- counter-terrorists ----------
    const sets = [['A', 'A', 'B', 'B', 'M'], ['A', 'B', 'M', 'A', 'B'], ['A', 'A', 'B', 'M', 'M'], ['B', 'B', 'A', 'A', 'A']], set = this.pick(sets), cb = g.team('CT').filter(p => p.bot).sort(() => this.rnd() - 0.5), used = new Set();
    cb.forEach((p, i) => { const b = p.ai; b.area = set[i % 5]; b.holdSpot = this.freeSpot(HOLD[b.area], used); b.moveAt = this.rnd(22, 45); });
    this.alert = null; this.retakeGo = false; this.boughtT = 0;
    for (const p of g.players) if (p.bot) p.ai.buyAt = g.time + this.rnd(0.4, 3.5);
  }
  freeSpot(list, used) { const f = list.filter(h => !used.has(h)), h = this.pick(f.length ? f : list); used.add(h); return h; }
  reset(p) {
    const s = this.skill, k = 0.85 + this.rnd(0.3);
    p.ai = { s, k, mem: {}, target: null, vyaw: 0, vpitch: 0, nx: 0, ny: 0, path: null, pi: 0, goal: null, nextSee: this.rnd(0.1), nextThink: this.rnd(0.25), burst: 0, pauseUntil: 0, strafe: 1, strafeAt: 0, stuckT: 0, sx: p.x, sz: p.z, sAt: 0, nade: null, lookAt: null, trackT: 0, wait: 0, head: false, unstick: 0, scan: this.rnd(6.28), held: 0, lastNade: -20, crouchHold: this.rnd() < 0.3, arrived: 0 };
  }

  // ---------- senses ----------
  hear(type, o) {
    const g = this.g, n = g.time;
    if (type === 'fire' || type === 'step' || type === 'reload') {
      const q = o.p, range = type === 'fire' ? (o.silenced ? 800 : 2600) : type === 'step' ? 850 : 500, fuzz = type === 'fire' ? 0.05 : 0.09;
      for (const p of g.players) { if (!p.bot || !p.alive || !p.ai || p.team === q.team) continue; const d = Math.hypot(p.x - q.x, p.z - q.z) + Math.abs(p.y - q.y) * 2; if (d > range || p.blind > 2.5) continue; const m = this.mem(p, q); if (m.seen || n - m.t < 0.35) continue; const e = d * fuzz; this.note(p, q, q.x + this.rnd(-e, e), q.y, q.z + this.rnd(-e, e), false); }
    } else if (type === 'hurt' && o.p.bot && o.by && o.p.ai) { const m = this.mem(o.p, o.by); if (!m.seen) { this.note(o.p, o.by, o.by.x + this.rnd(-60, 60), o.by.y, o.by.z + this.rnd(-60, 60), false); o.p.ai.flick = n; } }
    else if (type === 'bomb_planted') { this.retakeGo = false; this.plan.go = true; for (const p of g.players) if (p.ai) { p.ai.goal = null; p.ai.post = null; p.ai.rt = null; p.ai.nextThink = this.rnd(0.1, 0.5); } }
    else if (type === 'defuse_start') for (const p of g.team('T')) if (p.ai) p.ai.defuseAlarm = n + this.rnd(0.2, 0.9);
    else if (type === 'kill' && o.v.team === 'T' && o.by?.team === 'CT' && !this.plan.go && this.rnd() < 0.35) this.plan.goAt = Math.min(this.plan.goAt, g.liveT + 3);
  }
  mem(p, q) { return p.ai.mem[q.id] || (p.ai.mem[q.id] = { t: -99, x: 0, y: 0, z: 0, vis: false, since: 0, delay: 0, seen: false }); }
  note(p, q, x, y, z, sure) {
    const n = this.g.time, m = this.mem(p, q); m.x = x; m.y = y; m.z = z; m.t = n; m.sure = sure;
    const i = this.intel[p.team][q.id]; if (!i || n - i.t > 0.5 || sure) this.intel[p.team][q.id] = { x, y, z, t: n, sure, by: p };
    if (sure) { this.radio(p, 'enemy_spotted', 9); }
  }
  visible(p, q, ey) { const L = this.g.level, h = q.y + 66 - 17.8 * q.duck, c = q.y + 50 - 15 * q.duck; const head = L.clear(p.x, ey, p.z, q.x, h, q.z, SIGHT), body = L.clear(p.x, ey, p.z, q.x, c, q.z, SIGHT); if (!head && !body) return 0; if (this.g.smokeBetween(p.x, ey, p.z, q.x, c, q.z) > 48) return 0; return head && body ? 3 : head ? 1 : 2; }
  see(p, b) {
    const g = this.g, n = g.time, ey = p.y + eyeHeight(p), d = dirOf(p.yaw, p.pitch); let best = null, bs = Infinity;
    for (const q of g.players) {
      if (q.team === p.team) continue; const m = this.mem(p, q); if (!q.alive) { m.seen = m.vis = false; m.t = -99; continue; }
      const dx = q.x - p.x, dy = q.y + 50 - ey, dz = q.z - p.z, l = Math.hypot(dx, dy, dz) || 1, c = (dx * d.x + dy * d.y + dz * d.z) / l; let v = 0;
      if (p.blind < 0.9 && (c > b.s.fov || l < 110 && c > -0.2)) v = this.visible(p, q, ey);
      if (v) { if (!m.vis) { m.vis = true; m.since = n; m.delay = b.s.react * b.k * (0.8 + this.rnd(0.5)) * (c < 0.8 ? 1.3 : 1) * (n - m.t < 2.5 ? 0.6 : 1) * (l > 1400 ? 1.35 : 1); } if (n - m.since > m.delay) { m.seen = true; m.part = v; this.note(p, q, q.x, q.y, q.z, true); const s = (1 - c) * 900 + l * 0.6 - (b.target === q ? 260 : 0); if (s < bs) { bs = s; best = q; } } }
      else { m.vis = false; m.seen = false; }
    }
    if (best !== b.target) { b.target = best; b.trackT = 0; b.burst = 0; b.head = this.rnd() < b.s.head; if (best) { b.fightAt = n; b.nx = this.rnd(-1, 1) * 1.6; b.ny = this.rnd(-1, 1) * 1.2; if (b.nade && !p.nade) b.nade = null; } }
  }
  recent(p, age = 5) { let best = null; const n = this.g.time; for (const k in p.ai.mem) { const m = p.ai.mem[k]; if (n - m.t < age && this.g.players[k].alive && (!best || m.t > best.t)) best = m; } return best; }

  // ---------- main ----------
  update(dt) {
    const g = this.g; this.pathBudget = 2; this.strategy(dt);
    for (const p of g.players) { if (!p.bot || !p.alive) continue; const b = p.ai; if (!b) continue; const c = p.cmd; c.f = c.s = 0; c.jump = c.duck = c.walk = c.fire = c.fire2 = c.reload = c.use = false; if (g.phase === 'freeze') { if (b.buyAt && g.time > b.buyAt) { b.buyAt = 0; this.shop(p); } this.look(p, b, dt); continue; } this.run(p, b, dt); }
  }
  strategy() {
    const g = this.g; if (g.phase !== 'live') return; const P = this.plan, T = g.team('T').filter(p => p.alive && p.bot);
    if (!P.go && T.length) { const staged = T.filter(p => p.ai.staged).length; if (P.rush || g.liveT > P.goAt + 22 || (g.liveT > P.goAt && staged >= Math.ceil(T.length * 0.6)) || g.roundTime < 48) { P.go = true; P.wentAt = g.liveT; this.radio(T[0], P.site === 'A' ? 'rush_a' : 'rush_b'); } }
    // where do the defenders think the attack is?
    if (!g.bomb?.planted) { const n = g.time, c = { A: 0, B: 0 }; for (const k in this.intel.CT) { const i = this.intel.CT[k]; if (n - i.t > 7 || !g.players[k].alive) continue; const a = Math.hypot(i.x - 1408, i.z + 500), b = Math.hypot(i.x + 1500, i.z + 700); if (a < 1350) c.A += i.sure ? 1 : 0.6; if (b < 1150) c.B += i.sure ? 1 : 0.6; } const s = c.A > c.B ? 'A' : 'B'; if (c[s] >= 2.2 && this.alert !== s) { this.alert = s; this.alertAt = n; const m = g.team('CT').find(p => p.alive && p.bot && p.ai.area === s); if (m) this.radio(m, 'need_backup'); } else if (this.alert && n - this.alertAt > 14 && c.A + c.B < 1) this.alert = null; }
  }

  run(p, b, dt) {
    const g = this.g, n = g.time, c = p.cmd; if (g.phase === 'end' && !b.target) { this.look(p, b, dt); return; }
    b.nextSee -= dt; if (b.nextSee <= 0) { b.nextSee = 0.07 + this.rnd(0.04); this.see(p, b); }
    b.nextThink -= dt; if (b.nextThink <= 0) { b.nextThink = 0.22 + this.rnd(0.1); this.decide(p, b); }
    const w = g.curW(p), cur = g.cur(p);
    if (b.nade && this.throwing(p, b, dt)) return;
    if (b.target && b.target.alive) { this.fight(p, b, w, cur, dt); return; }
    // hold a real weapon, reload when it is quiet
    const danger = this.recent(p, 2.5); if (p.slot !== 1 && p.slot !== 2 && !p.planting && !(b.plantNow && p.slot === 5)) g.best(p); else if (p.slot === 2 && p.inv[1] && (p.inv[1].clip > 0 || p.inv[1].reserve > 0)) g.select(p, 1);
    if (w.clip && cur.clip < w.clip * (danger ? 0.25 : 0.62) && cur.reserve > 0 && p.reload <= 0) c.reload = true;
    if (p.zoom && !(b.goal?.hold && b.arrived)) { c.fire2 = !p.trig2; }
    if (b.plantNow) { const spot = b.goal; if (spot && Math.hypot(spot.x - p.x, spot.z - p.z) < 40 || p.planting) { c.use = true; c.duck = true; this.look(p, b, dt); return; } }
    if (b.defuseNow) { const q = g.bomb; if (q && Math.hypot(q.x - p.x, q.z - p.z) < 48) { b.lookAt = { x: q.x, y: q.y, z: q.z }; c.use = true; c.duck = true; this.look(p, b, dt, 2); return; } }
    this.walk(p, b, dt); this.look(p, b, dt);
  }

  // ---------- fighting ----------
  fight(p, b, w, cur, dt) {
    const g = this.g, n = g.time, c = p.cmd, q = b.target, m = b.mem[q.id], ey = p.y + eyeHeight(p), dx = q.x - p.x, dz = q.z - p.z, dist = Math.hypot(dx, dz), s = b.s; b.trackT += dt;
    if (p.defusing || p.planting) { c.use = p.defusing > (p.kit ? 3.6 : 8) || p.planting > RULES.plant - 0.6; if (c.use) return; }
    if (p.slot > 2 && p.slot !== 3) g.best(p); if (cur && w.clip && cur.clip === 0) { if (p.slot === 1 && p.inv[2] && p.inv[2].clip > 0 && dist < 900) g.select(p, 2); else c.reload = true; }
    if (!p.inv[1] && !p.inv[2]) g.select(p, 3);
    // aim point and human error that settles the longer the target is tracked
    const head = m.part === 1 || (b.head && m.part === 3 && dist < 1500), ty = q.y + (head ? 66 - 17.8 * q.duck : 51 - 15 * q.duck), lead = 0.03; const settle = 0.3 + 0.7 * Math.exp(-b.trackT / 0.45), err = s.err * b.k * settle * RAD * (1 + Math.hypot(q.vx, q.vz) / 420) * (p.blind > 0.2 ? 2.5 : 1);
    const e = Math.exp(-dt * 3.2), f = Math.sqrt(1 - e * e); b.nx = b.nx * e + this.gauss() * f; b.ny = b.ny * e + this.gauss() * f;
    const tx = q.x + q.vx * lead - p.x, tz = q.z + q.vz * lead - p.z, wantY = Math.atan2(-tx, -tz) + b.nx * err + p.rx * s.comp, wantP = Math.atan2(ty - ey, Math.hypot(tx, tz)) + b.ny * err * 0.7 - p.ry * s.comp - p.punch * 0.5;
    this.turn(p, b, wantY, wantP, dt, s.w);
    const ay = Math.abs(angDiff(p.yaw - p.rx * (1 - s.comp * 0), Math.atan2(-dx, -dz))), ap = Math.abs(p.pitch + p.ry - Math.atan2(ty - ey, dist)), tol = Math.atan((head ? 5.5 : 10) / dist) + 0.006 + s.err * RAD * 0.25, onTarget = ay < tol && ap < tol * 1.5;
    const sp = Math.hypot(p.vx, p.vz), slow = sp < w.speed * 0.36, needStop = (w.hold === 'rifle' || w.hold === 'sniper' || w.id === 'deagle') ? dist > 130 : dist > 520;
    // ---------- movement: stop, shoot, sidestep ----------
    const spray = dist < 420 ? 99 : dist < 950 ? 7 : 3, fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw); let shooting = n > b.pauseUntil && p.reload <= 0 && cur?.clip > 0;
    if (p.slot === 3) { c.f = 1; c.fire = dist < 62 && n > p.readyAt; if (m.t) this.moveTo(p, b, q, dt); return; }
    if (shooting && needStop) { if (sp > 24) { c.f = -(p.vx * fx + p.vz * fz) / sp; c.s = -(p.vx * rx + p.vz * rz) / sp; } if (dist > 700 && b.crouchHold && b.trackT > 0.3) c.duck = true; }
    else { if (n > b.strafeAt) { b.strafeAt = n + this.rnd(0.25, 0.65); b.strafe = this.rnd() < 0.5 ? -1 : 1; } if (this.safeStep(p, rx * b.strafe, rz * b.strafe)) c.s = b.strafe; else b.strafe *= -1; if (w.hold === 'smg' || w.hold === 'shotgun') c.f = dist > 260 && p.team === 'T' ? 0.8 : 0; if (w.hold === 'shotgun' && dist > 500) c.f = 1; }
    if (w.zoom) { // snipers scope in first
      if (dist > 260 && !p.zoom && !p.rezoom && n > p.readyAt && n - p.shotAt > w.cycle * 0.9) { c.fire2 = !p.trig2; return; }
      if (onTarget && (slow || dist < 220) && n - (b.fightAt || 0) > 0.12 + s.react * 0.5 && b.trackT > 0.16) { c.fire = !p.trig; } return;
    }
    if (!shooting || !onTarget || (needStop && !slow) || n < p.readyAt) return;
    if (w.auto) { if (b.burst <= 0) b.burst = spray === 99 ? 99 : Math.round(this.rnd(spray * 0.6, spray * 1.3)); c.fire = true; if (n - p.shotAt < 0.001 + dt) b.burst--; if (b.burst <= 0) { b.pauseUntil = n + this.rnd(0.22, 0.42) * s.pause; c.fire = false; } }
    else if (!p.trig && p.bloom < w.fire * (dist > 800 ? 0.35 : dist > 350 ? 0.8 : 1.8) + 1) c.fire = true;
  }
  gauss() { return (this.rnd() + this.rnd() + this.rnd() - 1.5) * 2; }
  turn(p, b, yaw, pitch, dt, w) { const ey = angDiff(yaw, p.yaw), ep = pitch - p.pitch, k = w * w, d = 2 * w * 0.82; b.vyaw += (ey * k - b.vyaw * d) * dt; b.vpitch += (ep * k - b.vpitch * d) * dt; const mx = 7 + w * 0.5; b.vyaw = Math.max(-mx, Math.min(mx, b.vyaw)); p.yaw = angDiff(p.yaw + b.vyaw * dt, 0); p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch + b.vpitch * dt)); }
  safeStep(p, x, z) { const k = this.nav.nearest(p.x + x * 34, p.y, p.z + z * 34, 1); return k >= 0 && Math.hypot(this.nav.x[k] - p.x - x * 34, this.nav.z[k] - p.z - z * 34) < 26 && Math.abs(this.nav.y[k] - p.y) < 24; }

  // ---------- where to look when nobody is visible ----------
  look(p, b, dt, speed = 1) {
    const g = this.g, n = g.time, ey = p.y + eyeHeight(p), s = b.s; let to = null, w = s.w * 0.5 * speed;
    const m = b.defuseNow && p.defusing ? null : this.recent(p, 3.5); b.scan += dt;
    if (m && Math.hypot(m.x - p.x, m.z - p.z) < 1700) { to = { x: m.x, y: m.y + 56, z: m.z }; w = s.w * 0.75; }
    else if (b.lookAt) to = b.lookAt;
    else if (b.goal?.look && b.arrived) { const q = b.goal.look, a = Math.sin(b.scan * 0.7) * 0.09 + Math.sin(b.scan * 1.9 + 1) * 0.04, dx = q.x - p.x, dz = q.z - p.z; to = { x: p.x + dx * Math.cos(a) - dz * Math.sin(a), y: q.y, z: p.z + dx * Math.sin(a) + dz * Math.cos(a) }; }
    else if (b.path && b.pi < b.path.length) { let i = b.pi, left = 420, x = p.x, z = p.z, q = b.path[i]; while (i < b.path.length) { q = b.path[i]; const d = Math.hypot(q.x - x, q.z - z); if (d > left || i === b.path.length - 1) break; left -= d; x = q.x; z = q.z; i++; } to = { x: q.x, y: q.y + 60, z: q.z }; if (Math.hypot(to.x - p.x, to.z - p.z) < 60 && b.goal?.look) to = b.goal.look; }
    if (!to) { this.turn(p, b, p.yaw, 0, dt, 5); return; }
    const dx = to.x - p.x, dz = to.z - p.z, l = Math.hypot(dx, dz); if (l < 8) return; this.turn(p, b, Math.atan2(-dx, -dz), Math.max(-0.9, Math.min(0.9, Math.atan2(to.y - ey, Math.max(l, 40)))), dt, w);
  }

  // ---------- walking ----------
  setGoal(p, b, x, y, z, o = {}) { const q = b.goal; if (q && Math.hypot(q.x - x, q.z - z) < 20 && q.kind === o.kind) { Object.assign(q, o); return; } b.goal = { x, y, z, ...o }; b.path = null; b.arrived = 0; b.staged = false; }
  walk(p, b, dt) {
    const g = this.g, c = p.cmd, q = b.goal; if (!q) return; const d = Math.hypot(q.x - p.x, q.z - p.z), r = q.r || 22;
    if (d < r && Math.abs(q.y - p.y) < 60) { if (!b.arrived) b.arrived = g.time; if (q.stage) b.staged = true; const sp = Math.hypot(p.vx, p.vz); if (sp > 30) { const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw); c.f = -(p.vx * fx + p.vz * fz) / sp; c.s = -(p.vx * rx + p.vz * rz) / sp; } if (q.crouch) c.duck = true; if (q.hold && g.curW(p).zoom && !p.zoom && !p.rezoom && g.time > p.readyAt && p.reload <= 0) c.fire2 = !p.trig2; return; }
    if (b.arrived && d < r + 30) return; b.arrived = 0; this.moveTo(p, b, q, dt); if (q.quiet && this.g.time % 1 >= 0) c.walk = true;
  }
  moveTo(p, b, q, dt) {
    const g = this.g, n = g.time, c = p.cmd;
    if (!b.path || b.pathFor !== q && Math.hypot((b.pathX ?? 1e9) - q.x, (b.pathZ ?? 1e9) - q.z) > 60 || n > (b.rePath || 0)) { if (this.pathBudget <= 0) { if (!b.path) return; } else { this.pathBudget--; b.path = this.nav.path(p.x, p.y, p.z, q.x, q.y, q.z, this.fireCost()); b.pi = 0; b.pathFor = q; b.pathX = q.x; b.pathZ = q.z; b.rePath = n + this.rnd(5, 9); if (!b.path) { b.path = []; } } }
    let t = b.path[b.pi]; while (t && Math.hypot(t.x - p.x, t.z - p.z) < (b.pi === b.path.length - 1 ? 10 : 26)) { b.pi++; t = b.path[b.pi]; } if (!t) t = q;
    let dx = t.x - p.x, dz = t.z - p.z, l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    for (const o of g.players) { if (o === p || !o.alive || o.team !== p.team) continue; const ox = o.x - p.x, oz = o.z - p.z, od = Math.hypot(ox, oz); if (od < 52 && od > 0.1 && (ox * dx + oz * dz) / od > 0.5) { const side = (ox * dz - oz * dx) > 0 ? -1 : 1, k = 0.9 * (1 - od / 60); dx += dz * side * k; dz -= dx * side * k; } }
    l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; if (b.unstick > n) { const a = b.unDir, x = dx * Math.cos(a) - dz * Math.sin(a), z = dx * Math.sin(a) + dz * Math.cos(a); dx = x; dz = z; }
    const s = Math.sin(p.yaw), k = Math.cos(p.yaw); c.f = -dx * s - dz * k; c.s = dx * k - dz * s;
    if (n > b.sAt) { const fresh = n - b.sAt > 0.3, moved = Math.hypot(p.x - b.sx, p.z - b.sz); b.sAt = n + 0.45; b.sx = p.x; b.sz = p.z; if (!fresh && moved < 14) { b.stuckT++; if (b.stuckT === 1) c.jump = p.onGround; else if (b.stuckT >= 2) { b.unstick = n + 0.45; b.unDir = this.rnd(-2.2, 2.2); c.jump = this.rnd() < 0.4; b.rePath = 0; this.stuckCount = (this.stuckCount || 0) + 1; } } else b.stuckT = 0; }
  }
  fireCost() { const F = this.g.fires; if (!F.length) return null; const e = new Float32Array(this.nav.count); for (const f of F) for (let k = 0; k < e.length; k++) if (Math.hypot(this.nav.x[k] - f.x, this.nav.z[k] - f.z) < 165) e[k] = 14; return e; }

  // ---------- decisions ----------
  decide(p, b) {
    const g = this.g, n = g.time; b.plantNow = b.defuseNow = false; b.lookAt = null; if (g.phase !== 'live') { b.goal = null; return; }
    if (n - (p.inFire || -9) < 0.25) { const f = g.fires[0]; if (f) { const k = this.nav.around(p.x + (p.x - f.x), p.y, p.z + (p.z - f.z), 90); this.setGoal(p, b, this.nav.x[k], this.nav.y[k], this.nav.z[k], { kind: 'flee', r: 30 }); return; } }
    if (p.team === 'T') this.decideT(p, b); else this.decideCT(p, b);
    this.useful(p, b);
  }
  spot(p, b, h, kind, o = {}) { const k = h.node ?? (h.node = this.nav.nearest(h.p.x, h.p.y, h.p.z)); this.setGoal(p, b, this.nav.x[k], this.nav.y[k], this.nav.z[k], { kind, look: h.look, hold: true, ...o }); }
  decideT(p, b) {
    const g = this.g, n = g.time, P = this.plan, bomb = g.bomb;
    if (bomb?.planted) {
      if (bomb.defuser && n > (b.defuseAlarm || 1e9) || (bomb.defuser && Math.hypot(p.x - bomb.x, p.z - bomb.z) < 500)) { this.setGoal(p, b, bomb.x, bomb.y, bomb.z, { kind: 'hunt', r: 110, look: { x: bomb.x, y: bomb.y + 40, z: bomb.z } }); return; }
      if (bomb.left < 7 && g.alive('CT') > 0) { const s = this.g.map.spawns.T[2]; this.setGoal(p, b, s.x, 0, s.z, { kind: 'escape', r: 60 }); return; }
      if (!b.post) { const used = new Set(g.team('T').map(q => q.ai?.post).filter(Boolean)); b.post = POST[bomb.site].filter(h => !used.has(h)).sort((a, c) => Math.hypot(a.p.x - p.x, a.p.z - p.z) - Math.hypot(c.p.x - p.x, c.p.z - p.z))[0] || this.pick(POST[bomb.site]); } this.spot(p, b, b.post, 'post', { crouch: b.crouchHold }); return;
    }
    const c4 = g.items.find(i => i.id === 'c4'); if (c4) { const near = g.team('T').filter(q => q.alive && q.bot).sort((a, c) => Math.hypot(a.x - c4.x, a.z - c4.z) - Math.hypot(c.x - c4.x, c.z - c4.z))[0]; if (near === p) { this.setGoal(p, b, c4.x, c4.y, c4.z, { kind: 'bomb', r: 12 }); return; } }
    const R = ROUTE[b.route] || ROUTE.long; if (P.switched) { /* site changed mid-round */ }
    if (b.stageI < R.via.length && !P.go || P.rush && b.stageI < R.via.length) { const v = R.via[b.stageI]; if (Math.hypot(v[0] - p.x, v[2] - p.z) < 170) b.stageI++; else { this.setGoal(p, b, v[0] + ((p.id * 37) % 80) - 40, v[1], v[2] + ((p.id * 53) % 80) - 40, { kind: 'via' + b.stageI, r: 120 }); return; } }
    if (!P.go) { const k = this.stageNode(p, b, R.stage); this.setGoal(p, b, this.nav.x[k], this.nav.y[k], this.nav.z[k], { kind: 'stage', stage: true, look: V(R.look), r: 26 }); if (b.staged) this.execNade(p, b, P); return; }
    // ---------- take the site ----------
    if (p.inv[5]) {
      if (!b.plantSpot || b.plantSite !== P.site) { const z = g.map.sites[P.site], q = z.zone; b.plantSite = P.site; for (let i = 0; i < 30; i++) { const x = this.rnd(q[0] + 50, q[2] - 50), zz = this.rnd(q[1] + 50, q[3] - 50), k = this.nav.nearest(x, z.y, zz, 2); if (k >= 0 && this.nav.clear[k] >= 2 && this.nav.x[k] > q[0] + 20 && this.nav.x[k] < q[2] - 20 && this.nav.z[k] > q[1] + 20 && this.nav.z[k] < q[3] - 20 && Math.abs(this.nav.y[k] - z.y) < 24) { b.plantSpot = k; break; } } b.plantSpot ??= this.nav.nearest(z.center[0] + 120, z.y, z.center[2] + 90); }
      const k = b.plantSpot, wait = g.liveT - (P.wentAt || 0) < 3 && !P.rush; this.setGoal(p, b, this.nav.x[k], this.nav.y[k], this.nav.z[k], { kind: 'plant', r: 20, look: V(SMOKES[P.site][0]) }); b.plantNow = g.inSite(p) && !this.recent(p, 0.8); if (wait) b.nextThink = 0.2; if (b.plantNow && p.planting) this.radio(p, 'cover_me', 15); return;
    }
    if (!b.post) { const used = new Set(g.team('T').map(q => q.ai?.post).filter(Boolean)); b.post = this.pick(POST[P.site].slice(1).filter(h => !used.has(h))) || this.pick(POST[P.site]); } this.spot(p, b, b.post, 'take', { crouch: false });
  }
  stageNode(p, b, s) { if (b.stageN === undefined || b.stageFor !== s) { b.stageFor = s; b.stageN = this.nav.around(s[0], s[1], s[2], 85, this.g.rand); } return b.stageN; }
  decideCT(p, b) {
    const g = this.g, n = g.time, bomb = g.bomb;
    if (bomb?.planted) {
      const left = bomb.left, dist = Math.hypot(p.x - bomb.x, p.z - bomb.z), need = (p.kit ? 5 : 10) + Math.max(0, dist - 60) / 210; const alive = g.team('CT').filter(q => q.alive), foes = g.alive('T');
      if (need > left + 0.4 && !bomb.defuser) { const s = g.map.spawns.CT[2]; this.setGoal(p, b, dist < 1500 && Math.hypot(s.x - bomb.x, s.z - bomb.z) > 1200 ? s.x : (bomb.site === 'A' ? -1500 : 1500), 0, dist < 1500 ? s.z : -900, { kind: 'save', r: 80 }); return; }
      if (!b.rt) { b.rt = RETAKE[bomb.site].map(V).sort((a, c) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(c.x - p.x, c.z - p.z))[0]; b.rtN = this.nav.around(b.rt.x, b.rt.y, b.rt.z, 70, g.rand); }
      const ready = alive.filter(q => !q.bot || q.ai?.rtReady).length; if (!this.retakeGo && (ready >= alive.length || left < 24 || foes === 0)) { this.retakeGo = true; if (alive[0]) this.radio(alive[0], 'go'); }
      if (!this.retakeGo && dist > 500) { this.setGoal(p, b, this.nav.x[b.rtN], this.nav.y[b.rtN], this.nav.z[b.rtN], { kind: 'regroup', r: 30, look: { x: bomb.x, y: bomb.y + 50, z: bomb.z } }); b.rtReady = !!b.arrived; if (b.arrived && this.hasNade(p, 'flash') && this.rnd() < 0.25) this.startNade(p, b, 'flash', FLASHES[bomb.site][0]); return; }
      const who = bomb.defuser || alive.filter(q => q.bot).sort((a, c) => (Math.hypot(a.x - bomb.x, a.z - bomb.z) - (a.kit ? 300 : 0)) - (Math.hypot(c.x - bomb.x, c.z - bomb.z) - (c.kit ? 300 : 0)))[0];
      if (who === p) { this.setGoal(p, b, bomb.x, bomb.y, bomb.z, { kind: 'defuse', r: 40 }); b.defuseNow = !this.recent(p, left < need + 3 ? 0.1 : 1.4) || p.defusing > 0; if (p.defusing) this.radio(p, 'defusing', 20); return; }
      const cover = b.cover ??= this.nav.around(bomb.x, bomb.y, bomb.z, 330, g.rand); const m = this.recent(p, 6); this.setGoal(p, b, this.nav.x[cover], this.nav.y[cover], this.nav.z[cover], { kind: 'cover', r: 40, look: m ? { x: m.x, y: m.y + 56, z: m.z } : V(ROUTE[bomb.site === 'A' ? 'long' : 'tunnel'].stage) }); return;
    }
    // help the site under attack: mid rotates at once, the far site sends one player later
    if (this.alert && b.area !== this.alert) { const rank = g.team('CT').filter(q => q.alive && q.bot && q.ai.area !== this.alert).indexOf(p), since = n - this.alertAt; if (b.area === 'M' ? since > 1 : since > 3.5 && rank < 2) { b.area = this.alert; const used = new Set(g.team('CT').map(q => q.ai?.holdSpot).filter(Boolean)); b.holdSpot = this.freeSpot(HOLD[b.area], used); } }
    const m = this.recent(p, 2); if (!this.alert && !m && g.liveT > b.moveAt) { b.moveAt = g.liveT + this.rnd(18, 40); const used = new Set(g.team('CT').map(q => q.ai?.holdSpot).filter(Boolean)); b.holdSpot = this.freeSpot(HOLD[b.area], used); b.crouchHold = this.rnd() < 0.35; }
    this.spot(p, b, b.holdSpot, 'hold', { crouch: b.crouchHold, quiet: false });
  }

  // ---------- grenades ----------
  hasNade(p, ...ids) { return p.inv[4].find(x => ids.includes(x)); }
  execNade(p, b, P) { // smokes first, flash right before the push
    const g = this.g; if (b.nade || g.time - b.lastNade < 2.5 || this.rnd() > b.s.nade * 0.5) return; const staged = g.team('T').filter(q => q.ai?.staged && q.alive).length; if (staged < 2 && g.liveT < P.goAt - 5) return;
    if (this.hasNade(p, 'smoke') && P.smoked < 2 && g.liveT > P.goAt - 9) this.startNade(p, b, 'smoke', SMOKES[P.site][P.smoked++]); else if (this.hasNade(p, 'flash') && g.liveT > P.goAt - 3.5) this.startNade(p, b, 'flash', this.pick(FLASHES[P.site]));
  }
  useful(p, b) { // throw something at an enemy who is known but hidden
    const g = this.g, n = g.time; if (b.nade || b.target || n - b.lastNade < 7 || p.planting || p.defusing || !p.inv[4].length) return; const m = this.recent(p, 2.2); if (!m || m.seen) return; const d = Math.hypot(m.x - p.x, m.z - p.z); if (d < 330 || d > 1250 || this.rnd() > b.s.nade * 0.16) return;
    const id = this.hasNade(p, 'molotov', 'incendiary', 'he', 'flash'); if (!id) return; for (const q of g.players) if (q.alive && q.team === p.team && Math.hypot(q.x - m.x, q.z - m.z) < 260) return; this.startNade(p, b, id, [m.x, m.y + (id === 'flash' ? 110 : 0), m.z]);
  }
  startNade(p, b, id, to) { b.nade = { id, to: { x: to[0], y: to[1], z: to[2] }, i: 0, best: null, bd: Infinity, until: this.g.time + 3.6 }; b.lastNade = this.g.time; }
  throwing(p, b, dt) { // solves one throw angle per tick, then aims and releases. Returns true while busy.
    const g = this.g, N = b.nade, c = p.cmd, n = g.time; if (n > N.until || !p.inv[4].includes(N.id) && !p.nade) { b.nade = null; if (!p.nade) g.best(p); return false; }
    if (b.target && !p.nade) { b.nade = null; g.best(p); return false; }
    const sp = Math.hypot(p.vx, p.vz); if (sp > 12) { const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw); c.f = -(p.vx * fx + p.vz * fz) / sp; c.s = -(p.vx * rx + p.vz * rz) / sp; }
    const yaw = Math.atan2(-(N.to.x - p.x), -(N.to.z - p.z)); if (p.slot !== 4 || g.cur(p)?.id !== N.id) g.select(p, 4, false, N.id);
    if (N.i < 22) { for (let q = 0; q < 2 && N.i < 22; q++, N.i++) { const pitch = (-14 + N.i * 3.6) * RAD, e = this.simThrow(p, N, yaw, pitch); if (e < N.bd) { N.bd = e; N.best = pitch; } } this.turn(p, b, yaw, N.best ?? 0.2, dt, b.s.w * 0.7); return true; }
    if (N.bd > (N.id === 'flash' ? 260 : 150)) { b.nade = null; g.best(p); return false; }
    this.turn(p, b, yaw, N.best, dt, b.s.w * 0.8); const ok = Math.abs(angDiff(yaw, p.yaw)) < 0.02 && Math.abs(N.best - p.pitch) < 0.02;
    if (!p.nade) { c.fire = true; if (p.trig && n > p.readyAt) c.fire = !c.fire ? true : true; N.pin = n; } else c.fire = !(ok && sp < 30 && n - p.nade.t > 0.35);
    if (p.nade?.thrown) { if (N.id === 'flash') this.radio(p, 'flash_out', 5); else if (N.id === 'smoke') this.radio(p, 'smoke_out', 5); else this.radio(p, 'fire_in_the_hole', 5); b.lastNade = n; if (N.id === 'flash') b.avert = n + 1.6; }
    return true;
  }
  simThrow(p, N, yaw, pitch) {
    const g = this.g, old = [p.yaw, p.pitch, p.vx, p.vy, p.vz]; p.yaw = yaw; p.pitch = pitch; p.vx = p.vy = p.vz = 0; const v = g.throwVel(p, false), d = dirOf(yaw, pitch);[p.yaw, p.pitch, p.vx, p.vy, p.vz] = old;
    const s = { x: p.x + d.x * 16, y: p.y + eyeHeight(p) + d.y * 16, z: p.z + d.z * 16, ...v }; const fire = N.id === 'molotov' || N.id === 'incendiary', T = N.id === 'smoke' ? 3.6 : fire ? 2 : 1.55; for (let t = 0; t < T && !s.rest; t += 1 / 32) { if (Game.nadeStep(g.level, s, 1 / 32) && fire && s.floor) break; } return Math.hypot(s.x - N.to.x, (s.y - N.to.y) * (N.id === 'flash' ? 0.6 : 1.2), s.z - N.to.z);
  }

  // ---------- shopping ----------
  shop(p) {
    const g = this.g, T = p.team === 'T', mates = g.team(p.team), avg = mates.reduce((a, q) => a + q.money + (q.inv[1] ? 2600 : 0), 0) / mates.length, r = this.rnd(), buy = id => g.canAfford(p, id) && g.buy(p, id), first = g.round === 1 || g.round === g.half + 1, rifle = T ? 'ak47' : 'm4a4', full = T ? 3700 : 4000;
    if (first) { if (r < 0.55) buy('kevlar'); else if (r < 0.75) { buy('p250'); buy('flash'); buy('flash'); } else { if (!T) buy('kit'); buy('smoke'); buy('flash'); } return; }
    const last = g.score[T ? 'CT' : 'T'] === g.winRounds - 1 || g.round === g.half, lossNext = [1400, 1900, 2400, 2900, 3400][Math.min(4, g.lossStreak[p.team])];
    const awper = mates.some(q => q.inv[1]?.id === 'awp');
    if (p.inv[1] && ['ak47', 'm4a4', 'awp'].includes(p.inv[1].id) || avg >= full || last) {
      if (!p.inv[1] || !['ak47', 'm4a4', 'awp'].includes(p.inv[1].id)) { if (!awper && p.money >= 5900 && r < 0.6) buy('awp'); else if (p.money >= (T ? 3350 : 3550)) buy(rifle); else if (p.money >= 2450) buy(T ? 'galil' : 'famas'); else if (p.money >= 1700) buy(r < 0.5 ? (T ? 'mac10' : 'mp9') : 'nova'); else buy('deagle'); }
      if (!buy('helmet')) buy('kevlar'); if (!T && p.money > 900) buy('kit'); const list = r < 0.5 ? ['smoke', 'flash', T ? 'molotov' : 'incendiary', 'flash', 'he'] : ['flash', 'he', 'smoke', 'flash', T ? 'molotov' : 'incendiary']; for (const id of list) buy(id); return;
    }
    if (p.money + lossNext >= full + 400 && p.money < full - 600 && r < 0.6) { if (p.money > 2600) { buy('p250'); buy('flash'); } return; } // save for next round
    if (p.money >= 2300) { buy('kevlar'); buy(r < 0.4 ? (T ? 'mac10' : 'mp9') : r < 0.6 ? 'ssg08' : (T ? 'galil' : 'famas')) || buy(T ? 'mac10' : 'mp9'); buy('flash'); } else if (p.money >= 1400) { buy('kevlar'); buy(r < 0.5 ? 'deagle' : 'p250'); } else if (p.money > 700 && r < 0.4) buy('p250');
  }
}
