// Match simulation: players, shooting, damage, grenades, bomb, rounds and economy. No rendering code, runs in Node too.
// The client reads `events` after every step and turns them into sound, particles and HUD messages.
import { Trace, PLAYER, SHOT, SIGHT, NADE } from './level.js';
import { WEAPONS, GEAR, ECON, RULES, inaccuracy } from './weapons-data.js';
import { movePlayer, nudge, eyeHeight } from './move.js';
import { rayPlayer } from './hitbox.js';
import { zoneOf } from './nav.js';
import { SURF } from './surfaces.js';

const GROUP_MUL = { head: 4, chest: 1, arm: 1, stomach: 1.25, leg: 0.75 };
const NAMES = { T: ['Viktor', 'Dusan', 'Karim', 'Mateo', 'Yuri', 'Rafiq', 'Andrei', 'Luca'], CT: ['Hayes', 'Novak', 'Brandt', 'Okoye', 'Lindqvist', 'Moreau', 'Tanaka', 'Silva'] };
export const SMOKE_N = 18, SMOKE_CELL = 18, SMOKE_TIME = 18;
const t = new Trace(), t2 = new Trace(), hitOut = { group: '' };
export const dirOf = (yaw, pitch, o = {}) => { const c = Math.cos(pitch); o.x = -Math.sin(yaw) * c; o.y = Math.sin(pitch); o.z = -Math.cos(yaw) * c; return o; };
export const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

export class Game {
  constructor(map, { human = null, humanName = 'You', winRounds = 7, rand = Math.random, perTeam = 5 } = {}) {
    Object.assign(this, { map, level: map.level, rand, winRounds, half: winRounds - 1, time: 0, round: 0, phase: 'freeze', phaseT: 0, score: { T: 0, CT: 0 }, lossStreak: { T: 0, CT: 0 }, events: [], nades: [], smokes: [], fires: [], items: [], bomb: null, players: [], history: [] });
    let id = 0; const pools = { T: [...NAMES.T], CT: [...NAMES.CT] };
    for (const team of ['T', 'CT']) for (let i = 0; i < perTeam; i++) {
      const isHuman = human === team && i === 0, pool = pools[team];
      this.players.push({ id: id++, index: i, name: isHuman ? humanName : pool.splice((rand() * pool.length) | 0, 1)[0], team, bot: !isHuman, money: ECON.start, stats: { k: 0, d: 0, a: 0, dmg: 0, mvp: 0, hs: 0 }, x: 0, y: 0, z: 0, hp: 0, alive: false, cmd: { f: 0, s: 0, jump: false, duck: false, walk: false, fire: false, fire2: false, reload: false, use: false }, inv: { 1: null, 2: null, 3: null, 4: [], 5: null }, armor: 0, helmet: false, kit: false });
    }
    this.human = this.players.find(p => !p.bot) || null;
    this.startRound();
  }
  emit(type, o = {}) { o.type = type; this.events.push(o); }
  team(t) { return this.players.filter(p => p.team === t); }
  alive(t) { let n = 0; for (const p of this.players) if (p.team === t && p.alive) n++; return n; }
  get live() { return this.phase === 'live' || this.phase === 'end'; }

  // ---------- rounds ----------
  startRound() {
    this.round++; this.phase = 'freeze'; this.phaseT = RULES.freeze; this.roundTime = RULES.round; this.nades = []; this.smokes = []; this.fires = []; this.items = []; this.bomb = null; this.liveT = 0; this.result = null; this.planterId = -1;
    for (const team of ['T', 'CT']) {
      const sp = this.map.spawns[team].slice(0, 5 + 3), list = this.team(team), order = sp.map((_, i) => i).sort(() => this.rand() - 0.5);
      list.forEach((p, i) => this.spawn(p, sp[order[i]]));
      if (team === 'T') { const c = list[(this.rand() * list.length) | 0]; c.inv[5] = { id: 'c4' }; this.emit('bomb_given', { p: c }); }
    }
    this.emit('round_start', { round: this.round }); this.onRound?.();
  }
  spawn(p, s) {
    const died = !p.alive, inv = p.inv;
    Object.assign(p, { x: s.x, y: s.y, z: s.z, vx: 0, vy: 0, vz: 0, yaw: s.yaw, pitch: 0, duck: 0, onGround: true, surf: 'floor_dirt', hp: 100, alive: true, walking: false, tag: 0, tired: 0, landT: 0, stepUp: 0, stepDist: 0, bloom: 0, spray: 0, sprayTop: 0, rx: 0, ry: 0, kickT: 0, punch: 0, punchV: 0, blind: 0, blindMax: 0, zoom: 0, reload: 0, reloadLen: 0, shotAt: -9, readyAt: 0, trig: true, trig2: true, useHeld: false, nade: null, planting: 0, defusing: 0, dmgBy: {}, hitT: -9, seenAt: -9, zone: '', burnT: 0, action: null, jumpHeld: false, boughtThis: {}, lastSlot: 2, roundKills: 0, rezoom: 0 });
    if (died || !inv[2]) { p.inv = { 1: null, 2: this.mk(p.team === 'T' ? 'glock' : 'usp'), 3: { id: 'knife' }, 4: [], 5: null }; p.armor = 0; p.helmet = false; p.kit = false; }
    else { for (const k of [1, 2]) if (inv[k]) { const w = WEAPONS[inv[k].id]; inv[k].clip = w.clip; inv[k].reserve = w.reserve; } inv[5] = null; }
    this.select(p, p.inv[1] ? 1 : 2, true);
  }
  mk(id) { const w = WEAPONS[id]; return { id, clip: w.clip || 0, reserve: w.reserve || 0 }; }

  endRound(winner, reason) {
    if (this.phase === 'end' || this.phase === 'over') return;
    const loser = winner === 'T' ? 'CT' : 'T'; this.phase = 'end'; this.phaseT = RULES.end; this.score[winner]++; this.result = { winner, reason };
    const win = reason === 'bomb' ? ECON.winBomb : reason === 'defuse' ? ECON.winDefuse : reason === 'time' ? ECON.winTime : ECON.winElim;
    const loss = ECON.loss[Math.min(4, this.lossStreak[loser])]; this.lossStreak[loser] = Math.min(4, this.lossStreak[loser] + 1); this.lossStreak[winner] = Math.max(0, this.lossStreak[winner] - 1);
    for (const p of this.players) { let m = p.team === winner ? win : loss; if (p.team === 'T' && winner === 'CT' && this.bomb?.planted) m += ECON.plantTeam; if (p.team === 'T' && loser === 'T' && reason === 'time' && p.alive) m = 0; this.pay(p, m); }
    let mvp = null; if (reason === 'bomb') mvp = this.players[this.planterId]; else if (reason === 'defuse') mvp = this.defuser; if (!mvp) for (const p of this.team(winner)) if (!mvp || p.roundKills > mvp.roundKills) mvp = p;
    if (mvp) mvp.stats.mvp++; this.history.push({ winner, reason }); this.emit('round_end', { winner, reason, mvp });
  }
  pay(p, m) { p.money = Math.min(ECON.max, p.money + m); }
  nextRound() {
    const s = this.score; if (s.T >= this.winRounds || s.CT >= this.winRounds) { this.phase = 'over'; this.emit('match_end', { winner: s.T > s.CT ? 'T' : 'CT' }); return; }
    if (this.round === this.half) { // switch sides
      for (const p of this.players) { p.team = p.team === 'T' ? 'CT' : 'T'; p.money = ECON.start; p.alive = false; p.inv = { 1: null, 2: null, 3: null, 4: [], 5: null }; }
      this.score = { T: s.CT, CT: s.T }; this.lossStreak = { T: 0, CT: 0 }; this.emit('half');
    } else if (this.round > this.half * 2 && this.round % 3 === 0 && s.T === s.CT) { /* overtime simply continues */ }
    this.startRound();
  }

  // ---------- shopping ----------
  canBuy(p) { return p.alive && (this.phase === 'freeze' || (this.phase === 'live' && this.liveT < RULES.buy)) && inBox(this.map.buy[p.team], p.x, p.z); }
  price(p, id) { if (id === 'helmet') return p.armor >= 100 && !p.helmet ? 350 : p.armor >= 100 ? 0 : 1000; return (GEAR[id] || WEAPONS[id]).price; }
  canAfford(p, id) { return this.blockReason(p, id) === null; }
  blockReason(p, id) {
    const g = GEAR[id], w = WEAPONS[id], team = (g || w).team; if (team && team !== p.team) return 'team'; if (p.money < this.price(p, id)) return 'money';
    if (id === 'kevlar' && p.armor >= 100) return 'owned'; if (id === 'helmet' && p.armor >= 100 && p.helmet) return 'owned'; if (id === 'kit' && p.kit) return 'owned';
    if (w && w.nade) { if (p.inv[4].length >= RULES.maxNades) return 'full'; if (p.inv[4].filter(n => n === id).length >= w.max) return 'owned'; } else if (w && p.inv[w.slot]?.id === id) return 'owned';
    return null;
  }
  buy(p, id) {
    if (!this.canBuy(p) || this.blockReason(p, id)) { this.emit('buy_fail', { p, id }); return false; }
    p.money -= this.price(p, id); const w = WEAPONS[id];
    if (id === 'kevlar') p.armor = 100; else if (id === 'helmet') { p.armor = 100; p.helmet = true; } else if (id === 'kit') p.kit = true; else if (w.nade) p.inv[4].push(id);
    else { if (p.inv[w.slot]) this.drop(p, w.slot, true); p.inv[w.slot] = this.mk(id); this.select(p, w.slot); }
    this.emit('buy', { p, id }); return true;
  }

  // ---------- inventory ----------
  cur(p) { const s = p.slot; return s === 4 ? (p.inv[4].length ? { id: p.inv[4][Math.min(p.nadeIndex, p.inv[4].length - 1)] } : null) : p.inv[s]; }
  curW(p) { const c = this.cur(p); return c ? WEAPONS[c.id] : WEAPONS.knife; }
  select(p, slot, instant = false, nadeId = null) {
    if (slot === 4) { if (!p.inv[4].length) return; const i = nadeId ? p.inv[4].indexOf(nadeId) : p.slot === 4 ? (p.nadeIndex + 1) % p.inv[4].length : 0; if (i < 0) return; if (p.slot === 4 && p.nadeIndex === i && p.inv[4].length === 1) return; p.nadeIndex = i; }
    else if (!p.inv[slot] || p.slot === slot && !instant) return;
    if (p.slot && p.slot !== slot) p.lastSlot = p.slot;
    p.slot = slot; p.reload = 0; p.zoom = 0; p.rezoom = 0; p.nade = null; p.planting = 0; p.spray = 0; p.readyAt = this.time + (instant ? 0.2 : this.curW(p).draw); p.trig = true; this.emit('draw', { p, id: this.cur(p).id });
  }
  best(p) { this.select(p, p.inv[1] ? 1 : p.inv[2] ? 2 : 3); }
  drop(p, slot, quiet = false) {
    const it = slot === 4 ? null : p.inv[slot]; if (!it || slot === 3) return; p.inv[slot] = null; const d = dirOf(p.yaw, 0.25);
    this.items.push({ ...it, x: p.x + d.x * 14, y: p.y + 48 - 14 * p.duck, z: p.z + d.z * 14, vx: p.vx + d.x * (quiet ? 60 : 210), vy: 110, vz: p.vz + d.z * (quiet ? 60 : 210), yaw: p.yaw + Math.PI / 2, spin: this.rand() * 4 - 2, rest: false, by: p.id, at: this.time, key: this.nextKey = (this.nextKey || 0) + 1 });
    if (it.id === 'c4') this.emit('bomb_dropped', { p, x: p.x, y: p.y, z: p.z }); else if (!quiet) this.emit('drop', { p, id: it.id });
    if (p.slot === slot && p.alive) this.best(p);
  }
  pickup(p, it, swap) {
    const w = WEAPONS[it.id], s = w.slot; if (it.id === 'c4' && p.team !== 'T') return false; if (p.inv[s]) { if (!swap || s === 5) return false; this.drop(p, s, true); }
    p.inv[s] = it.id === 'c4' ? { id: 'c4' } : { id: it.id, clip: it.clip, reserve: it.reserve }; this.items.splice(this.items.indexOf(it), 1); this.emit(it.id === 'c4' ? 'bomb_picked' : 'pickup', { p, id: it.id }); if (s < 3 && (swap || s === 1 && p.slot !== 1 || p.slot === 3)) this.select(p, s); return true;
  }

  // ---------- main step ----------
  step(dt) {
    this.time += dt; if (this.phase === 'over') return;
    if (this.phase === 'freeze') { const a = Math.ceil(this.phaseT); this.phaseT -= dt; if (Math.ceil(this.phaseT) !== a && this.phaseT > 0 && this.phaseT < 3) this.emit('tick'); if (this.phaseT <= 0) { this.phase = 'live'; this.emit('round_live'); } }
    else if (this.phase === 'live') { this.liveT += dt; if (!this.bomb?.planted) { const a = this.roundTime; this.roundTime -= dt; if (a > 10 && this.roundTime <= 10) this.emit('ten_seconds'); if (this.roundTime <= 0) { this.roundTime = 0; this.endRound('CT', 'time'); } } }
    else if (this.phase === 'end') { this.phaseT -= dt; if (this.phaseT <= 0) { this.nextRound(); return; } }
    for (const p of this.players) if (p.alive) this.stepPlayer(p, dt);
    this.separate(); this.stepItems(dt); this.stepNades(dt); this.stepSmokes(); this.stepFires(dt); this.stepBomb(dt);
    if (this.phase === 'live') { if (!this.alive('T') && !this.bomb?.planted) this.endRound('CT', 'elim'); else if (!this.alive('CT')) this.endRound('T', 'elim'); }
  }

  stepPlayer(p, dt) {
    const c = p.cmd, w = this.curW(p), frozen = this.phase === 'freeze' || p.planting > 0 || p.defusing > 0;
    const max = p.zoom && w.speedZoom ? w.speedZoom : w.speed; p.jumped = false;
    const land = movePlayer(this.level, p, p.planting > 0 || p.defusing > 0 ? { f: 0, s: 0, duck: true } : c, dt, max, frozen);
    if (p.jumped) this.emit('jump', { p });
    if (land) { this.emit('land', { p, v: land, surf: surfType(p.surf) }); if (land > 600) this.damage(p, null, (land - 580) * 0.225, 'leg', 'fall', null); if (!p.alive) return; }
    const sp = Math.hypot(p.vx, p.vz); if (p.onGround && sp > 20) { p.stepDist += sp * dt; if (p.stepDist > 78) { p.stepDist = 0; if (sp > 138 && p.duck < 0.5) { p.noiseAt = this.time; this.emit('step', { p, surf: surfType(p.surf) }); } } }
    p.zone = zoneOf(this.map, p.x, p.z) || p.zone;
    p.blind = Math.max(0, p.blind - dt); p.punchV += (-p.punch * 190 - p.punchV * 22) * dt; p.punch += p.punchV * dt;

    // recoil and accuracy recovery
    if (w.dmg) p.bloom *= Math.exp(-2.3 * dt / w.recover); else p.bloom = 0;
    const idle = this.time - p.shotAt; if (w.recoil && idle > w.cycle * 1.15) p.spray = Math.max(0, p.spray - dt * Math.max(4, p.sprayTop) / 0.42);
    let tx = 0, ty = 0; if (w.recoil && p.spray > 0) { const R = w.recoil, i = Math.min(R.length - 1, p.spray), a = Math.floor(i), f = i - a, b = Math.min(R.length - 1, a + 1); tx = R[a][0] + (R[b][0] - R[a][0]) * f; ty = R[a][1] + (R[b][1] - R[a][1]) * f; }
    const k = 1 - Math.exp(-dt * 26); p.rx += (tx - p.rx) * k; p.ry += (ty - p.ry) * k;

    this.stepUse(p, dt); if (this.phase === 'freeze') { p.trig = c.fire; p.trig2 = c.fire2; if (c.reload) this.tryReload(p); this.stepReload(p, dt); return; }
    this.stepReload(p, dt); this.stepTrigger(p, dt);
  }
  tryReload(p) { const w = this.curW(p), g = this.cur(p); if (!w.clip || p.reload > 0 || g.clip >= w.clip || g.reserve <= 0 || this.time < p.readyAt - 0.05) return; p.zoom = 0; p.rezoom = 0; p.reloadLen = p.reload = w.reload; p.reloadEmpty = g.clip === 0; this.emit('reload', { p, id: w.id, len: w.reload, empty: g.clip === 0, shells: !!w.shells }); }
  stepReload(p, dt) {
    if (p.reload <= 0) return; p.reload -= dt; if (p.reload > 0) return;
    const w = this.curW(p), g = this.cur(p); if (!w.clip) return;
    if (w.shells) { g.clip++; g.reserve--; if (g.clip < w.clip && g.reserve > 0 && !p.cmd.fire) { p.reload = p.reloadLen; this.emit('reload', { p, id: w.id, len: w.reload, shells: true, next: true }); } else { p.reload = 0; p.readyAt = this.time + 0.35; this.emit('reload_end', { p, id: w.id }); } return; }
    const n = Math.min(w.clip - g.clip, g.reserve); g.clip += n; g.reserve -= n; p.reload = 0; p.spray = 0;
  }

  stepTrigger(p, dt) {
    const c = p.cmd, w = this.curW(p), g = this.cur(p), now = this.time, press = c.fire && !p.trig, press2 = c.fire2 && !p.trig2; p.trig = c.fire; p.trig2 = c.fire2;
    if (!g) { this.best(p); return; }
    if (p.rezoom && now >= p.rezoom) { p.zoom = p.rezoomTo; p.rezoom = 0; this.emit('zoom', { p }); }
    if (w.nade) { // pin pulled while held, thrown on release
      if (!p.nade && (c.fire || c.fire2) && now >= p.readyAt) { p.nade = { lob: !!c.fire2 && !c.fire, t: now }; this.emit('nade_pin', { p }); }
      else if (p.nade && !p.nade.thrown && !c.fire && !c.fire2 && now - p.nade.t > 0.22) { p.nade.thrown = now; this.emit('nade_throw', { p, id: w.id, lob: p.nade.lob }); }
      else if (p.nade?.thrown && now - p.nade.thrown > 0.1) this.throwNade(p, w.id, p.nade.lob);
      return;
    }
    if (w.slot === 5) { if (c.fire) this.tryPlant(p, dt); else if (!c.use) this.stopPlant(p); return; }
    if (w.slot === 3) { if ((c.fire || c.fire2) && now >= p.readyAt) this.stab(p, !c.fire); return; }
    if (w.zoom && press2 && now >= p.readyAt - 0.1 && p.reload <= 0) { p.zoom = (p.zoom + 1) % 3; p.rezoom = 0; this.emit('zoom', { p }); }
    if (c.reload) this.tryReload(p);
    if (!(w.auto ? c.fire : press) || now < p.readyAt || now - p.shotAt < w.cycle - 0.002) { if (press && g.clip === 0 && g.reserve === 0) this.emit('dry', { p }); return; }
    if (g.clip <= 0) { if (press) this.emit('dry', { p }); this.tryReload(p); return; }
    if (p.reload > 0) { if (!w.shells) return; p.reload = 0; }
    g.clip--; this.shoot(p, w); if (w.bolt && p.zoom) { p.rezoomTo = p.zoom; p.zoom = 0; p.rezoom = g.clip > 0 ? now + w.cycle * 0.93 : 0; }
    if (g.clip === 0 && g.reserve > 0) p.autoReload = now + Math.min(0.5, w.cycle + 0.1);
  }

  // ---------- shooting ----------
  shoot(p, w) {
    const now = this.time, inac = inaccuracy(p, w, p.zoom > 0), ey = p.y + eyeHeight(p); p.shotAt = now; p.noiseAt = now; p.loudAt = w.silenced ? p.loudAt : now;
    const yaw = p.yaw - p.rx, pitch = p.pitch + p.ry + p.punch, fx = -Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch), rx = Math.cos(yaw), rz = -Math.sin(yaw), ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
    this.emit('fire', { p, id: w.id, silenced: !!w.silenced, zoom: p.zoom });
    const ring = Math.sqrt(this.rand()) * (w.pellets ? inac - w.spread / 1000 : inac), ang = this.rand() * 6.2832;
    for (let i = 0; i < (w.pellets || 1); i++) {
      let a = Math.cos(ang) * ring, b = Math.sin(ang) * ring; if (w.pellets) { const r = Math.sqrt(this.rand()) * w.spread / 1000, q = this.rand() * 6.2832; a += Math.cos(q) * r; b += Math.sin(q) * r; }
      let dx = fx + rx * a + ux * b, dy = fy + uy * b, dz = fz + rz * a + uz * b; const l = Math.hypot(dx, dy, dz); this.bullet(p, w, p.x, ey, p.z, dx / l, dy / l, dz / l, i);
    }
    p.bloom += w.fire; p.spray = Math.min(w.recoil.length - 1, p.spray + 1); p.sprayTop = p.spray; p.kickT = now;
  }
  bullet(p, w, x, y, z, dx, dy, dz, n) {
    let dmg = w.dmg, left = w.rangeMax || 8192, dist = 0, power = w.pen, walls = 0; const sx = x, sy = y, sz = z;
    for (let hop = 0; hop < 4; hop++) {
      this.level.trace(t, x, y, z, x + dx * left, y + dy * left, z + dz * left, 0, 0, 0, SHOT);
      const wall = t.fraction * left, br = t.brush, nx = t.nx, ny = t.ny, nz = t.nz; let best = wall, who = null, grp = '';
      for (const q of this.players) { if (!q.alive || q === p || q.team === p.team) continue; const d = rayPlayer(q, x, y, z, dx, dy, dz, best, hitOut); if (d < best) { best = d; who = q; grp = hitOut.group; } }
      if (who) {
        const hx = x + dx * best, hy = y + dy * best, hz = z + dz * best, dm = dmg * Math.pow(w.range, (dist + best) / 500) * GROUP_MUL[grp];
        this.emit('tracer', { p, x0: sx, y0: sy, z0: sz, x1: hx, y1: hy, z1: hz, n, id: w.id }); this.emit('blood', { p: who, x: hx, y: hy, z: hz, dx, dy, dz, group: grp, helmet: who.helmet && who.armor > 0 });
        this.damage(who, p, dm, grp, w.id, { dx, dy, dz, walls, smoke: this.smokeBetween(sx, sy, sz, hx, hy, hz) > 40 }); return;
      }
      const hx = x + dx * wall, hy = y + dy * wall, hz = z + dz * wall;
      if (!br || t.fraction >= 1) { this.emit('tracer', { p, x0: sx, y0: sy, z0: sz, x1: hx, y1: hy, z1: hz, n, id: w.id }); return; }
      this.emit('impact', { x: hx, y: hy, z: hz, nx, ny, nz, surf: surfType(br.mat), p, n }); if (!hop) this.emit('tracer', { p, x0: sx, y0: sy, z0: sz, x1: hx, y1: hy, z1: hz, n, id: w.id });
      dist += wall; left -= wall; if (walls >= 2) return;
      const th = this.level.exitDistance(br, hx, hy, hz, dx, dy, dz), cost = th * br.pen; if (cost > power || th > 90) return;
      dmg *= Math.max(0.15, 1 - 0.18 - 0.62 * cost / w.pen); power -= cost; walls++; x = hx + dx * (th + 0.3); y = hy + dy * (th + 0.3); z = hz + dz * (th + 0.3); dist += th; left -= th;
      if (this.level.inside(x, y, z, SHOT)) return; this.emit('impact', { x, y, z, nx: dx, ny: dy, nz: dz, surf: surfType(br.mat), p, n, exit: true });
    }
  }
  stab(p, heavy) {
    const ey = p.y + eyeHeight(p), d = dirOf(p.yaw, p.pitch), reach = heavy ? 50 : 66; p.readyAt = this.time + (heavy ? 1 : 0.45); p.shotAt = this.time; this.emit('slash', { p, heavy });
    let best = reach, who = null, grp = ''; this.level.trace(t, p.x, ey, p.z, p.x + d.x * reach, ey + d.y * reach, p.z + d.z * reach, 0, 0, 0, SHOT); const wall = t.fraction * reach;
    for (const q of this.players) { if (!q.alive || q.team === p.team) continue; for (const o of [0, 0.16, -0.16, 0.3, -0.3]) { const e = dirOf(p.yaw + o, p.pitch), r = rayPlayer(q, p.x, ey, p.z, e.x, e.y, e.z, Math.min(best, wall + 6), hitOut); if (r < best) { best = r; who = q; grp = 'chest'; } } }
    if (who) { const back = Math.cos(angDiff(who.yaw, p.yaw)) > 0.5, dm = back ? (heavy ? 180 : 90) : heavy ? 65 : 40; this.emit('blood', { p: who, x: p.x + d.x * best, y: ey + d.y * best, z: p.z + d.z * best, dx: d.x, dy: d.y, dz: d.z, group: 'chest', knife: true }); this.damage(who, p, dm, grp, 'knife', { dx: d.x, dy: d.y, dz: d.z }); }
    else if (wall < reach) this.emit('impact', { x: t.x, y: t.y, z: t.z, nx: t.nx, ny: t.ny, nz: t.nz, surf: surfType(t.brush?.mat), p, knife: true });
  }

  damage(v, by, raw, group, id, info) {
    if (!v.alive || this.phase === 'freeze' || (by && by.team === v.team && by !== v)) return; const w = WEAPONS[id], ap = id === 'he' ? 0.57 : id === 'fire' || id === 'fall' ? 1 : id === 'bomb' ? 0.6 : id === 'knife' ? 0.85 : w ? w.ap : 1; let d = raw;
    if (v.armor > 0 && group !== 'leg' && (group !== 'head' || v.helmet) && ap < 1) { d = raw * ap; const a = (raw - d) * 0.5; if (a > v.armor) { d = raw - v.armor * 2; v.armor = 0; v.helmet = false; } else v.armor -= a; }
    d = Math.max(1, Math.floor(d)); const real = Math.min(d, v.hp); v.hp -= d; v.hitT = this.time; if (by && by !== v) { by.stats.dmg += real; v.dmgBy[by.id] = (v.dmgBy[by.id] || 0) + real; v.lastAttacker = by; v.hitFrom = { x: by.x, y: by.y + 50, z: by.z, t: this.time }; }
    if (id !== 'fire' && id !== 'fall') { v.tag = Math.min(1, v.tag + 0.75); v.punchV += (group === 'head' ? (v.helmet ? 0.9 : 2.2) : v.armor > 0 ? 0.25 : 0.9) * (0.8 + this.rand() * 0.4); }
    if (info) { const f = Math.min(90, d * 1.1); v.vx += info.dx * f * 0.5; v.vz += info.dz * f * 0.5; }
    this.emit('hurt', { p: v, by, dmg: d, group, id, x: info?.ox ?? by?.x, z: info?.oz ?? by?.z }); if (v.hp <= 0) this.kill(v, by, group, id, info);
  }
  kill(v, by, group, id, info) {
    v.hp = 0; v.alive = false; v.stats.d++; v.diedAt = this.time; v.zoom = 0; this.stopPlant(v); if (v.defusing) { v.defusing = 0; this.emit('defuse_stop', { p: v }); }
    let assist = null, most = 40; for (const [k, d] of Object.entries(v.dmgBy)) { const q = this.players[+k]; if (q !== by && q.team !== v.team && d >= most) { most = d; assist = q; } } if (assist) assist.stats.a++;
    if (by && by !== v) { by.stats.k++; by.roundKills++; if (group === 'head') by.stats.hs++; this.pay(by, WEAPONS[id]?.award ?? 300); } else if (by === v) v.stats.k = Math.max(0, v.stats.k - 1);
    const held = this.cur(v)?.id; this.emit('kill', { v, by, group, id, hs: group === 'head', wall: info?.walls > 0, smoke: !!info?.smoke, blind: by ? by.blind > 0.6 : false, assist, dx: info?.dx || 0, dy: info?.dy || 0, dz: info?.dz || 0, dmg: info?.force || 1, held });
    if (v.inv[5]) this.drop(v, 5, true); if (v.inv[1]) this.drop(v, 1, true); else if (v.inv[2] && !['glock', 'usp'].includes(v.inv[2].id)) this.drop(v, 2, true);
    if (v.nade && !v.nade.thrown && v.inv[4].length) { /* pin was pulled: it falls at the feet */ const g = v.inv[4][v.nadeIndex]; v.pitch = -1.2; if (g) this.throwNade(v, g, true); }
    v.inv[4] = []; v.nade = null;
  }

  // ---------- grenades ----------
  throwVel(p, lob, o = {}) { const pitch = Math.max(-1.5, p.pitch) * (80 / 90) + 10 * Math.PI / 180, sp = lob ? 300 : 675, d = dirOf(p.yaw, pitch); o.vx = d.x * sp + p.vx * 1.1; o.vy = d.y * sp + Math.max(0, p.vy) * 0.6; o.vz = d.z * sp + p.vz * 1.1; return o; }
  throwNade(p, id, lob) {
    const i = p.inv[4].indexOf(id); if (i >= 0) p.inv[4].splice(i, 1); const v = this.throwVel(p, lob), d = dirOf(p.yaw, p.pitch), ey = p.y + eyeHeight(p); this.level.trace(t, p.x, ey, p.z, p.x + d.x * 18, ey + d.y * 18 - 2, p.z + d.z * 18, 2, 2, 2, NADE);
    this.nades.push({ id, by: p, team: p.team, x: t.x, y: t.y, z: t.z, ...v, born: this.time, bounces: 0, rest: false, key: this.nextKey = (this.nextKey || 0) + 1 }); this.emit('nade_out', { p, id }); p.nade = null; p.nadeIndex = 0;
    if (p.alive) { p.readyAt = this.time + 0.3; p.slot = 0; if (p.lastSlot && p.lastSlot !== 4 && p.inv[p.lastSlot]) this.select(p, p.lastSlot); else this.best(p); }
  }
  // One physics step, shared by real grenades and the bots' aim solver. Returns true on a bounce.
  static nadeStep(L, g, dt) {
    g.vy -= 320 * dt; L.trace(t, g.x, g.y, g.z, g.x + g.vx * dt, g.y + g.vy * dt, g.z + g.vz * dt, 2, 2, 2, NADE); g.x = t.x; g.y = t.y; g.z = t.z; if (t.fraction >= 1) return false;
    const b = (g.vx * t.nx + g.vy * t.ny + g.vz * t.nz) * 1.9; g.vx = (g.vx - t.nx * b) * 0.45; g.vy = (g.vy - t.ny * b) * 0.45; g.vz = (g.vz - t.nz * b) * 0.45; g.floor = t.ny > 0.7; if (g.floor && g.vx * g.vx + g.vy * g.vy + g.vz * g.vz < 700) { g.vx = g.vy = g.vz = 0; g.rest = true; } return true;
  }
  stepNades(dt) {
    for (let i = this.nades.length - 1; i >= 0; i--) {
      const g = this.nades[i], age = this.time - g.born, px = g.x, py = g.y, pz = g.z; if (!g.rest && Game.nadeStep(this.level, g, dt)) { g.bounces++; this.emit('nade_bounce', { x: g.x, y: g.y, z: g.z, id: g.id }); }
      const fire = g.id === 'molotov' || g.id === 'incendiary'; let pop = false;
      if (fire) { for (const s of this.smokes) if (this.smokeDensity(s, g.x, g.y, g.z) > 0) { g.fizz = true; pop = true; } if ((g.bounces && g.floor) || age > 2) pop = true; } else if (g.id === 'smoke') pop = (age > 1.4 && (g.rest || Math.hypot(g.vx, g.vy, g.vz) < 20)) || age > 4; else pop = age > 1.55;
      if (!pop) continue; this.nades.splice(i, 1);
      if (g.id === 'he') this.explode(g); else if (g.id === 'flash') this.flashbang(g); else if (g.id === 'smoke') this.addSmoke(g); else if (!g.fizz) this.addFire(g); else this.emit('nade_bounce', { x: g.x, y: g.y, z: g.z, id: g.id });
    }
  }
  explode(g) {
    this.emit('he', { x: g.x, y: g.y, z: g.z }); for (const s of this.smokes) if (Math.hypot(s.x - g.x, s.y - g.y, s.z - g.z) < 260) s.holes.push({ x: g.x, y: g.y, z: g.z, t: this.time });
    for (const p of this.players) { if (!p.alive || (p.team === g.team && p !== g.by)) continue; const dx = p.x - g.x, dy = p.y + 40 - g.y, dz = p.z - g.z, d = Math.hypot(dx, dy, dz); if (d > 384) continue; if (!this.level.clear(g.x, g.y + 4, g.z, p.x, p.y + 40, p.z, SHOT) && !this.level.clear(g.x, g.y + 4, g.z, p.x, p.y + 62 - 18 * p.duck, p.z, SHOT)) continue; this.damage(p, g.by, 105 * Math.exp(-d * d / 26000), 'chest', 'he', { dx: dx / d, dy: dy / d, dz: dz / d, ox: g.x, oz: g.z, force: 2.2 }); }
  }
  flashbang(g) {
    this.emit('flashbang', { x: g.x, y: g.y, z: g.z });
    for (const p of this.players) { if (!p.alive) continue; const ey = p.y + eyeHeight(p), dx = g.x - p.x, dy = g.y - ey, dz = g.z - p.z, d = Math.hypot(dx, dy, dz); if (d > 2000 || !this.level.clear(g.x, g.y, g.z, p.x, ey, p.z, SIGHT) || this.smokeBetween(g.x, g.y, g.z, p.x, ey, p.z) > 50) continue; const f = dirOf(p.yaw, p.pitch), c = (dx * f.x + dy * f.y + dz * f.z) / d, s = (c > 0.55 ? 1 : c > 0.1 ? 0.72 : c > -0.4 ? 0.32 : 0.14) * Math.pow(Math.max(0, 1 - d / 2100), 0.7), len = s * 4.4; if (len < 0.25) continue; if (len > p.blind) { p.blind = len; p.blindMax = len; } p.flashedBy = g.by; this.emit('blinded', { p, by: g.by, len }); }
  }
  addSmoke(g) {
    const N = SMOKE_N, s = { x: g.x, y: g.y + 8, z: g.z, at: this.time, born: new Float32Array(N * N * N).fill(-1), front: [], count: 0, holes: [], key: g.key, max: 1750 }, c = (N >> 1) * (N * N + N + 1); s.born[c] = this.time; s.front.push([0, c]); this.smokes.push(s); this.emit('smoke', { smoke: s, x: g.x, y: g.y, z: g.z });
    for (const f of this.fires) if (Math.hypot(f.x - g.x, f.z - g.z) < 170 && Math.abs(f.y - g.y) < 80) f.until = Math.min(f.until, this.time + 0.3);
  }
  // Smoke floods outward cell by cell, so it fills rooms and stops at walls.
  stepSmokes() {
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const s = this.smokes[i]; if (this.time - s.at > SMOKE_TIME) { this.smokes.splice(i, 1); this.emit('smoke_end', { key: s.key }); continue; } if (!s.front.length || s.count >= s.max) continue;
      const N = SMOKE_N, C = SMOKE_CELL, h = N >> 1, budget = this.time - s.at < 0.25 ? 90 : 45;
      for (let q = 0; q < budget && s.front.length && s.count < s.max; q++) {
        let b = 0; for (let k = 1; k < s.front.length; k++) if (s.front[k][0] < s.front[b][0]) b = k; const cell = s.front[b][1]; s.front[b] = s.front[s.front.length - 1]; s.front.pop(); s.count++;
        const x = cell % N, y = ((cell / N) | 0) % N, z = (cell / (N * N)) | 0, wx = s.x + (x - h) * C, wy = s.y + (y - h) * C, wz = s.z + (z - h) * C;
        for (const [a, e, f] of N6) { const X = x + a, Y = y + e, Z = z + f; if (X < 0 || Y < 0 || Z < 0 || X >= N || Y >= N || Z >= N) continue; const m = Z * N * N + Y * N + X; if (s.born[m] >= 0) continue; if (!this.level.clear(wx, wy, wz, wx + a * C, wy + e * C, wz + f * C, NADE)) continue; s.born[m] = this.time; s.front.push([Math.hypot(X - h, (Y - h) * 1.25, Z - h) + this.rand() * 0.7, m]); }
      }
      if (s.count >= s.max) { for (const f of s.front) s.born[f[1]] = -1; s.front.length = 0; }
    }
  }
  smokeDensity(s, x, y, z) {
    const N = SMOKE_N, C = SMOKE_CELL, h = N >> 1, i = Math.round((x - s.x) / C) + h, j = Math.round((y - s.y) / C) + h, k = Math.round((z - s.z) / C) + h; if (i < 0 || j < 0 || k < 0 || i >= N || j >= N || k >= N) return 0; const b = s.born[k * N * N + j * N + i]; if (b < 0 || this.time - b < 0.12 || this.time - s.at > SMOKE_TIME - 1.5) return 0;
    for (const q of s.holes) if (this.time - q.t < 2.2 && Math.hypot(q.x - x, q.y - y, q.z - z) < 130) return 0; return 1;
  }
  // Length of the line that runs through smoke.
  smokeBetween(ax, ay, az, bx, by, bz) {
    if (!this.smokes.length) return 0; let sum = 0; const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 1;
    for (const s of this.smokes) { const u = Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.y - ay) * dy + (s.z - az) * dz) / (len * len))), px = ax + dx * u - s.x, py = ay + dy * u - s.y, pz = az + dz * u - s.z; if (px * px + py * py + pz * pz > 36000) continue; const a = Math.max(0, u * len - 190), b = Math.min(len, u * len + 190); for (let d = a; d < b; d += 12) if (this.smokeDensity(s, ax + dx * d / len, ay + dy * d / len, az + dz * d / len)) sum += 12; if (sum > 120) return sum; }
    return sum;
  }
  addFire(g) {
    const pts = [], L = this.level; L.trace(t, g.x, g.y + 6, g.z, g.x, g.y - 160, g.z, 0, 0, 0, PLAYER); const y0 = t.fraction < 1 ? t.y : g.y; pts.push({ x: g.x, y: y0, z: g.z, r: 0 });
    for (let k = 0; k < 90 && pts.length < 22; k++) { const b = pts[(this.rand() * pts.length) | 0], a = this.rand() * 6.283, x = b.x + Math.cos(a) * 34, z = b.z + Math.sin(a) * 34; if (Math.hypot(x - g.x, z - g.z) > 145 || pts.some(q => Math.hypot(q.x - x, q.z - z) < 24)) continue; if (!L.clear(b.x, b.y + 14, b.z, x, b.y + 14, z, NADE)) continue; L.trace(t, x, b.y + 14, z, x, b.y - 40, z, 0, 0, 0, PLAYER); if (t.fraction >= 1 || t.startSolid) continue; pts.push({ x, y: t.y, z, r: Math.hypot(x - g.x, z - g.z) }); }
    const f = { x: g.x, y: y0, z: g.z, by: g.by, team: g.team, pts, at: this.time, until: this.time + 7, key: g.key }; this.fires.push(f); this.emit('fire_start', { fire: f, x: f.x, y: f.y, z: f.z });
  }
  stepFires(dt) {
    for (let i = this.fires.length - 1; i >= 0; i--) { const f = this.fires[i]; if (this.time > f.until) { this.fires.splice(i, 1); this.emit('fire_end', { key: f.key }); continue; } const r = (this.time - f.at) * 130 + 20; for (const p of this.players) { if (!p.alive || (p.team === f.team && p !== f.by) || Math.hypot(p.x - f.x, p.z - f.z) > 180) continue; if (!f.pts.some(q => q.r < r && Math.hypot(q.x - p.x, q.z - p.z) < 30 && Math.abs(q.y - p.y) < 40)) continue; p.burnT += dt; p.inFire = this.time; if (p.burnT > 0.2) { p.burnT = 0; this.damage(p, f.by, 8, 'leg', 'fire', null); } } }
  }

  // ---------- items on the ground ----------
  stepItems(dt) {
    for (const it of [...this.items]) {
      if (!it.rest) { it.vy -= 800 * dt; this.level.trace(t, it.x, it.y, it.z, it.x + it.vx * dt, it.y + it.vy * dt, it.z + it.vz * dt, 4, 1.5, 4, PLAYER); it.x = t.x; it.y = t.y; it.z = t.z; it.yaw += it.spin * dt; if (t.fraction < 1) { if (t.ny > 0.7) { it.rest = true; it.vx = it.vy = it.vz = 0; this.emit('item_land', { x: it.x, y: it.y, z: it.z, id: it.id }); } else { it.vx *= -0.2; it.vz *= -0.2; } } if (it.y < -600) it.rest = true; }
      if (this.time - it.at < 0.6) continue;
      for (const p of this.players) { if (!p.alive || Math.hypot(p.x - it.x, p.z - it.z) > 34 || Math.abs(p.y - it.y) > 60) continue; if (it.by === p.id && this.time - it.at < 1.6) continue; if (this.pickup(p, it, false)) break; }
    }
  }

  // ---------- use key, bomb ----------
  stepUse(p, dt) {
    const use = p.cmd.use, b = this.bomb, press = use && !p.useHeld; p.useHeld = use; if (this.phase === 'freeze') return;
    if (p.autoReload && this.time > p.autoReload) { p.autoReload = 0; if (this.cur(p)?.clip === 0) this.tryReload(p); }
    if (b?.planted && p.team === 'CT' && this.phase === 'live' && !b.done) {
      const near = Math.hypot(b.x - p.x, b.z - p.z) < 62 && Math.abs(b.y - p.y) < 50, d = dirOf(p.yaw, p.pitch), ey = p.y + eyeHeight(p), dx = b.x - p.x, dy = b.y + 4 - ey, dz = b.z - p.z, look = (dx * d.x + dy * d.y + dz * d.z) / (Math.hypot(dx, dy, dz) || 1) > 0.72;
      if (use && near && (look || p.defusing) && (!b.defuser || b.defuser === p) && p.onGround) { if (!p.defusing) { b.defuser = p; p.defusing = 0.0001; p.reload = 0; p.zoom = 0; this.emit('defuse_start', { p }); } p.defusing += dt; if (p.defusing >= (p.kit ? RULES.defuseKit : RULES.defuse)) { b.done = true; p.defusing = 0; this.defuser = p; this.pay(p, ECON.defuser); this.emit('bomb_defused', { p }); this.endRound('CT', 'defuse'); } return; }
      if (p.defusing) { p.defusing = 0; b.defuser = null; this.emit('defuse_stop', { p }); }
    }
    if (use && p.inv[5]) { if (this.inSite(p)) { if (p.slot !== 5) this.select(p, 5); else this.tryPlant(p, dt); return; } }
    if (press) { // pick up / swap the weapon you look at
      const ey = p.y + eyeHeight(p), d = dirOf(p.yaw, p.pitch); let best = null, bs = 0.86; for (const it of this.items) { const dx = it.x - p.x, dy = it.y - ey, dz = it.z - p.z, l = Math.hypot(dx, dy, dz); if (l > 110) continue; const c = (dx * d.x + dy * d.y + dz * d.z) / l; if (c > bs) { bs = c; best = it; } } if (best) this.pickup(p, best, true);
    }
  }
  inSite(p) { for (const k of ['A', 'B']) { const q = this.map.sites[k]; if (inBox(q.zone, p.x, p.z) && Math.abs(p.y - q.y) < 40) return k; } return null; }
  tryPlant(p, dt) {
    if (!p.inv[5] || this.phase !== 'live' || this.bomb?.planted || !p.onGround || this.time < p.readyAt) return; const site = this.inSite(p); if (!site) { if (!p.planting && !p.warned) { p.warned = true; this.emit('plant_deny', { p }); } return; }
    if (!p.planting) { p.planting = 0.0001; this.emit('plant_start', { p }); } p.planting += dt; if (p.planting < RULES.plant) return;
    const d = dirOf(p.yaw, 0), x = p.x + d.x * 12, z = p.z + d.z * 12; this.level.trace(t, x, p.y + 30, z, x, p.y - 60, z, 3, 1, 3, PLAYER);
    p.planting = 0; p.inv[5] = null; this.planterId = p.id; this.bomb = { planted: true, site, x: t.x, y: t.y - 1, z: t.z, yaw: p.yaw, left: RULES.bomb, beep: 0.5, by: p, defuser: null, done: false }; this.pay(p, ECON.planter); this.best(p); this.emit('bomb_planted', { p, site, x: t.x, y: t.y, z: t.z });
  }
  stopPlant(p) { if (p.planting) { p.planting = 0; this.emit('plant_stop', { p }); } p.warned = false; }
  stepBomb(dt) {
    const b = this.bomb; if (!b?.planted || b.done) return; if (b.defuser && !b.defuser.alive) b.defuser = null; b.left -= dt; b.beep -= dt; if (b.beep <= 0 && b.left > 0) { b.beep = Math.max(0.11, 0.08 + 0.95 * Math.pow(b.left / RULES.bomb, 1.15)); this.emit('beep', { x: b.x, y: b.y, z: b.z, left: b.left }); }
    if (b.left > 0) return; b.done = true; b.exploded = true; this.emit('bomb_exploded', { x: b.x, y: b.y, z: b.z }); this.endRound('T', 'bomb');
    for (const p of this.players) { if (!p.alive) continue; const dx = p.x - b.x, dy = p.y + 40 - b.y, dz = p.z - b.z, d = Math.hypot(dx, dy, dz) || 1; if (d > 1500) continue; this.damage(p, null, 480 * Math.exp(-d * d / 500000), 'chest', 'bomb', { dx: dx / d, dy: 0.4, dz: dz / d, ox: b.x, oz: b.z, force: 4 }); }
  }

  separate() { // bodies push each other apart
    const P = this.players; for (let i = 0; i < P.length; i++) { const a = P[i]; if (!a.alive) continue; for (let j = i + 1; j < P.length; j++) { const b = P[j]; if (!b.alive || Math.abs(a.y - b.y) > 60) continue; let dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz); if (d >= 31) continue; if (d < 0.1) { dx = 1; dz = 0; d = 1; } const k = Math.min(3, (31 - d) * (a.team === b.team ? 0.12 : 0.5)) / d; nudge(this.level, a, -dx * k, -dz * k); nudge(this.level, b, dx * k, dz * k); } }
  }
}

const N6 = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const inBox = (q, x, z) => x >= q[0] && z >= q[1] && x <= q[2] && z <= q[3];
export const surfType = m => (SURF[m] || SURF.concrete).type;
