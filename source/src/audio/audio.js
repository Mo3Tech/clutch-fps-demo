// WebAudio engine of Clutch: one packed bank of Opus files, HRTF-placed voices, room reverb, deafening and a master limiter.
//
//   const audio = new AudioSystem(); await audio.init();       // works before any user gesture
//   button.onclick = () => audio.resume();
//   audio.setListener(x, y, z, yaw, pitch);                    // every frame, inches and radians
//   audio.play('fire_ak47', { x, y, z, occlusion: .4 });       // placed in the world
//   audio.play('fire_ak47', { own: true });                    // from the local player
//   const fire = audio.loop('fire', { x, y, z }); fire.set({ gain: .5 }); fire.stop(.6);
//
// Loudness between categories is already balanced in the bank, so `gain` is normally left at 1.
import BANK from '../../assets/audio/bank.bin';
import INDEX from '../../assets/audio/bank.json';

const RATE = 48000;
const MAX_VOICES = 40;
const MAKEUP = .86;               // takes back what Chrome's compressor adds on its own
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = v => typeof v === 'number' && Number.isFinite(v);

// ---------------------------------------------------------------- how each kind of sound behaves in the world
// near:  distance (inches) up to which the sound is at full level      roll: how fast it falls after that (1 = 6 dB per doubling)
// max:   silent from here on (fades out over the last part)            air:  distance at which the highs start to go
// own:   level when it comes from the local player                     wet:  reverb send         pitch: random +- pitch
const KINDS = {
  gun:    { near: 280, roll: 1.0, max: 0,    air: 1000, own: .85, wet: .42, pitch: .012, prio: 1.5 },
  quiet:  { near: 200, roll: 1.0, max: 3000, air: 900,  own: .85, wet: .36, pitch: .015, prio: 1.2 },
  boom:   { near: 420, roll: .85, max: 0,    air: 1200, own: 1,   wet: .45, pitch: .03,  prio: 2 },
  far:    { near: 600, roll: .85, max: 0,    air: 3200, own: 1,   wet: .15, pitch: .03,  prio: .9 },
  step:   { near: 130, roll: .62, max: 1150, air: 800,  own: .40, wet: .20, pitch: .05,  prio: 1.3 },
  foley:  { near: 130, roll: .85, max: 1300, air: 800,  own: .75, wet: .18, pitch: .02,  prio: 1 },
  hit:    { near: 170, roll: .95, max: 2600, air: 800,  own: .9,  wet: .30, pitch: .07,  prio: .7 },
  whiz:   { near: 160, roll: 1.1, max: 900,  air: 1500, own: 1,   wet: .10, pitch: .08,  prio: 1.1 },
  nade:   { near: 260, roll: .80, max: 3200, air: 1000, own: .8,  wet: .30, pitch: .03,  prio: 1.2 },
  beep:   { near: 420, roll: .85, max: 5200, air: 1700, own: 1,   wet: .35, pitch: 0,    prio: 2 },
  flame:  { near: 220, roll: .85, max: 1900, air: 800,  own: 1,   wet: .15, pitch: .01,  prio: 1.4 },
  ui:     { near: 1e6, roll: 0,   max: 0,    air: 1e6,  own: 1,   wet: 0,   pitch: 0,    prio: 3, flat: true },
  radio:  { near: 260, roll: .90, max: 2600, air: 1500, own: 1,   wet: 0,   pitch: 0,    prio: 3 },
  bed:    { near: 1e6, roll: 0,   max: 0,    air: 1e6,  own: 1,   wet: 0,   pitch: 0,    prio: 3, flat: true }
};
const BUS = { ui: 'ui', radio: 'voice', bed: 'ambience' };

// Impulse responses are synthesised: [reflection delay ms, level] taps, then a noise tail (seconds, per band) after `gap` ms.
const ROOMS = {
  open:   { wet: .30, gap: 70, low: 1.5, high: .55, tone: 3800, tail: .55, taps: [[38, .25], [96, .5], [141, .42], [205, .34], [287, .22], [395, .14]] },
  street: { wet: .48, gap: 22, low: 1.15, high: .60, tone: 5600, tail: .75, taps: [[13, .55], [21, .5], [34, .48], [47, .36], [69, .34], [92, .24], [131, .2], [178, .12]] },
  indoor: { wet: .60, gap: 7, low: .62, high: .38, tone: 7500, tail: 1, taps: [[5, .5], [8, .46], [12, .42], [17, .4], [23, .32], [31, .22]] },
  tunnel: { wet: .85, gap: 9, low: 1.9, high: .70, tone: 4200, tail: 1, taps: [[6, .5], [11, .46], [19, .45], [28, .42], [41, .36], [56, .3], [83, .24]] }
};

// The name list and the variations of each name come from the bank itself.
const BASES = new Map();          // 'step_sand' -> ['step_sand_1', ...]; radio lines -> { t: [...], ct: [...] } through suffixes
for (const id of Object.keys(INDEX.sounds)) {
  const base = id.replace(/_\d+$/, '');
  if (!BASES.has(base)) BASES.set(base, []);
  BASES.get(base).push(id);
}
// Everything play()/loop() accepts. Names starting with "far_" are layers the engine adds by itself.
export const SOUND_NAMES = [...new Set([...BASES.keys()].filter(n => !n.startsWith('far_')).map(n => n.startsWith('vo_') ? n.replace(/_(t|ct)$/, '') : n))];

export class AudioSystem {
  // `context` / `buffers` are only used by the offline tests.
  constructor({ context = null, buffers = null } = {}) {
    this.ctx = context;
    this.offline = !!context && typeof context.startRendering === 'function';
    this.buffers = buffers || new Map();
    this.ready = false;
    this.voices = [];
    this.vol = { master: 1, music: .6, voice: .9 };
    this.room = 'open';
    this.pos = { x: 0, y: 64, z: 0 };
    this.yaw = 0;
    this._last = new Map();       // last variation used per name
    this._recent = new Map();     // recent start times per name (limits e.g. eight shotgun pellets hitting one wall)
    this._deaf = null;
    this._waking = false;
  }

  async init() {
    if (this.ready) return this;
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      try { this.ctx = new AC({ latencyHint: 'interactive', sampleRate: RATE }); } catch { this.ctx = new AC(); }
    }
    this._graph();
    await this._decode();
    this.ready = true;
    return this;
  }

  resume() {
    if (!this.ctx || this.offline || this.ctx.state === 'running') return Promise.resolve();
    this._waking = true;          // lets the very click that unlocks audio make its sound
    return this.ctx.resume().catch(() => {}).then(() => { this._waking = false; });
  }

  has(name) {
    return BASES.has(name) || BASES.has(name + '_ct') || BASES.has(name + '_t');
  }

  // ------------------------------------------------------------ volumes, 0..1 (squared, so sliders feel even)
  setMaster(v) { this._vol('master', v); }
  setMusic(v) { this._vol('music', v); }
  setVoice(v) { this._vol('voice', v); }
  _vol(which, v) {
    this.vol[which] = clamp(+v || 0);
    const node = this.bus?.[which];
    if (node) node.gain.setTargetAtTime(this.vol[which] ** 2, this.ctx.currentTime, .03);
  }

  // ------------------------------------------------------------ fixed part of the graph
  //  sfx, ambience, voice -> world (deafening low-pass + duck) -+
  //  ui, music -------------------------------------------------+-> glue compressor -> soft clipper -> out
  _graph() {
    const c = this.ctx;
    const gain = (v, to) => { const g = c.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };

    // The clipper's curve is straight up to -3 dBFS and bends towards -0.3 dBFS, so nothing can ever clip hard.
    const clip = c.createWaveShaper(), N = 4097, curve = new Float32Array(N), K = .7, TOP = .966;
    for (let i = 0; i < N; i++) {
      const x = (i / (N - 1) * 2 - 1) * 4, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a <= K ? a : K + (TOP - K) * Math.tanh((a - K) / (TOP - K)));
    }
    clip.curve = curve;
    clip.connect(c.destination);
    const intoClip = gain(.25, clip);                 // the curve covers +-4
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -4; comp.knee.value = 4; comp.ratio.value = 8; comp.attack.value = .0015; comp.release.value = .13;
    const undo = gain(MAKEUP, intoClip);
    comp.connect(undo);
    const master = gain(this.vol.master ** 2, comp);

    const deafGain = gain(1, master), deafLow = c.createBiquadFilter();
    deafLow.type = 'lowpass'; deafLow.frequency.value = 22000; deafLow.Q.value = .5;
    deafLow.connect(deafGain);
    this.deafNodes = { gain: deafGain.gain, freq: deafLow.frequency };
    this.bus = {
      master, sfx: gain(1, deafLow), ambience: gain(1, deafLow), voice: gain(this.vol.voice ** 2, deafLow),
      ui: gain(1, master), music: gain(this.vol.music ** 2, master), ring: gain(1, master)
    };

    // Reverb: every voice sends into `verb`; only the current room is fed.
    const verb = c.createBiquadFilter();
    verb.type = 'highpass'; verb.frequency.value = 130; verb.Q.value = .5;
    this.verb = verb;
    this.rooms = {};
    for (const [name, def] of Object.entries(ROOMS)) {
      const conv = c.createConvolver();
      conv.normalize = false;
      conv.buffer = this._impulse(def, name.length * 977);
      const send = gain(name === this.room ? 1 : 0, conv);
      conv.connect(gain(def.wet, this.bus.sfx));
      this.rooms[name] = { send, live: false, timer: 0 };
    }
    verb.connect(this.rooms[this.room].send);
    this.rooms[this.room].live = true;
  }

  _impulse({ gap, low, high, tone, tail, taps }, seed) {
    const c = this.ctx, fs = c.sampleRate, n = Math.ceil(fs * (low * 1.05 + gap / 1000 + .02)), buf = c.createBuffer(2, n, fs);
    let s = seed >>> 0;
    const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2147483648 - 1; };
    const a = 1 - Math.exp(-2 * Math.PI * tone / fs), b = 1 - Math.exp(-2 * Math.PI * 900 / fs), from = Math.round(gap / 1000 * fs);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0, lo = 0;
      for (let i = from; i < n; i++) {
        const t = (i - from) / fs;
        lp += a * (rnd() - lp); lo += b * (lp - lo);
        // Lows ring longer than highs; the 25 ms build-up keeps the tail behind the direct sound.
        d[i] = ((lp - lo) * Math.exp(-6.9 * t / high) + lo * 1.5 * Math.exp(-6.9 * t / low)) * tail * (1 - Math.exp(-t / .025));
      }
      let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i];
      const k = .8 / Math.sqrt(e || 1); for (let i = 0; i < n; i++) d[i] *= k;
      for (const [ms, lv] of taps) {                   // early echoes, slightly different left and right, softened
        const at = Math.round((ms * (1 + .07 * rnd()) + .6 * ch) / 1000 * fs), sign = rnd() > 0 ? 1 : -1, w = .55 + .45 * rnd() * (ch ? -1 : 1);
        for (let j = 0; j < 22; j++) if (at + j < n) d[at + j] += sign * lv * w * .32 * Math.exp(-j / 5) * (j ? 1 : .6);
      }
    }
    return buf;
  }

  async _decode() {
    const jobs = [];
    for (const [id, e] of Object.entries(INDEX.sounds)) {
      if (this.buffers.has(id)) continue;
      const bytes = BANK.slice(e[0], e[0] + e[1]);
      jobs.push(this.ctx.decodeAudioData(bytes.buffer).then(b => this.buffers.set(id, b), err => console.warn('audio: cannot decode', id, err)));
    }
    await Promise.all(jobs);
  }

  // ------------------------------------------------------------ listener and room
  setListener(x, y, z, yaw = 0, pitch = 0) {
    if (!this.ctx || !num(x) || !num(y) || !num(z)) return;
    const l = this.ctx.listener, sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const p = this.pos; p.x = x; p.y = y; p.z = z;
    const turned = Math.abs(yaw - this.yaw) > .01; this.yaw = yaw;
    if (l.forwardX) {
      l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z;
      l.forwardX.value = -sy * cp; l.forwardY.value = sp; l.forwardZ.value = -cy * cp;
      l.upX.value = sy * sp; l.upY.value = cp; l.upZ.value = cy * sp;
    } else {
      l.setPosition(x, y, z);
      l.setOrientation(-sy * cp, sp, -cy * cp, sy * sp, cp, cy * sp);
    }
    // Long sounds follow the listener; short ones are over before it matters.
    for (const v of this.voices) if (v.pan && v.long) { if (turned) v.seen = undefined; this._place(v, .04); }
  }

  setRoom(type) {
    if (!ROOMS[type] || type === this.room) return;
    const old = this.rooms?.[this.room];
    this.room = type;
    if (!this.rooms) return;
    const now = this.ctx.currentTime, r = this.rooms[type];
    if (!r.live) { this.verb.connect(r.send); r.live = true; }
    clearTimeout(r.timer);
    r.send.gain.setTargetAtTime(1, now, .12);
    old.send.gain.setTargetAtTime(0, now, .12);
    // An unfed convolver goes to sleep, so unplug the old room once it has faded.
    if (!this.offline) old.timer = setTimeout(() => { try { this.verb.disconnect(old.send); } catch { /* gone */ } old.live = false; }, 1200);
  }

  // ------------------------------------------------------------ playing
  play(name, opts = {}) {
    if (!this._canPlay()) return null;
    const id = this._pick(name, opts.team);
    return id ? this._start(id, name, opts, false) : null;
  }

  loop(name, opts = {}) {
    const idle = { set() {}, stop() {} };
    if (!this.ready) return idle;
    const id = this._pick(name, opts.team);
    const v = id && this._start(id, name, opts, true);
    if (!v) return idle;
    return {
      set: o => { if (!v.dead) this._set(v, o); },
      stop: (fade = .25) => this._stop(v, fade)
    };
  }

  // Ducks and muffles the world for `seconds`, with a ringing ear. strength 0..1.
  deafen(seconds, strength = 1) {
    if (!this.ready || !(seconds > 0)) return;
    strength = clamp(strength);
    const c = this.ctx, now = c.currentTime, old = this._deaf;
    const left = old && now < old.end ? old.strength * this._deafCurve((now - old.t0) / (old.end - old.t0)) : 0;
    const s = Math.max(strength, left), end = Math.max(now + seconds, old ? old.end : 0), len = end - now;
    this._deaf = { t0: now, end, strength: s };
    const n = 48, g = new Float32Array(n), f = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const e = s * this._deafCurve(i / (n - 1));
      g[i] = 1 - .9 * e;
      f[i] = 22000 * (380 / 22000) ** Math.min(1, e * 1.15);
    }
    for (const [param, curve] of [[this.deafNodes.gain, g], [this.deafNodes.freq, f]]) {
      // the parameter keeps the curve's last value. Scheduling anything right after it can throw: the browser starts the curve a moment late
      param.cancelScheduledValues(now);
      param.setValueCurveAtTime(curve, now, len);
    }
    if (this._ring) { this._ring.g.gain.cancelScheduledValues(now); this._ring.g.gain.setTargetAtTime(0, now, .05); for (const o of this._ring.o) o.stop(now + .4); }
    const env = c.createGain(), oscs = [], level = .055 * s;
    env.gain.setValueAtTime(0, now);
    env.gain.linearRampToValueAtTime(level, now + .03);
    env.gain.setValueAtTime(level, now + len * .25);
    env.gain.exponentialRampToValueAtTime(.0002, end + .4);
    env.connect(this.bus.ring);
    for (const [hz, lv, side] of [[3150, 1, -.5], [3163, .7, .6], [6290, .16, 0], [4720, .22, .2]]) {
      const o = c.createOscillator(), og = c.createGain(), p = c.createStereoPanner();
      o.frequency.value = hz; og.gain.value = lv; p.pan.value = side;
      o.connect(og).connect(p).connect(env);
      o.start(now); o.stop(end + .5);
      oscs.push(o);
    }
    oscs[0].onended = () => env.disconnect();
    this._ring = { g: env, o: oscs };
  }
  _deafCurve(t) { return t <= .22 ? 1 : (1 - clamp((t - .22) / .78)) ** 1.35; }

  // ------------------------------------------------------------ internals
  _canPlay() { return this.ready && (this.offline || this._waking || this.ctx.state === 'running'); }

  _pick(name, team) {
    let list = BASES.get(name);
    if (!list || name.startsWith('vo_')) list = BASES.get(`${name}_${/^t/i.test(team || '') ? 't' : 'ct'}`) || BASES.get(name + '_ct') || BASES.get(name + '_t') || list;
    if (!list) return null;
    if (list.length === 1) return list[0];
    let i = Math.floor(Math.random() * list.length);
    if (i === this._last.get(name)) i = (i + 1) % list.length;
    this._last.set(name, i);
    return list[i];
  }

  _start(id, name, o, looped) {
    const buffer = this.buffers.get(id), e = INDEX.sounds[id];
    if (!buffer) return null;
    const c = this.ctx, kindName = e[3], kind = KINDS[kindName] || KINDS.foley, now = c.currentTime, when = now + Math.max(0, o.delay || 0);
    const placed = !o.own && !kind.flat && num(o.x) && num(o.z);
    const v = {
      id, name, kindName, kind, looped, when, dead: false, own: !!o.own,
      x: o.x || 0, y: num(o.y) ? o.y : this.pos.y, z: o.z || 0,
      gain: num(o.gain) ? o.gain : 1, rate: num(o.rate) ? o.rate : 1, occlusion: clamp(o.occlusion || 0),
      dur: buffer.duration, loud: e[4] || .1, level: 0, long: looped || buffer.duration > .7
    };
    if (v.gain <= 0 && !looped) return null;
    v.level = this._level(v, placed);
    if (!looped) {
      if (v.level < .0012) return null;                                  // out of earshot
      if (kindName === 'hit' && this._flood(name, when)) return null;
      if (kindName === 'gun' || kindName === 'quiet' || kindName === 'far') this._trimBurst(v);
      if (!this._room4(v)) return null;
    }

    const src = v.src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = v.rate * (looped ? 1 : 1 + (Math.random() * 2 - 1) * kind.pitch);
    if (looped) { src.loop = true; if (e[5] != null) { src.loopStart = e[5] / RATE; src.loopEnd = e[6] / RATE; } }
    const g = v.g = c.createGain(), out = v.out = this.bus[name === 'menu_music' ? 'music' : BUS[kindName] || 'sfx'];
    v.nodes = [src, g];
    let head = src;
    if (placed) {
      const lp = v.lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.Q.value = .4;
      const p = v.pan = c.createPanner();
      p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.rolloffFactor = 0;      // distance is handled in _level()
      head.connect(lp); head = lp;
      const sp = c.createChannelSplitter(2), l = v.l = c.createGain(), r = v.r = c.createGain(), m = c.createChannelMerger(2);
      head.connect(g).connect(p).connect(sp);
      sp.connect(l, 0).connect(m, 0, 0); sp.connect(r, 1).connect(m, 0, 1); m.connect(out);
      v.nodes.push(lp, p, sp, l, r, m);
    } else if (kindName === 'bed') this._wide(v, head, g, out);
    else head.connect(g).connect(out);
    if (kind.wet > 0) {
      const w = v.wet = c.createGain();
      head.connect(w).connect(this.verb);
      v.nodes.push(w);
    }
    if (placed) this._place(v, 0);
    else {
      g.gain.value = v.gain * (o.own ? kind.own : 1);
      if (v.wet) v.wet.gain.value = g.gain.value * kind.wet;
    }
    if (looped) {                                                          // loops fade in, and start anywhere in the loop
      const a = e[5] != null ? e[5] / RATE : 0, b = e[6] != null ? e[6] / RATE : buffer.duration;
      src.start(when, name === 'menu_music' ? a : a + Math.random() * (b - a));
    } else src.start(when);
    src.onended = () => this._free(v);
    this.voices.push(v);

    // Far away, a shot is mostly its boom rolling over the roofs: add the distant recording as it gets farther.
    if (placed && !looped && e[7] && BASES.has(e[7])) {
      const d = this._dist(v), amount = smooth(500, 2800, d);
      if (amount > .03) this._start(this._pick(e[7]), e[7], { ...o, gain: v.gain * amount, rate: v.rate, own: false }, false);
    }
    return v;
  }

  // Mono beds (music, ambience) are spread out: a delayed copy is added left and subtracted right, which cancels in mono.
  _wide(v, from, g, out) {
    const c = this.ctx, hp = c.createBiquadFilter(), d = c.createDelay(.05), l = c.createGain(), r = c.createGain(), m = c.createChannelMerger(2);
    hp.type = 'highpass'; hp.frequency.value = 180; d.delayTime.value = .0137; l.gain.value = .5; r.gain.value = -.5;
    from.connect(m, 0, 0); from.connect(m, 0, 1);
    from.connect(hp).connect(d); d.connect(l).connect(m, 0, 0); d.connect(r).connect(m, 0, 1);
    m.connect(g).connect(out);
    v.nodes.push(hp, d, l, r, m);
  }

  _dist(v) { const p = this.pos; return Math.hypot(v.x - p.x, v.y - p.y, v.z - p.z); }

  // 0..1 by distance: flat when near, a power law after that, and a smooth end at `max`.
  _falloff(k, d) {
    let g = (1 + (d / k.near) ** 2) ** (-k.roll / 2);
    if (k.max) g *= 1 - smooth(k.max * .45, k.max, d);
    return g;
  }

  _level(v, placed = !!v.pan) {
    const k = v.kind;
    return v.gain * (placed ? this._falloff(k, this._dist(v)) * (1 - .62 * v.occlusion) : v.own ? k.own : 1);
  }

  _place(v, glide) {
    const k = v.kind, d = this._dist(v), o = v.occlusion, now = this.ctx.currentTime;
    const fall = this._falloff(k, d), dry = v.gain * fall * (1 - .62 * o);
    // Air takes the highs first; a wall takes nearly everything above a few hundred hertz.
    const air = 20000 / (1 + (d / k.air) ** 1.5), wall = 20000 * (520 / 20000) ** (o ** .8), cut = Math.max(260, Math.min(air, wall));
    const wet = k.wet * v.gain * Math.sqrt(fall) * fall ** .25 * (1 - .35 * o);
    if (glide && v.seen !== undefined && Math.abs(dry - v.level) < .004 * (1 + dry) && Math.abs(cut - v.cut) < cut * .03) return;
    v.level = dry; v.cut = cut; v.seen = d;
    // The head shadows mostly highs, which leaves booms hard to place: turn the far ear down a bit more, for all frequencies.
    const p0 = this.pos, side = ((v.x - p0.x) * Math.cos(this.yaw) - (v.z - p0.z) * Math.sin(this.yaw)) / Math.max(d, 48);
    const put = (param, x) => { if (glide) param.setTargetAtTime(x, now, glide); else param.value = x; };
    put(v.g.gain, dry); put(v.lp.frequency, cut);
    put(v.l.gain, side > 0 ? 1 - .5 * side : 1 - .12 * side); put(v.r.gain, side < 0 ? 1 + .5 * side : 1 + .12 * side);
    if (v.wet) put(v.wet.gain, wet);
    if (!glide || v.moved) {
      const p = v.pan; v.moved = false;
      if (p.positionX) { p.positionX.value = v.x; p.positionY.value = v.y; p.positionZ.value = v.z; } else p.setPosition(v.x, v.y, v.z);
    }
  }

  _set(v, o = {}) {
    for (const k of ['x', 'y', 'z', 'gain', 'rate']) if (num(o[k])) { if (k.length === 1 && v[k] !== o[k]) v.moved = true; v[k] = o[k]; }
    if (num(o.occlusion)) v.occlusion = clamp(o.occlusion);
    const now = this.ctx.currentTime;
    if (num(o.rate)) v.src.playbackRate.setTargetAtTime(v.rate, now, .05);
    if (v.pan) { v.seen = undefined; this._place(v, .05); } else {
      const g = v.gain * (v.own ? v.kind.own : 1);
      v.level = g; v.g.gain.setTargetAtTime(g, now, .05);
      if (v.wet) v.wet.gain.setTargetAtTime(g * v.kind.wet, now, .05);
    }
  }

  // At most three sounds of one kind may start within 15 ms.
  _flood(name, when) {
    const t = (this._recent.get(name) || []).filter(x => Math.abs(when - x) < .015);
    if (t.length >= 3) return true;
    t.push(when); this._recent.set(name, t);
    return false;
  }

  // Automatic fire: only the last three shots of one gun keep their tails.
  _trimBurst(v) {
    const same = this.voices.filter(o => !o.dead && !o.looped && o.name === v.name && o.own === v.own && Math.hypot(o.x - v.x, o.z - v.z) < 160);
    for (let i = 0; i <= same.length - 3; i++) this._stop(same[i], .1);
  }

  // Makes room for one more voice. Returns false when the new one would be the quietest of all.
  _room4(v) {
    const now = this.ctx.currentTime, live = this.voices.filter(o => !o.dead);
    if (live.length < MAX_VOICES) return true;
    const score = o => o.level * o.loud * o.kind.prio * Math.exp(-3 * Math.max(0, now - o.when) / o.dur);
    let worst = null, low = score(v);
    for (const o of live) if (!o.looped) { const s = score(o); if (s < low) { low = s; worst = o; } }
    if (!worst) return false;
    this._stop(worst, .012);
    return true;
  }

  _stop(v, fade) {
    if (!v || v.dead) return;
    v.dead = true;
    const now = this.ctx.currentTime, t = Math.max(.004, fade || 0);
    for (const n of [v.g, v.wet]) if (n) {
      if (n.gain.cancelAndHoldAtTime) n.gain.cancelAndHoldAtTime(now); else n.gain.cancelScheduledValues(now);
      n.gain.setTargetAtTime(0, now, t / 4);
    }
    try { v.src.stop(Math.max(now, v.when) + t * 1.5); } catch { /* not started */ }
  }

  _free(v) {
    v.dead = true;
    const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1);
    for (const n of v.nodes) n.disconnect();
  }
}
