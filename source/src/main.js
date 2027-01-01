// Clutch: boot, menus, settings, keyboard and mouse.
import * as THREE from 'three';
import { buildMap } from './sim/map.js';
import { Nav } from './sim/nav.js';
import { WEAPONS } from './sim/weapons-data.js';
import { buildWorld } from './render/world.js';
import { Renderer, QUALITY } from './render/renderer.js';
import { Effects } from './render/effects.js';
import { shared } from './render/lighting.js';
import { AudioSystem } from './audio/audio.js';
import { loadSoldiers } from './art/soldier.js';
import { createWeaponModel, weaponMaterials, weaponTexturesReady, createShellGeometry, WEAPON_IDS } from './art/weapons.js';
import { ViewModel } from './art/viewmodel.js';
import { Play, patchOnce } from './client/play.js';
import { Hud } from './ui/hud.js';

const $ = s => document.querySelector(s), KEY = 'clutch-settings-v1', Q = new URLSearchParams(location.search), TEST = Q.has('test');
const DEFAULTS = { sens: 1.4, zoomSens: 1, volume: 0.8, music: 0.5, voice: 0.8, quality: 'high', fps: true, fullscreen: true, team: 'CT', diff: 'normal', rounds: 7, name: 'You', cross: { size: 9, gap: 4, thick: 2, dot: false, color: '#4dff6a', dynamic: false } };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

class App {
  constructor() {
    let s = {}; try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* first run */ } this.set = { ...DEFAULTS, ...s, cross: { ...DEFAULTS.cross, ...(s.cross || {}) } }; if (Q.get('q')) this.set.quality = Q.get('q'); this.keys = new Set(); this.paused = false; this.play = null; this.canvas = $('#view');
  }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.set)); } catch { /* storage blocked */ } }

  async boot() {
    const bar = (v, m) => { $('#loadBar').style.width = v * 100 + '%'; if (m) $('#loadMsg').textContent = m; }, breathe = () => new Promise(r => setTimeout(r, 0));
    bar(0.05, 'Building the town'); await breathe(); this.map = buildMap(); this.nav = new Nav(this.map.level, this.map); bar(0.12); await breathe();
    const R = this.R = new Renderer(this.canvas, this.set.quality); R.setSun(this.map.sun); const snd = (this.audio = new AudioSystem()).init(); let n = 0; bar(0.2, 'Loading textures'); this.world = await buildWorld(this.map, { anisotropy: R.q.aniso }, () => bar(0.2 + Math.min(0.35, ++n * 0.015))); R.scene.add(this.world.group); R.makeEnvironment();
    bar(0.6, 'Equipping soldiers'); await breathe(); await loadSoldiers(); await weaponTexturesReady; bar(0.72); await breathe(); const shells = {}; for (const k of ['pistol', 'rifle', 'sniper', 'shotgun']) { try { shells[k] = createShellGeometry(k); } catch { /* not available */ } }
    this.fx = new Effects(R, this.map.level, shared.probeTex.value, { shells }); const [, worldMat] = weaponMaterials(); patchOnce(worldMat); this.vm = new ViewModel({ team: 'CT' }); for (const m of this.vm.materials) patchOnce(m, { vm: true }); this.vm.preload?.(); this.vm.root.traverse(o => { o.frustumCulled = false; if (o.isMesh) o.receiveShadow = true; }); this.vm.setVisible(false); R.camera.add(this.vm.root);
    bar(0.8, 'Polishing weapons'); await breathe(); this.icons = this.makeIcons(); this.hud = new Hud($('#hud'), this.icons, this.set); this.hud.buildRadar(this.nav, this.map); bar(0.9, 'Mixing sound'); await snd; this.volumes(); bar(0.96, 'Starting'); await breathe();
    this.attract(); this.bind(); this.resize(); this.last = performance.now(); this.play.frame(0.016, false); R.render(0.016); bar(1); $('#load').style.opacity = 0; setTimeout(() => $('#load').remove(), 500); this.menuMain(); requestAnimationFrame(t => this.loop(t)); window.__ready = true;
  }
  makeIcons() { // renders every weapon from the side into a small picture for the HUD
    const r = this.R.r, W = 384, H = 160, rt = new THREE.WebGLRenderTarget(W, H, { samples: 4, type: THREE.UnsignedByteType }), sc = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, -100, 100), m = new THREE.MeshLambertMaterial({ color: 0xe6e9ec }), px = new Uint8Array(W * H * 4), c = document.createElement('canvas'), x = c.getContext('2d'), out = {}; c.width = W; c.height = H; sc.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 2.1)); const k = new THREE.DirectionalLight(0xffffff, 1.7); k.position.set(3, 5, 1); sc.add(k); sc.overrideMaterial = m; cam.position.set(50, 0, 0); cam.lookAt(0, 0, 0); const shadow = r.shadowMap.enabled; r.shadowMap.enabled = false;
    for (const id of WEAPON_IDS) { const g = createWeaponModel(id, { lod: 'world' }); sc.add(g); g.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(g), s = b.getSize(new THREE.Vector3()), q = b.getCenter(new THREE.Vector3()), h = Math.max(s.y / 2 * 1.06, s.z / 2 * 1.04 * H / W); cam.left = -h * W / H; cam.right = h * W / H; cam.top = h; cam.bottom = -h; cam.position.set(50, q.y, q.z); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); r.setRenderTarget(rt); r.setClearColor(0, 0); r.clear(); r.render(sc, cam); r.readRenderTargetPixels(rt, 0, 0, W, H, px); const d = x.createImageData(W, H); for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) { const o = (y * W + i) * 4, e = ((H - 1 - y) * W + i) * 4; for (let j = 0; j < 3; j++) d.data[o + j] = Math.pow(px[e + j] / 255, 0.55) * 255; d.data[o + 3] = px[e + 3]; } x.putImageData(d, 0, 0); out[id] = c.toDataURL('image/png'); sc.remove(g); }
    r.setRenderTarget(null); r.shadowMap.enabled = shadow; rt.dispose(); return out;
  }
  volumes() { const s = this.set; this.audio.setMaster(s.volume); this.audio.setMusic(s.music); this.audio.setVoice(s.voice); }
  attract() { this.play?.dispose(); this.play = new Play(this, { difficulty: 'hard', rounds: 99 }); this.play.g.phaseT = 0.1; $('#hud').classList.add('hide'); }

  // ---------- match control ----------
  async start() {
    const s = this.set; this.save(); this.audio.resume(); this.music?.stop(1); this.music = null; const team = s.team === 'auto' ? (Math.random() < 0.5 ? 'T' : 'CT') : s.team; this.play?.dispose(); this.play = new Play(this, { team, difficulty: s.diff, rounds: s.rounds, name: s.name }); this.playing = true; this.over = false; $('#hud').classList.remove('hide', 'ended'); this.amb ??= this.audio.has('ambience') ? this.audio.loop('ambience', { own: true }) : null; await this.resume();
  }
  async resume() {
    $('#menu').classList.add('hide'); this.paused = false; this.keys.clear(); this.audio.resume(); if (TEST) return;
    if (this.set.fullscreen && !document.fullscreenElement) { try { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch { /* refused */ } } try { await navigator.keyboard?.lock?.(); } catch { /* unsupported */ } this.lock();
  }
  async lock(again = 3) { if (document.pointerLockElement) return; try { await this.canvas.requestPointerLock({ unadjustedMovement: true }); } catch (e) { if (e?.name === 'NotSupportedError') { try { await this.canvas.requestPointerLock(); return; } catch { /* retry below */ } } if (again > 0 && this.playing && !this.paused) setTimeout(() => this.lock(again - 1), 450); else this.pause(); } }
  pause() { if (!this.playing || this.paused || this.over) return; this.paused = true; this.hud.closeBuy(); this.keys.clear(); if (document.pointerLockElement) document.exitPointerLock(); this.menuPause(); }
  quit() { this.playing = false; this.paused = false; this.over = false; if (document.pointerLockElement) document.exitPointerLock(); $('#hud').classList.remove('ended'); this.attract(); this.menuMain(); this.startMusic(); }
  matchOver(e, play) { if (!this.playing) { if (play === this.play) this.attract(); return; } this.over = true; const H = play.human, win = H.team === e.winner, s = play.g.score; this.audio.play(win ? 'match_win' : 'match_loss', { own: true }); this.hud.banner(win ? 'Victory' : 'Defeat', `${s[H.team]} : ${s[H.team === 'T' ? 'CT' : 'T']}`, win ? 'var(--t)' : '#ff6b52', 9); setTimeout(() => { if (this.over) { if (document.pointerLockElement) document.exitPointerLock(); $('#hud').classList.add('ended'); this.menuEnd(win, s, H); } }, 2600); }
  startMusic() { if (!this.music && this.audio.has('menu_music') && !this.playing) this.music = this.audio.loop('menu_music', { own: true }); }

  // ---------- menus ----------
  show(html) { const m = $('#menu'); m.innerHTML = `<div class="col">${html}</div>`; m.classList.remove('hide'); for (const b of m.querySelectorAll('button')) { b.addEventListener('mouseenter', () => this.audio.play('ui_hover', { own: true })); b.addEventListener('click', () => this.audio.play('ui_click', { own: true })); } return m; }
  seg(key, opts) { return `<div class="seg" data-k="${key}">${opts.map(([v, l, c]) => `<button data-v="${v}" class="${c || ''} ${String(this.set[key]) === String(v) ? 'on' : ''}" aria-pressed="${String(this.set[key]) === String(v)}">${l}</button>`).join('')}</div>`; }
  wire(m, acts) { for (const s of m.querySelectorAll('.seg')) for (const b of s.querySelectorAll('button')) b.onclick = () => { const k = s.dataset.k, v = b.dataset.v; this.set[k] = typeof DEFAULTS[k] === 'number' ? +v : v; for (const o of s.children) { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', o === b); } this.save(); if (k === 'quality') this.quality(v); }; for (const k in acts) { const b = m.querySelector(`[data-a="${k}"]`); if (b) b.onclick = acts[k]; } }
  menuMain() {
    const m = this.show(`<h1>CL<i>U</i>TCH</h1><p class="sub">5 versus 5 bomb defusal against bots</p>
      <div class="row"><label>Your side</label>${this.seg('team', [['CT', 'Counter-Terrorist', 'CT'], ['T', 'Terrorist', 'T'], ['auto', 'Random']])}</div>
      <div class="row"><label>Bot skill</label>${this.seg('diff', [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard'], ['expert', 'Expert']])}</div>
      <div class="row"><label>Match length</label>${this.seg('rounds', [[4, 'First to 4'], [7, 'First to 7'], [13, 'First to 13']])}</div>
      <button class="go" data-a="play">Play</button><button class="ghost" data-a="settings">Settings</button><button class="ghost" data-a="controls">Controls</button>`); this.wire(m, { play: () => this.start(), settings: () => this.menuSettings(() => this.menuMain()), controls: () => this.menuControls(() => this.menuMain()) });
  }
  menuPause() { const m = this.show(`<h1>Paused</h1><p class="sub">The match waits for you</p><button class="go" data-a="resume">Resume</button><button class="ghost" data-a="settings">Settings</button><button class="ghost" data-a="controls">Controls</button><button class="ghost" data-a="quit">Leave match</button>`); this.wire(m, { resume: () => this.resume(), settings: () => this.menuSettings(() => this.menuPause()), controls: () => this.menuControls(() => this.menuPause()), quit: () => this.quit() }); }
  menuEnd(win, s, H) { const o = H.team === 'T' ? 'CT' : 'T', k = H.stats, m = this.show(`<h1>${win ? 'Victory' : 'Defeat'}</h1><p class="sub">Final score ${s[H.team]} to ${s[o]}</p><p>${k.k} kills, ${k.d} deaths, ${k.a} assists, ${Math.round(k.dmg)} damage${k.mvp ? `, ${k.mvp} MVP` : ''}</p><button class="go" data-a="again">Play again</button><button class="ghost" data-a="menu">Main menu</button>`); this.wire(m, { again: () => this.start(), menu: () => this.quit() }); }
  menuSettings(back) {
    const s = this.set, r = (k, l, a, b, st, v, f = x => x) => `<span>${l}</span><input type="range" aria-label="${l}" data-r="${k}" min="${a}" max="${b}" step="${st}" value="${v}"><output>${f(v)}</output>`, pc = v => Math.round(v * 100) + '%';
    const m = this.show(`<h1 style="font-size:2.6em">Settings</h1><div class="row"><label>Graphics</label>${this.seg('quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])}</div>
      <div class="set">${r('sens', 'Mouse speed', 0.1, 6, 0.05, s.sens)}${r('zoomSens', 'Scoped speed', 0.3, 2, 0.05, s.zoomSens)}${r('volume', 'Volume', 0, 1, 0.01, s.volume, pc)}${r('music', 'Music', 0, 1, 0.01, s.music, pc)}${r('voice', 'Radio voices', 0, 1, 0.01, s.voice, pc)}</div>
      <div class="row"><label>Crosshair</label><div class="set">${r('cross.size', 'Length', 0, 24, 1, s.cross.size)}${r('cross.gap', 'Gap', -2, 16, 1, s.cross.gap)}${r('cross.thick', 'Thickness', 1, 6, 1, s.cross.thick)}<span>Colour</span><input type="color" aria-label="Crosshair colour" data-c="color" value="${s.cross.color}"><output></output></div></div>
      <label><input type="checkbox" data-b="cross.dot" ${s.cross.dot ? 'checked' : ''}> Centre dot</label><label><input type="checkbox" data-b="cross.dynamic" ${s.cross.dynamic ? 'checked' : ''}> Crosshair opens when you move or shoot</label><label><input type="checkbox" data-b="fullscreen" ${s.fullscreen ? 'checked' : ''}> Play in full screen (keeps Ctrl+W from closing the tab)</label><label><input type="checkbox" data-b="fps" ${s.fps ? 'checked' : ''}> Show frame rate</label><button class="go" data-a="back">Done</button>`);
    const put = (k, v) => { const [a, b] = k.split('.'); if (b) s[a][b] = v; else s[a] = v; this.save(); this.volumes(); if (this.hud) this.hud.cache.ch = ''; }; for (const i of m.querySelectorAll('[data-r]')) i.oninput = () => { put(i.dataset.r, +i.value); i.nextElementSibling.textContent = ['volume', 'music', 'voice'].includes(i.dataset.r) ? pc(+i.value) : i.value; }; for (const i of m.querySelectorAll('[data-b]')) i.onchange = () => put(i.dataset.b, i.checked); m.querySelector('[data-c]').oninput = e => put('cross.color', e.target.value); this.wire(m, { back });
  }
  menuControls(back) { const k = [['W A S D', 'Move'], ['Mouse', 'Aim, left button shoots, right button scopes or throws short'], ['Shift', 'Walk silently'], ['Ctrl or C', 'Crouch'], ['Space', 'Jump'], ['R', 'Reload'], ['E', 'Plant, defuse, pick up a weapon'], ['B', 'Buy menu: click, or press the column number then the item number'], ['1 2 3 4 5', 'Rifle, pistol, knife, grenades, bomb'], ['Q', 'Last weapon'], ['G', 'Drop weapon or bomb'], ['F', 'Inspect weapon'], ['Tab', 'Scoreboard'], ['Esc', 'Pause']], m = this.show(`<h1 style="font-size:2.6em">Controls</h1><div class="keys">${k.map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('')}</div><p class="sub" style="margin-top:.6em">Stop before you shoot: bullets go wide while you run. Sprays climb, so pull the mouse down.</p><button class="go" data-a="back">Back</button>`); this.wire(m, { back }); }
  quality(v) { const R = this.R; R.q = { ...QUALITY[v] }; R.sun.shadow.map?.dispose(); R.sun.shadow.map = null; R.sun.shadow.mapSize.set(R.q.shadow, R.q.shadow); this.resize(); }

  // ---------- input ----------
  bind() {
    addEventListener('resize', () => this.resize()); const active = () => this.playing && !this.paused && !this.over;
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && active() && !TEST) this.pause(); }); addEventListener('blur', () => { this.keys.clear(); this.mouse = 0; if (active() && !TEST) this.pause(); });
    addEventListener('beforeunload', e => { if (this.playing && !this.over && !TEST) { e.preventDefault(); e.returnValue = ''; } }); addEventListener('contextmenu', e => e.preventDefault()); addEventListener('pointerdown', () => { this.audio.resume(); this.startMusic(); }, { capture: true });
    addEventListener('keydown', e => { if (!this.playing) return; if (e.code === 'Escape') { if (active()) { e.preventDefault(); if (this.hud.buyOpen) this.hud.closeBuy(); else this.pause(); } return; } if (!active()) return; if (e.code.startsWith('F') && /^F\d/.test(e.code)) return; e.preventDefault(); if (!e.repeat) this.press(e.code); this.keys.add(e.code); }); addEventListener('keyup', e => { this.keys.delete(e.code); if (active()) e.preventDefault(); });
    addEventListener('mousemove', e => { if (active() && (document.pointerLockElement || TEST)) this.look(e.movementX, e.movementY); }); this.mouse = 0; addEventListener('mousedown', e => { if (!active()) return; if (!document.pointerLockElement && !TEST) { this.lock(); return; } e.preventDefault(); if (this.hud.buyOpen) { if (e.button === 0 && this.hud.hot) { this.play.g.buy(this.play.human, this.hud.hot); } else if (e.button === 2) this.hud.closeBuy(); return; } this.mouse |= 1 << e.button; const P = this.play, H = P.human; if (!H.alive) P.cycle(e.button === 2 ? -1 : 1); }); addEventListener('mouseup', e => { this.mouse &= ~(1 << e.button); });
    addEventListener('wheel', e => { if (!active() || this.hud.buyOpen) return; const P = this.play, p = P.human; if (!p.alive) return; const l = [1, 2, 3, 4, 5].filter(k => k === 4 ? p.inv[4].length : p.inv[k]), i = l.indexOf(p.slot); P.g.select(p, l[(i + (e.deltaY > 0 ? 1 : -1) + l.length) % l.length]); }, { passive: true });
  }
  look(dx, dy) { if (this.hud.buyOpen) { if (this.hud.moveCursor(dx, dy)) this.audio.play('ui_hover', { own: true }); return; } const P = this.play, p = P.human; if (!p?.alive || Math.abs(dx) > 1500 || Math.abs(dy) > 1500) return; const k = 0.022 * Math.PI / 180 * this.set.sens * P.zoomScale * (p.zoom ? this.set.zoomSens : 1); p.yaw = ((p.yaw - dx * k + Math.PI * 3) % (Math.PI * 2)) - Math.PI; p.pitch = Math.max(-1.55, Math.min(1.55, p.pitch - dy * k)); }
  press(c) {
    const P = this.play, g = P.g, p = P.human, h = this.hud; if (h.buyOpen) { if (c === 'KeyB') h.closeBuy(); else if (/^Digit[1-9]$/.test(c)) { const id = h.buyKeyPress(+c[5], p.team); if (id) g.buy(p, id); } return; } if (c === 'KeyB') { if (g.canBuy(p)) h.openBuy(g, p); else if (p.alive) { h.banner(g.liveT >= 20 ? 'Buy time is over' : 'You can only buy at your spawn', '', '#fff', 1.4); this.audio.play('buy_fail', { own: true }); } return; }
    if (!p.alive) { if (c === 'Space') P.third = !P.third; return; } if (/^Digit[1-5]$/.test(c)) g.select(p, +c[5]); else if (c === 'KeyQ') g.select(p, p.lastSlot); else if (c === 'KeyG') { if (p.slot !== 3 && p.slot !== 4) g.drop(p, p.slot); } else if (c === 'KeyF') P.vm.inspect?.();
  }
  command() { const P = this.play, p = P?.human; if (!p || !this.playing) return; const k = this.keys, c = p.cmd, off = this.paused || this.over, on = (...a) => !off && a.some(x => k.has(x)); c.f = (on('KeyW', 'ArrowUp') ? 1 : 0) - (on('KeyS', 'ArrowDown') ? 1 : 0); c.s = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0); c.jump = on('Space') && p.alive; c.duck = on('ControlLeft', 'ControlRight', 'KeyC'); c.walk = on('ShiftLeft', 'ShiftRight'); c.reload = on('KeyR'); c.use = on('KeyE'); const m = off || this.hud.buyOpen ? 0 : this.mouse; c.fire = !!(m & 1); c.fire2 = !!(m & 4); if (this.hud.buyOpen) { if (!P.g.canBuy(p)) this.hud.closeBuy(); else this.hud.drawBuy(P.g, p); } }

  resize() { this.R.setSize(innerWidth, innerHeight); if (this.hud) this.hud.cache.ch = ''; }
  loop(t) {
    requestAnimationFrame(x => this.loop(x)); const raw = (t - this.last) / 1000; this.last = t; if (raw <= 0) return; const dt = Math.min(0.06, raw); if (this.manual) return; this.tick(dt); this.adapt(raw);
  }
  tick(dt) { const a = performance.now(); this.command(); this.play.frame(dt, this.paused); const b = performance.now(); this.R.render(this.paused ? 0 : dt); this.cpu = (this.cpu || 0) * 0.95 + (b - a) * 0.05; this.gpuSubmit = (this.gpuSubmit || 0) * 0.95 + (performance.now() - b) * 0.05; }
  adapt(raw) { // lowers the internal resolution when the graphics card cannot keep up
    if (document.hidden || raw > 0.25 || this.play !== this.seenPlay) { this.seenPlay = this.play; this.times = []; this.skip = 200; return; } if (this.skip-- > 0) return; const L = this.times; L.push(raw * 1000); if (L.length < 110) return; L.sort((a, b) => a - b); const ms = this.frameMs = L[60]; L.length = 0; /* typical frame, hitches ignored */ const q = this.R.q, top = QUALITY[this.set.quality]?.scale || 1; if (ms > 19.5 && q.scale > 0.6) { q.scale = Math.max(0.6, q.scale - 0.1); this.failed = Math.min(this.failed || 9, q.scale + 0.1); this.resize(); } else if (ms < 17.2 && q.scale < top && q.scale + 0.1 < (this.failed || 9) - 0.01) { if ((this.good = (this.good || 0) + 1) > 4) { this.good = 0; q.scale = Math.min(top, q.scale + 0.1); this.resize(); } } else this.good = 0;
  }
}

const app = window.app = new App();
app.boot().catch(e => { console.error(e.stack || e); $('#loadMsg').textContent = `Clutch could not start: ${e.message}\nIt needs a recent version of Chrome, Edge or Firefox with hardware acceleration turned on.`; window.__ready = true; });
