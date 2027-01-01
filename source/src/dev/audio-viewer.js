// Test page of the audio module: a clickable sound board, plus measurements that run without speakers.
//   window.measure()   every decoded sound: length, onset, peak, loudness, spectral centroid, loop seam
//   window.tests()     placement, distance, occlusion, limiter, reverb, deafening, voice cap (OfflineAudioContext)
//   window.pcm(id)     decoded samples as base64 Float32, for plots outside the browser
import { AudioSystem, SOUND_NAMES } from '../audio/audio.js';
import INDEX from '../../assets/audio/bank.json';

const RATE = 48000, dB = v => 20 * Math.log10(Math.max(1e-9, v)), r1 = v => Math.round(v * 10) / 10;
const audio = new AudioSystem();
window.audio = audio;

const peakOf = (x, a = 0, b = x.length) => { let p = 0; for (let i = a; i < b; i++) p = Math.max(p, Math.abs(x[i])); return p; };
const rmsOf = (x, a = 0, b = x.length) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, b - a)); };
function bands(x, a, n = 8192) {                                   // share of energy below 250, 250-2500, above; centroid in Hz
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (x[a + i] || 0) * (.5 - .5 * Math.cos(2 * Math.PI * i / n));
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
    const w = -2 * Math.PI * k / len, c = Math.cos(w), s = Math.sin(w), p = i + k, q = p + len / 2, r = re[q] * c - im[q] * s, m = re[q] * s + im[q] * c;
    re[q] = re[p] - r; im[q] = im[p] - m; re[p] += r; im[p] += m;
  }
  let sum = 0, mom = 0, lo = 0, hi = 0;
  for (let k = 1; k < n / 2; k++) { const e = re[k] ** 2 + im[k] ** 2, f = k * RATE / n; sum += e; mom += e * f; if (f < 250) lo += e; if (f > 2500) hi += e; }
  return { centroid: Math.round(mom / (sum || 1)), low: Math.round(100 * lo / (sum || 1)), high: Math.round(100 * hi / (sum || 1)) };
}

window.measure = () => Object.entries(INDEX.sounds).map(([id, e]) => {
  const b = audio.buffers.get(id);
  if (!b) return { id, missing: true };
  const x = b.getChannelData(0), p = peakOf(x);
  let on = 0; while (on < x.length && Math.abs(x[on]) < p * .1) on++;
  let at = on; for (let i = on; i < x.length; i++) if (Math.abs(x[i]) >= p * .999) { at = i; break; }
  let end = x.length - 1; while (end > 0 && Math.abs(x[end]) < p * .003) end--;
  let loud = 0; const w = Math.min(x.length, 2400); for (let i = 0; i + w <= x.length; i += 480) loud = Math.max(loud, rmsOf(x, i, i + w));
  const o = { id, kind: e[3], ms: Math.round(x.length / RATE * 1000), extra: x.length - e[2], onset: r1(on / 48), peakAt: r1(at / 48), peak: r1(dB(p)), rms50: r1(dB(loud)), end: Math.round(end / 48), last: r1(dB(peakOf(x, x.length - 48))), ...bands(x, Math.max(0, on - 240)) };
  if (e[5] != null) {                                              // seam: step across the loop point compared with normal steps
    const a = e[5], z = e[6]; let step = 0; for (let i = a + 1; i < z; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
    let diff = 0, ref = 0; for (let i = -400; i < 400; i++) { diff += (x[a + i] - x[z + i]) ** 2; ref += x[a + i] ** 2; }
    o.loop = [a, z]; o.seamStep = Math.abs(x[a] - x[z - 1]) / step; o.seamDiff = r1(10 * Math.log10(diff / (ref || 1))); o.seamRms = r1(dB(rmsOf(x, z - 2400, z) / rmsOf(x, a, a + 2400)));
  }
  return o;
});
window.pcm = id => { const x = audio.buffers.get(id).getChannelData(0), b = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };

// Renders `script(audio)` offline and returns both channels.
window.render = render;
async function render(seconds, script) {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * RATE), RATE), a = new AudioSystem({ context: ctx, buffers: audio.buffers });
  await a.init();
  a.setListener(0, 64, 0, 0, 0);
  const random = Math.random; Math.random = () => .5;               // same variation and pitch in every run
  try { await script(a, ctx); } finally { Math.random = random; }
  const out = await ctx.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
const level = ([l, r]) => ({ L: r1(dB(rmsOf(l))), R: r1(dB(rmsOf(r))), peak: r1(dB(Math.max(peakOf(l), peakOf(r)))) });

window.tests = async () => {
  const T = {};
  const LEAD = .25, late = o => ({ ...o, delay: LEAD }), cutLead = o => o.map(ch => ch.subarray(LEAD * RATE));   // a fresh compressor fades in
  const at = async (name, o, s = 1) => cutLead(await render(s + LEAD, a => { a.play(name, late(o)); }));
  const D = 300, dirs = { front: [0, -D], right: [D, 0], back: [0, D], left: [-D, 0] };
  for (const n of ['step_stone', 'fire_ak47']) { T['place ' + n] = {}; for (const [k, [x, z]] of Object.entries(dirs)) T['place ' + n][k] = level(await at(n, { x, y: 64, z })); }
  T['yaw 90 left, source at -x is ahead'] = level(await render(1, a => { a.setListener(0, 64, 0, Math.PI / 2, 0); a.play('step_stone', { x: -300, y: 64, z: 0, delay: LEAD }); }));
  T['yaw 90 left, source at -z is right'] = level(await render(1, a => { a.setListener(0, 64, 0, Math.PI / 2, 0); a.play('step_stone', { x: 0, y: 64, z: -300, delay: LEAD }); }));
  T.distance = {};
  for (const n of ['step_stone', 'fire_ak47', 'fire_usp', 'he_explode', 'c4_beep', 'hit_stone', 'mag_in']) {
    T.distance[n] = {};
    for (const d of [50, 200, 500, 800, 1100, 2000, 4000]) { const o = await at(n, { x: 0, y: 64, z: -d }, 1.6); T.distance[n][d] = [r1(dB(Math.max(rmsOf(o[0], 0, 9600), rmsOf(o[1], 0, 9600)))), bands(o[0], 0, 32768).centroid]; }
  }
  T.occlusion = {};
  for (const n of ['fire_ak47', 'step_stone']) { T.occlusion[n] = {}; for (const c of [0, .25, .5, .75, 1]) { const o = await at(n, { x: 0, y: 64, z: -400, occlusion: c }); T.occlusion[n][c] = [r1(dB(rmsOf(o[0], 0, 14400))), bands(o[0], 0, 16384).centroid]; } }
  T.own = {}; for (const n of ['fire_ak47', 'fire_awp', 'step_stone', 'fire_usp', 'mag_in', 'ui_click', 'kill']) T.own[n] = level(await at(n, { own: true }));
  const guns = SOUND_NAMES.filter(n => n.startsWith('fire_'));
  const clipped = o => Math.max(...o.map(ch => { let run = 0, most = 0; for (const v of ch) { run = Math.abs(v) >= .999 ? run + 1 : 0; most = Math.max(most, run); } return most; }));
  const twelve = await render(2, a => { for (let i = 0; i < 12; i++) a.play(guns[i % guns.length], { x: Math.cos(i) * 150, y: 64, z: Math.sin(i) * 150, delay: LEAD }); });
  T['12 guns at once'] = { ...level(twelve), clippedRun: clipped(twelve) };
  const worst = await render(2, a => { for (let i = 0; i < 12; i++) a.play('fire_awp', { own: true, delay: LEAD }); a.play('c4_explode', { x: 20, y: 64, z: 0, delay: LEAD }); });
  T['12 own AWPs + bomb'] = { ...level(worst), clippedRun: clipped(worst) };
  T['one own ak, peak'] = level(await at('fire_ak47', { own: true }));
  T.rooms = {};
  for (const room of ['open', 'street', 'indoor', 'tunnel']) { const o = await render(2.5, a => { a.setRoom(room); a.play('fire_p250', { x: 0, y: 64, z: -200, delay: .9 }); }); const s = Math.round(.9 * RATE); T.rooms[room] = { hit: r1(dB(rmsOf(o[0], s, s + 4800))), 'after 300 ms': r1(dB(rmsOf(o[0], s + 14400, s + 19200))), 'after 800 ms': r1(dB(rmsOf(o[0], s + 38400, s + 43200))) }; }
  const loud = a => { a.loop('fire', { x: 0, y: 64, z: -60, gain: 3 }); };
  const deaf = await render(5, a => { loud(a); a.deafen(4, 1); }), clear = await render(5, a => { loud(a); });
  T.deafen = Object.fromEntries([.2, 1, 2, 3, 3.9, 4.8].map(t => { const i = t * RATE | 0; return [t, { deaf: r1(dB(rmsOf(deaf[0], i, i + 4800))), normal: r1(dB(rmsOf(clear[0], i, i + 4800))), centroid: bands(deaf[0], i).centroid }]; }));
  const capped = await render(.3, a => { for (let i = 0; i < 90; i++) a.play('hit_metal', { x: 100 + i * 20, y: 64, z: 0, delay: i * .016 }); T['voices after 90 plays'] = a.voices.filter(v => !v.dead).length; });
  T['voices cap level'] = level(capped);
  T.missing = SOUND_NAMES.filter(n => !audio.has(n));
  return T;
};

// ---------------------------------------------------------------- sound board
function board() {
  document.body.style.cssText = 'margin:0;height:100%;overflow:auto;background:#16181c;color:#ddd;font:13px system-ui';
  const el = (tag, css, text, parent) => { const e = document.createElement(tag); e.style.cssText = css; e.textContent = text; parent.append(e); return e; };
  const top = el('div', 'padding:10px 14px;position:sticky;top:0;background:#20242b;display:flex;gap:14px;align-items:center;flex-wrap:wrap', '', document.body);
  el('b', '', 'Clutch sound board', top);
  const pick = (label, values) => { el('span', '', label, top); const s = el('select', '', '', top); for (const v of values) el('option', '', v, s); return s; };
  const dir = pick('Direction', ['own', 'front', 'right', 'back', 'left']), dist = pick('Distance', [100, 300, 600, 1000, 2000, 4000]), occ = pick('Wall', [0, .3, .6, 1]), room = pick('Room', ['open', 'street', 'indoor', 'tunnel']);
  const deaf = el('button', '', 'Flashbang', top), stop = el('button', '', 'Stop loops', top), loops = [];
  deaf.onclick = () => { audio.resume(); audio.deafen(4, 1); };
  stop.onclick = () => { for (const l of loops.splice(0)) l.stop(.3); };
  room.onchange = () => audio.setRoom(room.value);
  const grid = el('div', 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px;padding:14px', '', document.body);
  for (const name of SOUND_NAMES) {
    const b = el('button', 'padding:8px;background:#2b313b;color:#eee;border:1px solid #444c5a;border-radius:4px;cursor:pointer;text-align:left', name, grid);
    b.onclick = () => {
      audio.resume(); audio.setListener(0, 64, 0, 0, 0);
      const d = +dist.value, [x, z] = { front: [0, -d], right: [d, 0], back: [0, d], left: [-d, 0] }[dir.value] || [0, 0];
      const o = dir.value === 'own' ? { own: true } : { x, y: 64, z, occlusion: +occ.value };
      if (INDEX.sounds[name]?.[5] != null) loops.push(audio.loop(name, o)); else audio.play(name, { ...o, team: Math.random() < .5 ? 't' : 'ct' });
    };
  }
}

const t0 = performance.now();
audio.init().then(() => { window.initMs = Math.round(performance.now() - t0); board(); window.__ready = true; });
