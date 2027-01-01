// One running match on screen: turns simulation state and events into 3D characters, first-person view, effects, sound and HUD.
import * as THREE from 'three';
import { Game, SMOKE_TIME, angDiff, dirOf } from '../sim/game.js';
import { Bots } from '../sim/bots.js';
import { WEAPONS } from '../sim/weapons-data.js';
import { eyeHeight } from '../sim/move.js';
import { Trace, SHOT, SIGHT } from '../sim/level.js';
import { createSoldier } from '../art/soldier.js';
import { createWeaponModel, createShellGeometry, SHELL_KIND } from '../art/weapons.js';
import { shared } from '../render/lighting.js';
import { probeLight } from '../render/lighting.js';

const V = () => new THREE.Vector3(), tr = new Trace(), v1 = V(), v2 = V(), v3 = V(), TV = Math.tan(25 * Math.PI / 180), BASE_FOV = 73.74;
const STEP = { stone: 'step_stone', sand: 'step_sand', wood: 'step_wood', metal: 'step_metal', tile: 'step_tile', cloth: 'step_sand', glass: 'step_tile' }, HIT = { stone: 'hit_stone', sand: 'hit_sand', wood: 'hit_wood', metal: 'hit_metal', tile: 'hit_stone', cloth: 'hit_sand', glass: 'hit_stone' };
const patched = new WeakSet(); export const patchOnce = (m, o) => { if (!patched.has(m)) { patched.add(m); probeLight(m, o); } return m; };

export class Play {
  constructor(app, opts) {
    this.app = app; const { R, world, map, nav, audio, fx } = app; Object.assign(this, { R, map, audio, fx, opts }); this.demo = !opts.team; this.time = 0; this.root = new THREE.Group(); R.scene.add(this.root);
    this.g = new Game(map, { human: opts.team || null, humanName: opts.name || 'You', winRounds: opts.rounds || 7 }); this.human = this.g.human; this.hud = this.demo ? null : app.hud; this.bots = new Bots(this.g, nav, opts.difficulty || 'normal');
    this.bodies = { T: [], CT: [] }; for (const team of ['T', 'CT']) for (let i = 0; i < 5; i++) { const s = createSoldier({ team, variant: i }); for (const m of s.materials) patchOnce(m); s.root.visible = false; this.root.add(s.root); this.bodies[team].push({ s, guns: {}, id: null, dead: false, kick: 0, step: 0 }); }
    this.trace = (ax, ay, az, bx, by, bz, r = 0) => { map.level.trace(tr, ax, ay, az, bx, by, bz, r, r, r, 1); return { fraction: tr.startSolid ? 0 : tr.fraction, nx: tr.nx, ny: tr.ny, nz: tr.nz }; };
    this.items = new Map(); this.nades = new Map(); this.loops = new Map(); this.vm = app.vm; this.view = this.human; this.camPos = V(); this.smooth = 0; this.fov = BASE_FOV; this.deadT = 0; this.third = false; this.specI = 0; this.shakeT = 0; this.flashT = 0; this.flashLen = 1; this.hurt = 0; this.room = ''; this.roomT = 0; this.timers = []; this.shotT = 0; this.bombMesh = null; this.pitchKick = 0;
    fx.clearRound(); fx.onShell = (x, y, z) => this.at('shell_drop', x, y, z, { gain: 0.5 }); if (this.hud) { this.hud.clear(); this.hud.cache = {}; } if (this.human) { this.vm.setTeam(this.human.team); } this.events(); this.shots = [[[900, 210, 1560], [200, 120, 1560], [1300, 40, 1500]], [[1750, 170, 1250], [1700, 150, 500], [1700, 90, -400]], [[1100, 190, -60], [1120, 260, -900], [1408, 90, -760]], [[60, 120, 1300], [60, 60, 560], [30, -60, -400]], [[-1100, 190, -520], [-1750, 210, -560], [-1552, 40, -1016]], [[560, 220, -1620], [-150, 180, -1600], [200, 60, -1900]]]; this.shotI = (Math.random() * this.shots.length) | 0;
  }
  dispose() { this.R.scene.remove(this.root); for (const l of this.loops.values()) l.stop(0.2); for (const t of ['T', 'CT']) for (const b of this.bodies[t]) b.s.dispose?.(); this.fx.clearRound(); this.vm.setVisible(false); this.R.look.flash = this.R.look.hurt = this.R.look.dead = 0; if (this.bombMesh) this.R.scene.remove(this.bombMesh); this.done = true; }

  // ---------- sound helpers ----------
  occ(x, y, z) { const c = this.R.camera.position; return this.map.level.clear(c.x, c.y, c.z, x, y, z, SIGHT) ? 0 : 0.6; }
  at(name, x, y, z, o = {}) { if (this.demo && !o.demo) return; this.audio.play(name, { x, y, z, occlusion: this.occ(x, y + 6, z), ...o }); }
  by(name, p, o = {}) { if (this.demo) return; if (p === this.view && !this.third) this.audio.play(name, { own: true, ...o }); else this.at(name, p.x, p.y + 50, p.z, o); }
  ui(name, o = {}) { if (!this.demo) this.audio.play(name, { own: true, ...o }); }
  say(line, p) { if (this.demo || !this.human || (p && p.team !== this.human.team)) return; this.audio.play('vo_' + line, { own: true, team: p ? p.team.toLowerCase() : this.human.team.toLowerCase() }); }
  after(s, fn) { this.timers.push({ t: this.g.time + s, fn }); }

  body(p) { return this.bodies[p.team][p.index]; }
  muzzleOf(p, out) { if (p === this.view && !this.third && this.vm.root.visible) { const m = this.vm.getMuzzle(out), k = Math.tan(this.R.camera.fov * Math.PI / 360) / TV; out.set(m.x * k, m.y * k, m.z); return out.applyMatrix4(this.R.camera.matrixWorld); } if (p === this.view && !this.third) { const d = dirOf(p.yaw, p.pitch); return out.set(p.x + d.x * 20 + 3 * Math.cos(p.yaw), p.y + eyeHeight(p) - 5 + d.y * 20, p.z + d.z * 20 - 3 * Math.sin(p.yaw)); } return this.body(p).s.getMuzzle(out) || out.set(p.x, p.y + 52, p.z); }

  // ---------- simulation events ----------
  events() {
    const g = this.g, E = g.events, hud = this.hud, me = this.view, fx = this.fx, H = this.human; let impacts = 0, far = 0;
    for (const e of E) {
      const p = e.p;
      switch (e.type) {
        case 'fire': {
          const b = this.body(p), w = WEAPONS[e.id]; b.kick = 1; this.by('fire_' + e.id, p); const fp = p === me && !this.third; this.muzzleOf(p, v1); const d = dirOf(p.yaw, p.pitch); if (!(fp && e.zoom)) fx.muzzle(v1.x, v1.y, v1.z, d.x, d.y, d.z, { own: fp, silenced: e.silenced, size: w.hold === 'sniper' ? 13 : w.hold === 'pistol' ? 7 : w.hold === 'smg' ? 8 : 10 }); else fx.light(v1.x + d.x * 50, v1.y + d.y * 50, v1.z + d.z * 50, 9000, 0.05); e.mx = v1.x;
          if (fp) { this.vm.fire(); this.pitchKick += w.kick * 0.006; } const kind = SHELL_KIND[e.id]; if (kind && w.hold !== 'shotgun' && !w.bolt && (fp ? !e.zoom : this.near(p, 700))) { if (fp) { const m = this.vm.getEject(v2), k = Math.tan(this.R.camera.fov * Math.PI / 360) / TV; v2.set(m.x * k, m.y * k, m.z).applyMatrix4(this.R.camera.matrixWorld); } else v2.copy(v1).addScaledVector(v3.set(d.x, d.y, d.z), -16); const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw), s = 90 + Math.random() * 60; fx.eject(kind, v2.x, v2.y, v2.z, rx * s + p.vx, 90 + Math.random() * 60, rz * s + p.vz, fp ? 0.8 : 1); } break;
        }
        case 'tracer': {
          if (e.id === 'nova' ? e.n % 3 : e.id === 'awp' || e.id === 'ssg08' ? false : Math.random() < 0.4) { /* not every bullet is a tracer */ } else if (!WEAPONS[e.id]?.silenced) { this.muzzleOf(p, v1); fx.tracer(v1.x, v1.y, v1.z, e.x1, e.y1, e.z1, p === me ? 0.6 : 1, p === me && !this.third); }
          if (p !== me && !this.demo && far < 2) { const c = this.R.camera.position, dx = e.x1 - e.x0, dy = e.y1 - e.y0, dz = e.z1 - e.z0, l2 = dx * dx + dy * dy + dz * dz || 1, t = ((c.x - e.x0) * dx + (c.y - e.y0) * dy + (c.z - e.z0) * dz) / l2; if (t > 0.05 && t < 1) { const x = e.x0 + dx * t, y = e.y0 + dy * t, z = e.z0 + dz * t, d = Math.hypot(x - c.x, y - c.y, z - c.z); if (d < 90) { far++; this.audio.play('whiz', { x, y, z, gain: 1 - d / 130 }); } } } break;
        }
        case 'impact': if (impacts++ < 14) { fx.impact(e.x, e.y, e.z, e.nx, e.ny, e.nz, e.surf, e); if (!e.exit && (e.n || 0) < 2) { this.at(e.knife ? 'knife_wall' : HIT[e.surf] || 'hit_stone', e.x, e.y, e.z); if (Math.random() < 0.09 && e.surf !== 'sand') this.at('ricochet', e.x, e.y, e.z, { gain: 0.6 }); } } break;
        case 'blood': { const head = e.group === 'head'; if (p !== me || this.third) { if (head && e.helmet) fx.helmetSpark(e.x, e.y, e.z); fx.blood(e.x, e.y, e.z, e.dx, e.dy, e.dz, head); } const n = e.knife ? 'knife_flesh' : head ? 'hit_head' : 'hit_flesh'; this.at(n, e.x, e.y, e.z, p === me ? { own: true } : {}); break; }
        case 'slash': this.by('knife_slash', p); if (p === me) this.vm.slash(e.heavy); this.body(p).act = { a: 'throw', t: 0.3 }; break;
        case 'hurt': p.spotted = e.by === H ? g.time : p.spotted; if (p === me && hud) { this.hurt = Math.min(1, this.hurt + 0.25 + e.dmg / 90); if (e.x !== undefined) hud.hitFrom(Math.atan2(-(e.x - p.x), -(e.z - p.z))); } break;
        case 'kill': this.onKill(e); break;
        case 'step': if (this.near(p, 1200)) this.by(STEP[e.surf] || 'step_stone', p); break;
        case 'jump': this.by('jump', p, { gain: 0.7 }); break;
        case 'land': if (e.v > 200) this.by('land', p, { gain: Math.min(1, e.v / 500) }); if (p === me) this.landed = Math.min(1, e.v / 600); break;
        case 'draw': { const w = WEAPONS[e.id]; if (p === me) { this.vm.setWeapon(e.id); this.by(w.hold === 'knife' ? 'draw_knife' : w.slot === 2 || w.slot >= 4 ? 'draw_pistol' : 'draw_rifle', p); } break; }
        case 'reload': this.reloadSounds(p, e); break;
        case 'reload_end': if (e.id === 'nova' && p.alive) { this.by('pump', p); if (p === me) this.vm.cancelReload?.(); } break;
        case 'dry': this.by('dryfire', p); break;
        case 'zoom': if (p === me) { this.ui(p.zoom ? 'scope_in' : 'scope_out'); } break;
        case 'nade_pin': this.by('nade_pin', p); if (p === me) this.vm.nade('prime'); break;
        case 'nade_throw': this.by('nade_throw', p); if (p === me) this.vm.nade(e.lob ? 'lob' : 'throw'); this.body(p).act = { a: 'throw', t: 0.45 }; break;
        case 'nade_bounce': this.at('nade_bounce', e.x, e.y, e.z); break;
        case 'he': fx.explosion(e.x, e.y, e.z, 1); this.at('he_explode', e.x, e.y, e.z, { occlusion: this.occ(e.x, e.y + 20, e.z) * 0.5 }); this.quake(e, 900, 1); break;
        case 'flashbang': fx.bang(e.x, e.y, e.z); this.at('flash_explode', e.x, e.y, e.z); break;
        case 'blinded': if (p === me) { this.flashLen = this.flashT = e.len; if (!this.demo) this.audio.deafen(Math.min(4, e.len), Math.min(1, e.len / 3.4)); } break;
        case 'smoke': fx.addSmoke(e.smoke); this.at('smoke_pop', e.x, e.y, e.z); this.loop('s' + e.smoke.key, 'smoke_hiss', e.x, e.y, e.z); this.after(9, () => this.stopLoop('s' + e.smoke.key)); break;
        case 'smoke_end': fx.removeSmoke(e.key); this.stopLoop('s' + e.key); break;
        case 'fire_start': fx.addFire(e.fire); this.at('molotov_break', e.x, e.y, e.z); this.loop('f' + e.fire.key, 'fire', e.x, e.y + 10, e.z); break;
        case 'fire_end': this.stopLoop('f' + e.key); break;
        case 'beep': this.at('c4_beep', e.x, e.y, e.z); this.beepT = 1; break;
        case 'plant_start': this.by('c4_key', p); for (let i = 1; i < 7; i++) this.after(0.35 + i * 0.36, () => p.planting > 0 && this.by('c4_key', p)); if (p === me) this.vm.plant(true); break;
        case 'plant_stop': if (p === me) this.vm.plant(false); break;
        case 'plant_deny': if (p === me && hud) hud.banner('You can only plant at a bomb site', 'Look for A or B on the radar', '#fff', 1.6); break;
        case 'bomb_planted': this.at('c4_planted', e.x, e.y, e.z); this.say('bomb_planted'); if (p === me) this.vm.plant(false); hud?.banner('The bomb has been planted', `Site ${e.site}. 40 seconds to detonation.`, 'var(--t)', 3.5); break;
        case 'bomb_defused': this.at('defuse_done', p.x, p.y, p.z, { demo: false }); this.after(0.3, () => this.say('bomb_defused')); break;
        case 'bomb_exploded': fx.explosion(e.x, e.y + 10, e.z, 4); this.after(0.18, () => fx.explosion(e.x + 60, e.y + 70, e.z - 40, 2.6)); this.audio.has('c4_explode') && !this.demo && this.audio.play('c4_explode', { x: e.x, y: e.y, z: e.z }); this.quake(e, 3200, 2.6); break;
        case 'defuse_start': this.at('defuse_start', p.x, p.y, p.z); break;
        case 'bomb_dropped': if (H?.team === 'T') { hud?.radio(p, 'The bomb is down'); this.say('bomb_dropped', p); } break;
        case 'bomb_picked': this.by('pickup', p); if (p === H) hud?.banner('You picked up the bomb', 'Plant it at A or B', 'var(--t)', 2.5); break;
        case 'bomb_given': if (p === H) this.after(1.2, () => hud?.banner('You have the bomb', 'Plant it at site A or B', 'var(--t)', 3)); break;
        case 'pickup': this.by('pickup', p); break; case 'drop': this.by('drop', p); break; case 'item_land': this.at('drop', e.x, e.y, e.z, { gain: 0.6 }); break;
        case 'buy': if (p === H) this.ui('buy'); break; case 'buy_fail': if (p === H) this.ui('buy_fail'); break;
        case 'tick': this.ui('ui_hover'); break; case 'ten_seconds': this.ui('ten_seconds'); break;
        case 'radio': if (H && p.team === H.team && p !== H) { hud?.radio(p, e.line); this.say(e.line, p); } break;
        case 'round_start': this.onRound(); break;
        case 'round_live': this.say('go'); hud?.closeBuyIfAway?.(); break;
        case 'round_end': { const win = H && e.winner === H.team, why = { elim: 'All enemies eliminated', bomb: 'The bomb went off', defuse: 'The bomb was defused', time: 'Time ran out' }[e.reason]; this.ui(win ? 'round_win' : 'round_loss'); this.after(0.7, () => this.say(e.winner === 'T' ? 't_win' : 'ct_win')); hud?.banner(e.winner === 'T' ? 'Terrorists win' : 'Counter-Terrorists win', `${why}${e.mvp ? `. MVP: ${e.mvp.name}` : ''}`, `var(--${e.winner.toLowerCase()})`, 5); if (H && e.mvp === H) this.after(1.6, () => this.ui('mvp')); break; }
        case 'half': hud?.banner('Halftime', 'Switching sides', '#fff', 4); this.switched = true; if (H) this.vm.setTeam(H.team); for (const t of ['T', 'CT']) for (const b of this.bodies[t]) { b.s.reset(); b.dead = false; } break;
        case 'match_end': this.app.matchOver(e, this); break;
      }
    }
    E.length = 0;
  }
  near(p, d) { const c = this.R.camera.position; return Math.hypot(p.x - c.x, p.z - c.z) < d; }
  quake(e, range, k) { const c = this.R.camera.position, d = Math.hypot(e.x - c.x, e.y - c.y, e.z - c.z); this.shakeT = Math.max(this.shakeT, k * Math.max(0, 1 - d / range)); if (d < range * 0.35 && !this.demo) this.audio.deafen(1.2, 0.4 * k); }
  loop(key, name, x, y, z) { if (this.demo || this.loops.has(key)) return; this.loops.set(key, this.audio.loop(name, { x, y, z, occlusion: this.occ(x, y + 20, z) })); this.loops.get(key).pos = [x, y, z]; }
  stopLoop(key) { this.loops.get(key)?.stop(0.5); this.loops.delete(key); }
  reloadSounds(p, e) {
    const me = p === this.view, L = e.len, play = (n, t) => this.after(t, () => { if (p.alive && p.reload > 0) this.by(n, p); }); if (!me && !this.near(p, 700)) return;
    if (e.shells) { this.by('shell_in', p, { delay: L * 0.5 }); if (me) this.vm.reloadShell(L); return; } play('mag_out', L * 0.2); play('mag_in', L * 0.58); const pistol = WEAPONS[e.id].slot === 2; if (e.empty || WEAPONS[e.id].bolt) { if (pistol) play('slide_release', L * 0.86); else { play(WEAPONS[e.id].bolt ? 'awp_bolt' : 'bolt_pull', L * 0.8); if (!WEAPONS[e.id].bolt) play('bolt_release', L * 0.9); } } if (me) this.vm.reload(L, { empty: e.empty });
  }
  onKill(e) {
    const { v, by } = e, H = this.human, b = this.body(v), q = this.hud; if (b && !b.dead) { b.dead = true; b.s.setWeapon(null, 'rifle'); b.id = null; b.s.root.visible = true; b.s.die({ dx: e.dx, dy: e.dy, dz: e.dz, force: (e.dmg || 1) * 1, group: e.group }, this.trace); }
    q?.feed(e, H); if (!H) return; if (by === H && v !== H) { this.ui(e.hs ? 'headshot_kill' : 'kill'); } if (v === H) { this.deadT = this.g.time; this.killer = by && by !== v ? by : null; this.vm.setVisible(false); q.closeBuy(); this.third = false; }
    const left = this.g.alive(H.team); if (v.team === H.team && left === 1 && H.alive && this.g.phase === 'live') this.after(0.8, () => this.say('last_man'));
  }
  onRound() {
    for (const t of ['T', 'CT']) for (const b of this.bodies[t]) { b.s.reset(); b.dead = false; b.id = null; b.act = null; b.kick = 0; } for (const m of [this.items, this.nades]) { for (const o of m.values()) this.root.remove(o); m.clear(); } for (const k of [...this.loops.keys()]) this.stopLoop(k); this.fx.clearRound(); this.timers.length = 0; if (this.bombMesh) { this.R.scene.remove(this.bombMesh); this.bombMesh = null; }
    this.hurt = 0; this.flashT = 0; this.killer = null; if (this.human) { this.setView(this.human); this.third = false; const g = this.g, H = this.human; this.hud?.banner(`Round ${g.round}`, H.team === 'T' ? 'Plant the bomb at A or B, or eliminate the other team' : 'Stop the plant, or defuse the bomb', `var(--${H.team.toLowerCase()})`, 4); this.ui('round_start'); }
  }
  setView(p) { if (!p) return; const old = this.view; this.view = p; this.smooth = 0; if (!this.demo && (old !== p || p === this.human)) { this.vm.setTeam(p.team); this.vm.setWeapon(this.g.cur(p)?.id || 'knife', { instant: p !== this.human }); } }
  cycle(d = 1) { const l = this.g.players.filter(p => p.alive && p.team === this.human.team); if (!l.length) return; const i = l.indexOf(this.view); this.setView(l[(i + d + l.length) % l.length]); }

  // ---------- frame ----------
  frame(dt, paused) {
    const g = this.g, H = this.human; if (!paused) { const n = Math.max(1, Math.ceil(dt / (1 / 55))), h = dt / n; for (let i = 0; i < n; i++) { this.bots.update(h); g.step(h); this.events(); if (this.done) return; } this.time += dt; for (const t of [...this.timers]) if (g.time >= t.t) { this.timers.splice(this.timers.indexOf(t), 1); t.fn(); } }
    if (H && !H.alive && g.phase !== 'over') { if (g.time - this.deadT > 2.2 && (this.view === H || !this.view.alive)) this.cycle(); }
    const vdt = paused ? 0 : dt; this.camera(vdt); this.soldiers(vdt); this.things(vdt); this.viewmodel(vdt); this.fx.update(vdt, this.R.camera, g.time); this.listen(dt);
    const k = this.R.look; this.hurt = Math.max(0, this.hurt - vdt * 1.3); this.flashT = Math.max(0, this.flashT - vdt); const f = this.flashT / 1.9; k.flash = this.demo || (this.view !== H && !this.view?.alive) ? 0 : Math.min(1, f * f * 1.6); k.hurt = this.demo ? 0 : Math.max(this.hurt, this.view?.alive && this.view.hp <= 25 ? 0.22 : 0); const dead = H && !H.alive && this.view === H; k.dead += ((dead ? 1 : 0) - k.dead) * Math.min(1, dt * 5);
    if (this.hud) this.hud.update(g, this.view, H, this, dt, { score: this.app.keys.has('Tab') || g.phase === 'over', scoped: this.scoped, third: this.third }); this.hud?.cls('scope', 'hide', !this.scoped);
  }
  spotted() { const g = this.g, n = g.time; for (const p of g.players) { const i = this.bots.intel[this.human.team][p.id]; if (i && i.sure && n - i.t < 1) p.spotted = n; } const c = this.R.camera; if (this.view?.alive) for (const p of g.players) if (p.team !== this.view.team && p.alive) { v1.set(p.x, p.y + 50, p.z).project(c); if (v1.z < 1 && Math.abs(v1.x) < 1 && Math.abs(v1.y) < 1 && this.bots.visible(this.view, p, this.view.y + eyeHeight(this.view))) p.spotted = n; } }
  camera(dt) {
    const c = this.R.camera, p = this.view, g = this.g; this.shakeT = Math.max(0, this.shakeT - dt * 1.7); this.scoped = false; if (this.demo) { this.shotT += dt / 15; if (this.shotT > 1) { this.shotT = 0; this.shotI = (this.shotI + 1) % this.shots.length; } const [a, b, l] = this.shots[this.shotI], t = this.shotT, s = t * t * (3 - 2 * t) * 0.5 + t * 0.5; c.position.set(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s); const dx = l[0] - c.position.x, dy = l[1] - c.position.y, dz = l[2] - c.position.z; c.rotation.set(Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(-dx, -dz), 0); this.setFov(62); c.updateMatrixWorld(); return; }
    const dead = !p.alive, sh = this.shakeT * this.shakeT, t = performance.now() / 1000, n = (a, b) => Math.sin(t * a) * Math.sin(t * b + 1); let yaw = p.yaw, pitch = p.pitch, roll = 0;
    if (dead) { const k = Math.min(1, (g.time - p.diedAt) * 1.8), q = this.killer, h = 46 - 30 * k * (2 - k); let x = p.x, y = p.y + h + 10, z = p.z; if (q) { const dx = q.x - x, dy = q.y + 55 - y, dz = q.z - z; this.dy = this.dy === undefined ? yaw : this.dy + angDiff(Math.atan2(-dx, -dz), this.dy) * Math.min(1, dt * 4); yaw = this.dy; pitch = Math.atan2(dy, Math.hypot(dx, dz)) * k + p.pitch * (1 - k); } roll = 0.28 * k; c.position.set(x, y, z); c.rotation.set(pitch, yaw, roll); this.setFov(BASE_FOV); c.updateMatrixWorld(); return; } this.dy = undefined;
    this.smooth -= p.stepUp; p.stepUp = 0; this.smooth *= Math.exp(-dt * 13); this.smooth = Math.max(-26, Math.min(26, this.smooth)); const ey = p.y + eyeHeight(p) + this.smooth;
    if (this.third) { const d = dirOf(yaw, pitch), bx = p.x - d.x * 110, by = ey + 14 - d.y * 110, bz = p.z - d.z * 110; this.map.level.trace(tr, p.x, ey + 8, p.z, bx, by, bz, 6, 6, 6, SHOT); c.position.set(tr.x, tr.y, tr.z); c.rotation.set(pitch, yaw, 0); this.setFov(BASE_FOV); c.updateMatrixWorld(); return; }
    this.pitchKick *= Math.exp(-dt * 16); pitch += p.ry * 0.5 + p.punch + this.pitchKick * 0.35 + sh * 0.035 * n(41, 23); yaw -= p.rx * 0.5 - sh * 0.03 * n(37, 29); roll = sh * 0.03 * n(31, 19); c.position.set(p.x + sh * 3 * n(43, 17), ey + sh * 3 * n(39, 21), p.z + sh * 3 * n(35, 27)); c.rotation.set(Math.max(-1.56, Math.min(1.56, pitch)), yaw, roll);
    const w = g.curW(p); let want = BASE_FOV; if (p.zoom && w.zoom) { want = 2 * Math.atan(Math.tan(w.zoom[p.zoom - 1] * Math.PI / 360) * 0.75) * 180 / Math.PI; this.scoped = true; } this.fov += (want - this.fov) * (p.zoom ? 1 - Math.exp(-dt * 45) : 1 - Math.exp(-dt * 30)); this.setFov(this.fov); c.updateMatrixWorld(); this.spotted();
  }
  setFov(f) { const c = this.R.camera; if (Math.abs(c.fov - f) > 0.01) { c.fov = f; c.updateProjectionMatrix(); } }
  get zoomScale() { const p = this.human; return p?.alive && p.zoom ? Math.tan(this.R.camera.fov * Math.PI / 360) / Math.tan(BASE_FOV * Math.PI / 360) : 1; }
  project(x, y, z) { const c = this.R.camera; v1.set(x, y, z); const d = v1.distanceTo(c.position); v1.project(c); if (v1.z > 1 || v1.z < -1) return null; if (Math.abs(v1.x) > 1.05 || Math.abs(v1.y) > 1.05) return null; return { x: (v1.x * 0.5 + 0.5) * innerWidth, y: (-v1.y * 0.5 + 0.5) * innerHeight, d, centre: Math.hypot(v1.x, v1.y) }; }

  soldiers(dt) {
    const g = this.g, c = this.R.camera.position; for (const p of g.players) {
      const b = this.body(p), s = b.s; if (b.dead) { s.root.visible = true; s.update(dt); continue; } if (!p.alive) { s.root.visible = false; continue; }
      const own = p === this.view && !this.third && !this.demo, d = Math.hypot(p.x - c.x, p.y + 40 - c.y, p.z - c.z); const id = g.cur(p)?.id || 'knife'; if (b.id !== id) { b.id = id; const gun = b.guns[id] ||= this.worldGun(id); gun.position.set(0, 0, 0); gun.rotation.set(0, 0, 0); s.setWeapon(gun, WEAPONS[id].hold); }
      if (b.own !== own) { b.own = own; for (const m of s.materials) { m.colorWrite = !own; m.depthWrite = !own; } if (s.holder) s.holder.visible = !own; } // you still cast a shadow
      s.root.visible = true; s.setLod(d > 1000 ? 1 : 0); b.kick = Math.max(0, b.kick - dt * 9); if (b.act) { b.act.t -= dt; if (b.act.t <= 0) b.act = null; } b.step = (b.step - (own ? 0 : p.stepUp)) * Math.exp(-dt * 13); if (!own && p !== this.view) p.stepUp = 0; const w = WEAPONS[id];
      const st = b.st || (b.st = {}); st.x = p.x; st.y = p.y + b.step; st.z = p.z; st.yaw = p.yaw; st.pitch = p.pitch + p.ry * 0.5; st.vx = p.vx; st.vy = p.vy; st.vz = p.vz; st.onGround = p.onGround; st.crouch = p.duck; st.reload = p.reload > 0 && p.reloadLen ? 1 - p.reload / p.reloadLen : -1; st.fireKick = b.kick; st.action = p.planting > 0 ? 'plant' : p.defusing > 0 ? 'defuse' : b.act ? b.act.a : null; st.flashed = p.blind > 0.8; s.update(dt, st);
    }
  }
  worldGun(id) { const m = createWeaponModel(id, { lod: 'world' }); m.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; for (const q of [].concat(o.material)) patchOnce(q); } }); return m; }
  things(dt) { // dropped weapons, grenades in flight, planted bomb
    const g = this.g, sync = (map, list, make, place) => { const seen = new Set(); for (const it of list) { let o = map.get(it.key); if (!o) { o = make(it); map.set(it.key, o); this.root.add(o); } place(o, it); seen.add(it.key); } for (const [k, o] of map) if (!seen.has(k)) { this.root.remove(o); map.delete(k); } };
    sync(this.items, g.items, it => this.worldGun(it.id), (o, it) => { o.position.set(it.x, it.y + 0.6, it.z); o.rotation.set(0, it.yaw, it.rest && it.id !== 'c4' ? Math.PI / 2 : it.id === 'c4' ? 0 : it.spin, 'YXZ'); });
    sync(this.nades, g.nades, n => this.worldGun(n.id), (o, n) => { o.position.set(n.x, n.y, n.z); if (!n.rest) { o.rotation.x += dt * 9; o.rotation.z += dt * 5; } });
    const b = g.bomb; if (b?.planted && !b.exploded) { if (!this.bombMesh) { const m = this.bombMesh = this.worldGun('c4'); m.position.set(b.x, b.y + 1.4, b.z); m.rotation.set(0, b.yaw, 0); this.R.scene.add(m); } this.beepT = Math.max(0, (this.beepT || 0) - dt * 6); if (this.beepT > 0.5 && !b.done) this.fx.soft.add(5, b.x, b.y + 7, b.z, 0, 0, 0, 9, 0, 0.05, 5, 0.25, 0.15, 1, { fade: 0.01 }); } else if (this.bombMesh) { this.R.scene.remove(this.bombMesh); this.bombMesh = null; }
  }
  viewmodel(dt) {
    const p = this.view, vm = this.vm, on = !this.demo && p && p.alive && !this.third && !this.scoped; vm.setVisible(!!on); if (!on && !(p && p.alive)) return; const sp = Math.hypot(p.vx, p.vz); this.ly ??= p.yaw; this.lp ??= p.pitch; const yr = dt > 0 ? angDiff(p.yaw, this.ly) / dt : 0, pr = dt > 0 ? (p.pitch - this.lp) / dt : 0; this.ly = p.yaw; this.lp = p.pitch; vm.update(dt, { speed01: Math.min(1, sp / 250), onGround: p.onGround, crouch: p.duck, yawRate: Math.max(-12, Math.min(12, yr)), pitchRate: Math.max(-12, Math.min(12, pr)), landed: this.landed || 0, aimPunchPitch: p.ry, aimPunchYaw: p.rx }); this.landed = 0;
  }
  listen(dt) {
    const c = this.R.camera; if (this.demo) return; this.audio.setListener(c.position.x, c.position.y, c.position.z, c.rotation.y, c.rotation.x); this.roomT -= dt; if (this.roomT > 0) return; this.roomT = 0.3; const L = this.map.level, { x, y, z } = c.position; L.trace(tr, x, y, z, x, y + 400, z, 0, 0, 0, SHOT); const roof = tr.fraction * 400; let wide = 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { L.trace(tr, x, y, z, x + a * 900, y, z + b * 900, 0, 0, 0, SHOT); wide += tr.fraction * 900; } const room = roof < 150 ? (wide > 1300 ? 'tunnel' : 'indoor') : wide < 1500 ? 'street' : 'open'; if (room !== this.room) { this.room = room; this.audio.setRoom(room); } for (const l of this.loops.values()) if (l.pos) l.set({ occlusion: this.occ(l.pos[0], l.pos[1] + 20, l.pos[2]) });
  }
}
