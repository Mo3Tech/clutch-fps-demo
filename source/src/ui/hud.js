// Heads-up display: plain DOM, updated only when a value really changes.
import { WEAPONS, GEAR, BUY_MENU, RULES, inaccuracy } from '../sim/weapons-data.js';
import { angDiff } from '../sim/game.js';

const SVG = {
  hp: '<svg viewBox="0 0 24 24"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/></svg>', ap: '<svg viewBox="0 0 24 24"><path d="M12 2l9 3v7c0 5-4 8.500-9 10-5-1.500-9-5-9-10V5z"/></svg>',
  helmet: '<svg viewBox="0 0 24 24"><path d="M12 3c-5.500 0-9 4-9 9v4h5l2-3h11c0-6-4-10-9-10zM3 18h6v2H3z"/></svg>', hs: '<svg viewBox="0 0 24 24"><path d="M12 2a8 8 0 0 0-5 14v4h3v-2h1v2h2v-2h1v2h3v-4a8 8 0 0 0-5-14zM9 9.500a1.800 1.800 0 1 1 0 3.600 1.800 1.800 0 0 1 0-3.600zm6 0a1.800 1.800 0 1 1 0 3.600 1.800 1.800 0 0 1 0-3.600z"/></svg>',
  wall: '<svg viewBox="0 0 24 24"><path d="M10 3h4v18h-4zM2 11h6v2H2zm14 0h2V8l5 4-5 4v-3h-2z"/></svg>', smoke: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 0 1-.6-9.900A6 6 0 0 1 18 9a4.500 4.500 0 0 1-.5 9z"/></svg>', blind: '<svg viewBox="0 0 24 24"><path d="M3 4l17 17-1.400 1.400L15 19c-6 2-11-2-13-7 .8-2 2-3.800 3.700-5.200L1.600 5.400zM12 5c5 0 9 3 10 7a13 13 0 0 1-3 4.600L8.700 5.700C9.700 5.200 10.800 5 12 5z"/></svg>',
  skull: '<svg viewBox="0 0 24 24"><path d="M12 2a9 9 0 0 0-5 16v3h10v-3a9 9 0 0 0-5-16zM8.500 9.500a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>', kit: '<svg viewBox="0 0 24 24"><path d="M14 3l-1 6-2 2L4 18l2 3 7-7 2-2 6-1-4-2-1-2z"/></svg>'
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RADIO = { enemy_spotted: 'Enemy spotted', need_backup: 'Need backup', rush_a: 'Go A, go go go', rush_b: 'Rush B, go go go', go: 'Go go go', cover_me: 'Cover me, planting', defusing: 'I am defusing', flash_out: 'Flash out', smoke_out: 'Smoke out', fire_in_the_hole: 'Fire in the hole', nice_shot: 'Nice shot', i_have_the_bomb: 'I have the bomb', last_man: 'Last man standing' };

export class Hud {
  constructor(root, icons, settings) {
    this.root = root; this.icons = icons; this.set = settings; this.cache = {};
    root.innerHTML = `<div id="names"></div><div id="scope" class="hide"></div><div id="cross"><i></i><i></i><i></i><i></i><i></i></div><div id="dirs"></div>
      <div id="top"><div class="side ct" id="avCT"></div><div id="clock"><b id="sCT">0</b><div><div id="time">0:00</div><div id="roundNo"></div></div><b id="sT">0</b></div><div class="side t" id="avT"></div></div>
      <div id="radarBox"><canvas id="radar" width="300" height="300"></canvas></div><div id="place"></div><div id="money"></div>
      <div id="vital"><div class="v hp">${SVG.hp}<div><b id="hp">100</b><s><u id="hpb"></u></s></div></div><div class="v ap"><span id="aic">${SVG.ap}</span><div><b id="ap">0</b><s><u id="apb"></u></s></div></div></div>
      <div id="right"><div id="inv"></div><div id="wname"></div><div id="ammo"></div></div><div id="feed"></div><div id="radio"></div><div id="banner" style="opacity:0"></div><div id="hint" class="hide"></div><div id="prog" class="hide"><p></p><s><u></u></s></div><div id="spec" class="hide"></div><div id="score" class="hide"></div><div id="buy" class="hide"></div><div id="cur" class="hide"><svg viewBox="0 0 24 24"><path d="M4 2l15 11-7 1-4 7z" fill="#fff" stroke="#000"/></svg></div><div id="fps"></div>`;
    this.$ = id => this.els?.[id] || ((this.els ||= {})[id] = root.querySelector('#' + id)); this.cross = [...root.querySelectorAll('#cross i')]; this.tags = []; this.dirs = []; this.bannerT = 0; this.cx = innerWidth / 2; this.cy = innerHeight / 2; this.fpsT = 0; this.fpsN = 0; this.chSize = 0;
  }
  txt(id, v) { if (this.cache[id] === v) return; this.cache[id] = v; this.$(id).textContent = v; }
  html(id, v) { if (this.cache[id] === v) return; this.cache[id] = v; this.$(id).innerHTML = v; }
  cls(id, c, on) { const k = id + '.' + c; if (this.cache[k] === on) return; this.cache[k] = on; this.$(id).classList.toggle(c, on); }
  sty(id, p, v) { const k = id + ':' + p; if (this.cache[k] === v) return; this.cache[k] = v; this.$(id).style.setProperty(p, v); }

  // ---------- messages ----------
  banner(title, sub = '', color = '#fff', secs = 3) { const b = this.$('banner'); b.style.setProperty('--c', color); b.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`; b.style.opacity = 1; this.bannerT = secs; }
  feed(e, human) {
    const d = document.createElement('div'), ic = e.id === 'fall' || e.id === 'bomb' || e.id === 'fire' ? SVG.skull : `<img src="${this.icons[e.id] || ''}" alt="">`; d.className = 'k' + (human && (e.by === human || e.v === human || e.assist === human) ? ' mine' : '');
    d.innerHTML = `${e.by && e.by !== e.v ? `${e.blind ? SVG.blind : ''}<span class="${e.by.team}">${esc(e.by.name)}${e.assist ? ` + ${esc(e.assist.name)}` : ''}</span>` : ''}${ic}${e.smoke ? SVG.smoke : ''}${e.wall ? SVG.wall : ''}${e.hs ? SVG.hs : ''}<span class="${e.v.team}">${esc(e.v.name)}</span>`;
    const f = this.$('feed'); f.append(d); while (f.children.length > 6) f.firstChild.remove(); setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 500); }, d.classList.contains('mine') ? 9000 : 6000);
  }
  radio(p, line) { const d = document.createElement('div'); d.innerHTML = `<span class="${p.team}">${esc(p.name)}</span>${p.zone ? ` <small>@ ${esc(p.zone)}</small>` : ''}: ${RADIO[line] || esc(line)}`; const r = this.$('radio'); r.append(d); while (r.children.length > 5) r.firstChild.remove(); setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 600); }, 5000); }
  hitFrom(ang) { const d = document.createElement('div'); d.className = 'hitdir'; d.style.position = 'absolute'; this.$('dirs').append(d); this.dirs.push({ d, ang, t: 1 }); }
  clear() { this.$('feed').innerHTML = ''; this.$('radio').innerHTML = ''; for (const q of this.dirs) q.d.remove(); this.dirs.length = 0; }

  // ---------- per frame ----------
  update(g, me, human, cam, dt, o) {
    const b = g.bomb; this.fpsT += dt; this.fpsN++; if (this.fpsT > 0.5) { this.txt('fps', this.set.fps ? Math.round(this.fpsN / this.fpsT) + ' FPS' : ''); this.fpsT = this.fpsN = 0; }
    this.txt('sCT', String(g.score.CT)); this.txt('sT', String(g.score.T)); const tl = g.phase === 'freeze' ? g.phaseT : g.phase === 'live' ? g.roundTime : Math.max(0, g.phaseT), s = Math.max(0, Math.ceil(tl));
    this.txt('time', b?.planted && g.phase === 'live' ? 'BOMB' : `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`); this.cls('time', 'red', g.phase === 'live' && (!!b?.planted || s <= 10)); this.txt('roundNo', g.phase === 'freeze' ? 'Buy phase' : `Round ${g.round}`);
    for (const team of ['CT', 'T']) this.html('av' + team, g.players.filter(p => p.team === team).map(p => `<div class="av ${p.alive ? '' : 'dead'} ${p === human ? 'me' : ''}" style="--c:var(--${team.toLowerCase()})">${esc(p.name.slice(0, 2).toUpperCase())}${human && p.team === human.team && p.inv[5] ? '<em>C4</em>' : ''}</div>`).join(''));
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) this.$('banner').style.opacity = 0; }
    for (const q of [...this.dirs]) { q.t -= dt * 1.1; if (q.t <= 0) { q.d.remove(); this.dirs.splice(this.dirs.indexOf(q), 1); continue; } q.d.style.opacity = Math.min(1, q.t * 1.5); q.d.style.transform = `rotate(${-angDiff(q.ang, me.yaw)}rad)`; }
    const alive = me.alive, spect = me !== human;
    this.cls('vital', 'hide', !alive); this.cls('right', 'hide', !alive); this.cls('cross', 'hide', !alive || o.scoped || g.curW(me).zoom && !me.zoom || !!this.buyOpen);
    if (alive) {
      this.txt('hp', String(Math.max(0, me.hp))); this.sty('hpb', 'transform', `scaleX(${Math.max(0, me.hp) / 100})`); this.cls('vital', 'low', me.hp <= 25); this.txt('ap', String(Math.ceil(me.armor))); this.sty('apb', 'transform', `scaleX(${me.armor / 100})`); this.html('aic', me.helmet && me.armor > 0 ? SVG.helmet : SVG.ap);
      const w = g.curW(me), c = g.cur(me), ic = id => `<img src="${this.icons[id]}" alt="">`; this.html('ammo', w.clip ? `<b>${c.clip}</b><span>/ ${c.reserve}</span>` : ''); this.cls('ammo', 'low', !!w.clip && c.clip <= w.clip * 0.2); this.txt('wname', w.name);
      const nad = me.inv[4]; this.html('inv', [1, 2, 3].map(k => me.inv[k] ? `<div class="slot ${me.slot === k ? 'on' : ''}">${ic(me.inv[k].id)}<kbd>${k}</kbd></div>` : '').join('') + (nad.length ? `<div class="slot ${me.slot === 4 ? 'on' : ''}"><span class="n">${nad.map((n, i) => `<img src="${this.icons[n]}" class="${me.slot === 4 && i !== me.nadeIndex ? 'off' : ''}" alt="">`).join('')}</span><kbd>4</kbd></div>` : '') + (me.inv[5] ? `<div class="slot ${me.slot === 5 ? 'on' : ''}">${ic('c4')}<kbd>5</kbd></div>` : ''));
      this.crosshair(g, me, w, dt);
    }
    this.html('money', human && human.alive ? `$${human.money}${g.canBuy(human) ? '<small>B to buy</small>' : ''}` : ''); this.txt('place', alive ? me.zone || '' : '');
    this.html('spec', spect && alive ? `<b style="--c:var(--${me.team.toLowerCase()})">${esc(me.name)}</b><div>Spectating. Click for the next player, Space for ${o.third ? 'first' : 'third'} person.</div>` : ''); this.cls('spec', 'hide', !(spect && alive)); this.sty('spec', '--c', `var(--${me.team.toLowerCase()})`);
    const pr = alive && (me.planting > 0 ? ['Planting the bomb', me.planting / RULES.plant] : me.defusing > 0 ? [me.kit ? 'Defusing with kit' : 'Defusing without kit', me.defusing / (me.kit ? RULES.defuseKit : RULES.defuse)] : null); this.cls('prog', 'hide', !pr); if (pr) { const q = this.$('prog'); q.firstElementChild.textContent = pr[0]; q.querySelector('u').style.transform = `scaleX(${Math.min(1, pr[1])})`; }
    this.hint(g, me, human); this.radar(g, me, human); this.names(g, me, cam); if (o.score) this.scoreboard(g, human); this.cls('score', 'hide', !o.score);
  }
  hint(g, me, h) {
    let t = ''; if (h && me === h && h.alive && g.phase === 'live' && !this.buyOpen) { const b = g.bomb; if (h.team === 'T' && h.inv[5] && g.inSite(h) && !h.planting) t = 'Hold E to plant the bomb'; else if (b?.planted && h.team === 'CT' && !b.done && !h.defusing && Math.hypot(b.x - h.x, b.z - h.z) < 62 && Math.abs(b.y - h.y) < 50) t = 'Look at the bomb and hold E to defuse'; else { for (const i of g.items) if (i.id !== 'c4' && Math.hypot(i.x - h.x, i.z - h.z) < 60 && Math.abs(i.y - h.y) < 60 && h.inv[WEAPONS[i.id].slot]) { t = `E to pick up ${WEAPONS[i.id].name}`; break; } } }
    this.txt('hint', t); this.cls('hint', 'hide', !t);
  }
  crosshair(g, p, w, dt) {
    const C = this.set.cross, k = innerHeight / 1080, len = C.size * k, th = Math.max(1, Math.round(C.thick * k)); let gap = C.gap * k; if (C.dynamic && w.dmg) { const r = inaccuracy(p, w, false) * innerHeight / 2 / Math.tan(0.6435); this.chSize += (Math.min(r, 90 * k) - this.chSize) * Math.min(1, dt * 22); gap += this.chSize * 0.8; }
    const key = [gap.toFixed(1), len, th, C.color, C.dot].join(); if (this.cache.ch === key) return; this.cache.ch = key; this.$('cross').style.setProperty('--ch', C.color); const q = this.cross, h = th / 2, set = (e, x, y, a, b) => { e.style.cssText = `left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.round(a)}px;height:${Math.round(b)}px`; }; set(q[0], -h, -gap - len, th, len); set(q[1], -h, gap, th, len); set(q[2], -gap - len, -h, len, th); set(q[3], gap, -h, len, th); set(q[4], -h, -h, C.dot ? th : 0, C.dot ? th : 0); if (!C.dot) q[4].style.display = 'none';
  }
  names(g, me, cam) { // teammate markers, visible through walls like in most tactical shooters
    let n = 0; const box = this.$('names'); for (const p of g.players) { if (p === me || !p.alive || p.team !== me.team) continue; const v = cam.project(p.x, p.y + 84 - 16 * p.duck, p.z); if (!v) continue; let t = this.tags[n]; if (!t) { t = this.tags[n] = document.createElement('div'); t.className = 'tag'; box.append(t); } n++; const key = p.id + '|' + (v.d < 1500); if (t._k !== key) { t._k = key; t.style.setProperty('--c', `var(--${p.team.toLowerCase()})`); t.textContent = v.d < 1500 ? p.name : ''; } t.style.display = ''; t.style.opacity = v.centre < 0.12 ? 1 : 0.55; t.style.transform = `translate(${v.x.toFixed(1)}px,${v.y.toFixed(1)}px) translate(-50%,-100%)`; } for (let i = n; i < this.tags.length; i++) this.tags[i].style.display = 'none';
  }

  // ---------- radar ----------
  buildRadar(nav, map) {
    const c = this.map = document.createElement('canvas'); c.width = c.height = 1024; const x = c.getContext('2d'), P = v => (v + 2048) / 4; for (const pass of [0, 1]) for (let k = 0; k < nav.count; k++) { const h = Math.max(0, Math.min(1, (nav.y[k] + 96) / 192)), v = 92 + h * 92 | 0; x.fillStyle = pass ? `rgb(${v},${v * 0.97 | 0},${v * 0.9 | 0})` : 'rgba(8,9,11,.95)'; const s = pass ? 9 : 17; x.fillRect(P(nav.x[k]) - s / 2, P(nav.z[k]) - s / 2, s, s); }
    x.font = '700 62px Bahnschrift, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; for (const k of ['A', 'B']) { const q = map.sites[k].zone; x.fillStyle = 'rgba(226,92,60,.30)'; x.fillRect(P(q[0]), P(q[1]), (q[2] - q[0]) / 4, (q[3] - q[1]) / 4); this.sites ??= {}; this.sites[k] = [(q[0] + q[2]) / 2, (q[1] + q[3]) / 2]; }
  }
  radar(g, me, human) {
    const c = this.$('radar'), x = this.rx || (this.rx = c.getContext('2d')), W = c.width, k = 0.62, cs = Math.cos(me.yaw), sn = Math.sin(me.yaw); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, W); if (!this.map) return; x.save(); x.translate(W / 2, W / 2); x.rotate(me.yaw); x.scale(k, k); x.drawImage(this.map, -(me.x + 2048) / 4, -(me.z + 2048) / 4); x.restore();
    const at = (px, pz, clampIt) => { let dx = (px - me.x) / 4 * k, dz = (pz - me.z) / 4 * k, a = dx * cs - dz * sn, b = dx * sn + dz * cs; const l = Math.hypot(a, b), m = W / 2 - 12; if (clampIt && l > m) { a *= m / l; b *= m / l; } return [W / 2 + a, W / 2 + b]; };
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '700 30px Bahnschrift, sans-serif'; x.fillStyle = '#ff7c5c'; for (const s in this.sites) { const q = at(...this.sites[s], true); x.fillText(s, q[0], q[1]); }
    const now = g.time; for (const s of g.smokes) { const q = at(s.x, s.z); x.fillStyle = 'rgba(205,208,212,.6)'; x.beginPath(); x.arc(q[0], q[1], 150 / 4 * k, 0, 7); x.fill(); } for (const f of g.fires) { const q = at(f.x, f.z); x.fillStyle = 'rgba(255,120,30,.55)'; x.beginPath(); x.arc(q[0], q[1], 130 / 4 * k, 0, 7); x.fill(); }
    const c4 = g.bomb?.planted ? g.bomb : g.items.find(i => i.id === 'c4'); if (c4 && (g.bomb?.planted || me.team === 'T')) { const q = at(c4.x, c4.z, true); x.fillStyle = Math.sin(now * 9) > 0 || !g.bomb ? '#ff4a36' : '#fff'; x.fillRect(q[0] - 6, q[1] - 5, 12, 10); }
    for (const p of g.players) { const mate = p.team === me.team; if (!p.alive) continue; if (!mate && !(now - (p.spotted ?? -9) < 1.2)) continue; const q = at(p.x, p.z, mate), a = -angDiff(p.yaw, me.yaw); x.save(); x.translate(q[0], q[1]); x.rotate(a); x.fillStyle = mate ? (p === me ? '#fff' : p.team === 'T' ? '#e9b44c' : '#7db4ff') : '#ff3a2c'; x.beginPath(); x.moveTo(0, -13); x.lineTo(6.5, -4); x.arc(0, 0, 7.5, -0.55, Math.PI + 0.55); x.closePath(); x.fill(); x.restore(); if (mate && p.inv[5]) { x.fillStyle = '#ff4a36'; x.fillRect(q[0] - 3, q[1] - 3, 6, 6); } }
  }

  // ---------- scoreboard, buy menu ----------
  scoreboard(g, human) {
    const t = team => `<h3 style="--c:var(--${team.toLowerCase()})"><span>${team === 'T' ? 'Terrorists' : 'Counter-Terrorists'}</span><span>${g.score[team]}</span></h3><table><tr><th>Player</th><th>Money</th><th>K</th><th>D</th><th>A</th><th>HS%</th><th>Damage</th><th>MVP</th></tr>${g.players.filter(p => p.team === team).sort((a, b) => b.stats.k - a.stats.k || b.stats.dmg - a.stats.dmg).map(p => `<tr class="${p === human ? 'me' : ''} ${p.alive ? '' : 'dead'}"><td>${esc(p.name)}${p.bot ? '' : ' ★'}</td><td>${!human || p.team === human.team ? '$' + p.money : ''}</td><td>${p.stats.k}</td><td>${p.stats.d}</td><td>${p.stats.a}</td><td>${p.stats.k ? Math.round(p.stats.hs / p.stats.k * 100) : 0}</td><td>${Math.round(p.stats.dmg)}</td><td>${p.stats.mvp || ''}</td></tr>`).join('')}</table>`;
    this.html('score', t('CT') + t('T') + `<div class="hist">${g.history.map((h, i) => { const swapped = i >= g.half, win = h.winner; return `<i style="--c:var(--${win.toLowerCase()})">${{ elim: '☠', bomb: '✸', defuse: '✓', time: '◷' }[h.reason]}</i>`; }).join('')}</div>`);
  }
  openBuy(g, p) { this.buyOpen = true; this.col = 0; this.cx = innerWidth / 2; this.cy = innerHeight * 0.45; this.$('buy').classList.remove('hide'); this.$('cur').classList.remove('hide'); this.drawBuy(g, p); this.moveCursor(0, 0); }
  closeBuy() { this.buyOpen = false; this.$('buy').classList.add('hide'); this.$('cur').classList.add('hide'); }
  drawBuy(g, p) {
    const GI = { kevlar: SVG.ap, helmet: SVG.helmet, kit: SVG.kit }, key = [p.money, p.armor | 0, p.helmet, p.kit, p.inv[1]?.id, p.inv[2]?.id, p.inv[4].join(), this.col].join(); if (key === this.buyKey && this.$('buy').innerHTML) return; this.buyKey = key;
    this.$('buy').innerHTML = `<header><b>Buy</b><span class="m">$${p.money}</span></header><div class="cols">${BUY_MENU.map((c, i) => { let n = 0; return `<div><h4><kbd>${i + 1}</kbd>${c.title}</h4>${c.items.map(id => { const d = WEAPONS[id] || GEAR[id]; if (d.team && d.team !== p.team) return ''; n++; const why = g.blockReason(p, id), own = id === 'kevlar' ? p.armor >= 100 : id === 'helmet' ? p.helmet : id === 'kit' ? p.kit : d.nade ? p.inv[4].includes(id) : p.inv[d.slot]?.id === id, cnt = d.nade ? p.inv[4].filter(x => x === id).length : 0; return `<button class="it ${why && !own ? 'no' : ''} ${own ? 'own' : ''}" data-id="${id}" style="--c:var(--${p.team.toLowerCase()})">${GI[id] ? GI[id].replace('<svg', '<svg class="big"') : `<img src="${this.icons[id]}" alt="">`}<span class="nm">${d.name}${cnt > 1 ? ' ×' + cnt : ''}</span>${this.col === i + 1 ? `<span class="no" style="opacity:1;position:absolute">${n}</span>` : ''}<span class="p">$${g.price(p, id)}</span></button>`; }).join('')}</div>`; }).join('')}</div>`; this.hover();
  }
  moveCursor(dx, dy) { this.cx = Math.max(4, Math.min(innerWidth - 4, this.cx + dx)); this.cy = Math.max(4, Math.min(innerHeight - 4, this.cy + dy)); this.$('cur').style.transform = `translate(${this.cx}px,${this.cy}px)`; this.hover(); }
  hover() { let hit = null; for (const e of this.$('buy').querySelectorAll('.it')) { const r = e.getBoundingClientRect(), on = this.cx >= r.left && this.cx <= r.right && this.cy >= r.top && this.cy <= r.bottom; if (e.classList.contains('hot') !== on) e.classList.toggle('hot', on); if (on) hit = e.dataset.id; } const ch = hit !== this.hot; this.hot = hit; return ch && !!hit; }
  buyKeyPress(n, team) { if (!this.col) { if (n >= 1 && n <= BUY_MENU.length) this.col = n; return null; } const l = BUY_MENU[this.col - 1].items.filter(id => { const d = WEAPONS[id] || GEAR[id]; return !d.team || d.team === team; }); this.col = 0; return l[n - 1] || null; }
}
