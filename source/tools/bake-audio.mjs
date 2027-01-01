// Bakes every sound of the game into assets/audio/bank.bin + bank.json.
//   node tools/bake-audio.mjs --src <folder with the unpacked source packs> [--only fire_,step_] [--wav <folder>] [--dry]
// The source packs are not shipped; assets/audio/SOURCE.txt lists where each one comes from. Needs ffmpeg (libopus) on PATH.
// Recipes live in bake-audio.mjs itself: each one loads recordings, layers and filters them, and returns mono 48 kHz arrays.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SR = 48000;
const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(here, '..', 'assets', 'audio');

// ===================================================================== DSP toolbox (Float32Array, mono, 48 kHz)
export const sec = s => Math.max(0, Math.round(s * SR));
export const db = d => 10 ** (d / 20);
export const toDb = v => 20 * Math.log10(Math.max(1e-9, v));
export const silence = s => new Float32Array(sec(s));
const TAU = Math.PI * 2;

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
export function noise(s, seed = 1) { const r = rng(seed), a = silence(s); for (let i = 0; i < a.length; i++) a[i] = r() * 2 - 1; return a; }
export function pink(s, seed = 1) {
  const r = rng(seed), a = silence(s); let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < a.length; i++) { const w = r() * 2 - 1; b0 = .99765 * b0 + w * .099046; b1 = .963 * b1 + w * .2965164; b2 = .57 * b2 + w * 1.0526913; a[i] = (b0 + b1 + b2 + w * .1848) * .22; }
  return a;
}
// Sine whose frequency is a number or a function of time in seconds.
export function tone(s, hz, { phase = 0, shape } = {}) {
  const a = silence(s); let p = phase;
  for (let i = 0; i < a.length; i++) { const v = Math.sin(p); a[i] = shape ? shape(v) : v; p += TAU * (typeof hz === 'function' ? hz(i / SR) : hz) / SR; }
  return a;
}
// Falling "thump": a sine that drops from f0 to f1 within about `drop` seconds and dies with time constant `decay`.
export const thump = (s, f0, f1, drop, decay) => env(tone(s, t => f1 + (f0 - f1) * Math.exp(-t / drop)), t => Math.exp(-t / decay) * Math.min(1, t / .0006));

export function env(x, fn) { const y = new Float32Array(x.length); for (let i = 0; i < x.length; i++) y[i] = x[i] * fn(i / SR); return y; }
export const gain = (x, g) => env(x, () => g);
export const decay = (x, t60, hold = 0) => env(x, t => t < hold ? 1 : 10 ** (-3 * (t - hold) / t60));
export function fade(x, fin = 0, fout = 0) {
  const y = Float32Array.from(x), a = Math.min(sec(fin), y.length), b = Math.min(sec(fout), y.length);
  for (let i = 0; i < a; i++) y[i] *= .5 - .5 * Math.cos(Math.PI * i / a);
  for (let i = 0; i < b; i++) y[y.length - 1 - i] *= .5 - .5 * Math.cos(Math.PI * i / b);
  return y;
}
export const cut = (x, from, to = x.length / SR) => x.slice(sec(from), sec(to));
export function pad(x, s) { const y = new Float32Array(Math.max(x.length, sec(s))); y.set(x); return y; }
export function reverse(x) { return Float32Array.from(x).reverse(); }

// mix([signal, gain = 1, at = 0 s], ...)
export function mix(...layers) {
  const L = layers.filter(Boolean).map(l => Array.isArray(l) ? l : [l]);
  const n = Math.max(...L.map(([x, , at = 0]) => x.length + sec(at))), y = new Float32Array(n);
  for (const [x, g = 1, at = 0] of L) { const o = sec(at); for (let i = 0; i < x.length; i++) y[o + i] += x[i] * g; }
  return y;
}

// RBJ biquads. type: lp hp bp peak low high
export function biquad(x, type, f, q = .707, gdb = 0) {
  const w = TAU * Math.min(f, SR * .49) / SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), A = 10 ** (gdb / 40), rA = 2 * Math.sqrt(A) * al;
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else if (type === 'low') { b0 = A * (A + 1 - (A - 1) * c + rA); b1 = 2 * A * (A - 1 - (A + 1) * c); b2 = A * (A + 1 - (A - 1) * c - rA); a0 = A + 1 + (A - 1) * c + rA; a1 = -2 * (A - 1 + (A + 1) * c); a2 = A + 1 + (A - 1) * c - rA; }
  else { b0 = A * (A + 1 + (A - 1) * c + rA); b1 = -2 * A * (A - 1 + (A + 1) * c); b2 = A * (A + 1 + (A - 1) * c - rA); a0 = A + 1 - (A - 1) * c + rA; a1 = 2 * (A - 1 - (A + 1) * c); a2 = A + 1 - (A - 1) * c - rA; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
  return y;
}
// eq(x, ['hp', 80], ['peak', 3000, 1, 4], ...)
export const eq = (x, ...bands) => bands.reduce((y, [t, f, q, g]) => biquad(y, t, f, q ?? .707, g ?? 0), x);
// A band-pass (or low/high-pass) whose centre frequency moves with time.
export function sweep(x, type, hz, q = 1) {
  const y = new Float32Array(x.length); let lo = 0, bd = 0;
  for (let i = 0; i < x.length; i++) {                    // state variable filter, two passes per sample for stability
    const f = 2 * Math.sin(Math.PI * Math.min(hz(i / SR), SR * .22) / (SR * 2));
    for (let k = 0; k < 2; k++) { lo += f * bd; const hi = x[i] - lo - bd / q; bd += f * hi; if (k) y[i] = type === 'lp' ? lo : type === 'hp' ? hi : bd / q; }
  }
  return y;
}
export const drive = (x, k) => { const n = Math.tanh(k); return Float32Array.from(x, v => Math.tanh(v * k) / n); };
export function peak(x) { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; }
export function rms(x, a = 0, b = x.length) { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, b - a)); }
export const norm = (x, p = 1) => gain(x, p / (peak(x) || 1));

// Plays at another speed (r > 1: higher and shorter). Windowed-sinc interpolation, so pitched-up sounds do not alias.
export function speed(x, r) {
  const n = Math.floor(x.length / r), y = new Float32Array(n), H = 16, fc = Math.min(1, 1 / r);
  for (let i = 0; i < n; i++) {
    const t = i * r, c = Math.floor(t); let a = 0;
    for (let k = c - H + 1; k <= c + H; k++) if (k >= 0 && k < x.length) { const d = t - k, u = d * fc, w = .5 + .5 * Math.cos(Math.PI * d / H); a += x[k] * (Math.abs(u) < 1e-7 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * w * fc; }
    y[i] = a;
  }
  return y;
}
// Feed-forward compressor. look: seconds the gain is applied ahead of the signal.
export function compress(x, { th = -18, ratio = 4, att = .002, rel = .08, look = 0, makeup = 0 } = {}) {
  const y = new Float32Array(x.length), ka = Math.exp(-1 / (att * SR)), kr = Math.exp(-1 / (rel * SR)), L = sec(look), m = db(makeup); let e = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[Math.min(x.length - 1, i + L)]); e = a > e ? ka * e + (1 - ka) * a : kr * e + (1 - kr) * a; const o = toDb(e) - th; y[i] = x[i] * (o > 0 ? db(-o * (1 - 1 / ratio)) : 1) * m; }
  return y;
}
// Look-ahead brick-wall limiter.
export function limit(x, ceil = .98, rel = .05) {
  const L = sec(.0015), n = x.length, y = new Float32Array(n), kr = Math.exp(-1 / (rel * SR)), need = new Float32Array(n); let g = 1;
  for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); need[i] = a > ceil ? ceil / a : 1; }
  const q = []; let head = 0;                              // running minimum over the look-ahead window
  for (let i = 0, j = 0; i < n; i++) {
    for (; j < n && j <= i + L; j++) { while (q.length > head && need[q[q.length - 1]] >= need[j]) q.pop(); q.push(j); }
    while (q[head] < i) head++;
    const t = need[q[head]]; g = t < g ? Math.min(g, t + (g - t) * .93) : 1 - (1 - g) * kr;
    y[i] = Math.max(-ceil, Math.min(ceil, x[i] * Math.min(g, 1)));
  }
  return y;
}
// Transient shaper: compares a fast with a slow envelope and lifts (or lowers) the attack and the body separately, in dB.
export function shape(x, attack = 0, sustain = 0, fast = .001, slow = .03) {
  const y = new Float32Array(x.length), f = Math.exp(-1 / (fast * SR)), s = Math.exp(-1 / (slow * SR)); let a = 0, b = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); a = v > a ? v : f * a + (1 - f) * v; b = s * b + (1 - s) * v; const r = Math.max(-1, Math.min(1, (a - b * 1.6) / (a + 1e-6))); y[i] = x[i] * db(r > 0 ? attack * r : -sustain * r); }
  return y;
}
// Removes steady background noise: everything that stays below the threshold is turned down smoothly.
export function gate(x, th = -50, range = -30, rel = .06) {
  const y = new Float32Array(x.length), ka = Math.exp(-1 / (.001 * SR)), kr = Math.exp(-1 / (rel * SR)); let e = 0;
  for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); e = a > e ? ka * e + (1 - ka) * a : kr * e + (1 - kr) * a; const u = toDb(e) - th; y[i] = x[i] * db(u >= 0 ? 0 : Math.max(range, u * 1.5)); }
  return y;
}

export function fft(re, im) {
  const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const h = len >> 1, a = -TAU / len; for (let k = 0; k < h; k++) { const c = Math.cos(a * k), s = Math.sin(a * k); for (let i = k; i < n; i += len) { const j = i + h, r = re[j] * c - im[j] * s, m = re[j] * s + im[j] * c; re[j] = re[i] - r; im[j] = im[i] - m; re[i] += r; im[i] += m; } } }
}
export function convolve(x, h) {
  let n = 1; while (n < x.length + h.length) n <<= 1;
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n); a.set(x); c.set(h); fft(a, b); fft(c, d);
  for (let i = 0; i < n; i++) { const r = a[i] * c[i] - b[i] * d[i], m = a[i] * d[i] + b[i] * c[i]; a[i] = r; b[i] = -m; }
  fft(a, b); return Float32Array.from(a.subarray(0, x.length + h.length - 1), v => v / n);
}
// Outdoor/indoor space: decaying filtered noise plus discrete echoes. Returns only the wet part.
export function space(x, { time = 1, tone: hz = 4000, low = 120, pre = .012, echoes = [], seed = 7, build = .02 } = {}) {
  const h = env(eq(noise(time * 1.1, seed), ['lp', hz, .6], ['hp', low, .6]), t => t < pre ? 0 : Math.exp(-6.9 * (t - pre) / time) * (1 - Math.exp(-(t - pre) / build)));
  const k = 1 / (Math.sqrt(h.reduce((a, v) => a + v * v, 0)) || 1); for (let i = 0; i < h.length; i++) h[i] *= k;
  for (const [t, g] of echoes) { const o = sec(t); for (let j = 0; j < 40 && o + j < h.length; j++) h[o + j] += g * .2 * Math.exp(-j / 9); }
  return convolve(x, h);
}

// First sample where the signal rises above `th` dB relative to its peak.
export function onset(x, th = -30) { const t = peak(x) * db(th); for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) >= t) return i; return 0; }
// Cuts the silence before the sound (keeping `pre` seconds) and after it.
export function trim(x, { th = -34, pre = .0005, end = -58, post = .01 } = {}) {
  const a = Math.max(0, onset(x, th) - sec(pre)), t = peak(x) * db(end); let b = x.length - 1; while (b > a && Math.abs(x[b]) < t) b--;
  return fade(x.slice(a, Math.min(x.length, b + sec(post))), .0003, .008);
}
// Splits a recording of several separate events at its quiet gaps.
export function events(x, { th = -26, gap = .09, min = .02, pre = .002 } = {}) {
  const w = 96, n = Math.floor(x.length / w), t = peak(x) * db(th), on = []; for (let i = 0; i < n; i++) on.push(peak(x.subarray(i * w, i * w + w)) > t);
  const out = []; let a = -1, last = -1;
  for (let i = 0; i <= n; i++) { if (i < n && on[i]) { if (a < 0) a = i; last = i; } else if (a >= 0 && (i === n || (i - last) * w > gap * SR)) { if ((last - a) * w >= min * SR) out.push([Math.max(0, a * w / SR - pre), (last + 1) * w / SR]); a = -1; } }
  return out;
}
// Makes [loop body] with a seamless seam: the end is cross-faded into what comes before the start.
// Returns samples with `guard` seconds of real continuation on both sides, so the codec never sees an edge at the seam.
export function seamless(x, len, xf = 1.5, guard = .06) {
  const n = sec(len), f = sec(xf), g = sec(guard), y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = x[f + i];
  for (let i = 0; i < f; i++) { const k = i / f, j = n - f + i; y[j] = x[f + j] * Math.cos(k * Math.PI / 2) + x[i] * Math.sin(k * Math.PI / 2); }
  const z = new Float32Array(n + 2 * g); for (let i = 0; i < z.length; i++) z[i] = y[((i - g) % n + n) % n];
  return { data: z, start: g, end: g + n };
}
// Loudness of the loudest `win` seconds after a K-weighting-like filter; comparable between sounds.
export function loudness(x, win = .05) {
  const k = eq(x, ['hp', 60, .5], ['high', 1700, .7, 4]), w = Math.min(k.length, sec(win)); let e = 0, best = 0;
  for (let i = 0; i < k.length; i++) { e += k[i] * k[i]; if (i >= w) e -= k[i - w] * k[i - w]; if (e > best) best = e; }
  return toDb(Math.sqrt(best / Math.max(1, w)));
}

// Share of energy below 250 Hz and above 2500 Hz in the 170 ms after the attack (or from `at`).
export function shares(x, at = 0, n = 8192) {
  const re = new Float64Array(n), im = new Float64Array(n); for (let i = 0; i < n; i++) re[i] = (x[at + i] || 0) * (i < 64 ? 1 : .5 + .5 * Math.cos(Math.PI * i / n));
  fft(re, im); let lo = 0, mid = 0, hi = 0; for (let k = 2; k < n / 2; k++) { const f = k * SR / n, p = re[k] ** 2 + im[k] ** 2; if (f < 250) lo += p; else if (f < 2500) mid += p; else hi += p; }
  const s = lo + mid + hi || 1; return [lo / s, mid / s, hi / s];
}
// Tilts a sound with two shelves until its low and high shares match. Keeps variations alike and every gun in its own colour.
export function balance(x, lo, hi, { at = 0, max = 16 } = {}) {
  let gl = 0, gh = 0, y = x; const mid = 1 - lo - hi;
  for (let i = 0; i < 9; i++) {
    const [l, m, h] = shares(y, at); gl += 8 * Math.log10((lo / mid) / (l / m + 1e-6)); gh += 8 * Math.log10((hi / mid) / (h / m + 1e-6));
    gl = Math.max(-max * 1.5, Math.min(max, gl)); gh = Math.max(-max, Math.min(max, gh)); y = biquad(biquad(x, 'low', 230, .8, gl), 'high', 2900, .8, gh);
  }
  return y;
}
// Shortens pauses inside speech to at most `gap` seconds.
export function tighten(x, gap = .07, th = -30) {
  const e = events(x, { th, gap: gap, min: .01, pre: .004 }), out = []; let y = null;
  for (const [a, b] of e) { const p = fade(cut(x, a, b + .035), .003, .02); y = y ? mix([y], [p, 1, y.length / SR + Math.max(0, gap - .035)]) : p; }
  return y || x;
}

// ===================================================================== files
const cacheDir = path.join(os.tmpdir(), 'clutch-audio-cache');
let SRC = '';
const memo = new Map();
export const setSource = dir => { SRC = path.resolve(dir); };
// Decodes any audio file to mono 48 kHz. ch: 'mix' (default), 0 or 1. Decoded files are cached in the temp folder.
export function load(rel, ch = 'mix') {
  const key = rel + '|' + ch; if (memo.has(key)) return memo.get(key);
  const file = path.isAbsolute(rel) ? rel : path.join(SRC, rel), st = fs.statSync(file);
  const c = path.join(cacheDir, `${Buffer.from(file).toString('base64url').slice(-90)}-${st.size}-${ch}.f32`);
  if (!fs.existsSync(c)) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const pan = ch === 'mix' ? ['-ac', '1'] : ['-af', `pan=mono|c0=c${ch}`];
    fs.writeFileSync(c, execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', ...pan, '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 }));
  }
  const b = fs.readFileSync(c), x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
  memo.set(key, x); return x;
}
export function wav(x) {
  const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  const r = rng(99); for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767 + (r() - r()) * .5))), 44 + i * 2);
  return b;
}

// ===================================================================== instruments
const part = (rel, o) => trim(load(rel), o);
// Struck object: a sum of decaying partials [hz, decay seconds, level].
export function modal(s, parts, seed = 1, att = .0003) {
  const r = rng(seed), y = silence(s);
  for (const [hz, dec, amp] of parts) { const ph = r() * TAU, w = TAU * hz / SR, k = Math.exp(-1 / (dec * SR)); let e = amp; for (let i = 0; i < y.length; i++) { y[i] += Math.sin(ph + w * i) * e * (1 - Math.exp(-i / (att * SR))); e *= k; } }
  return y;
}
const click = (ms, seed, f = 3000) => decay(eq(noise(ms / 1000 * 3, seed), ['hp', f * .4], ['lp', f * 2.4]), ms / 1000);
// Plucked string (Karplus-Strong with fractional tuning).
export function pluck(hz, s, { bright = .5, sustain = .9965, seed = 1 } = {}) {
  const y = silence(s), N = SR / hz - .5, n = Math.floor(N), fr = N - n, L = n + 2, d = new Float32Array(L), r = rng(seed); let lp = 0, prev = 0;
  for (let i = 0; i < L; i++) { lp += (.15 + .8 * bright) * (r() * 2 - 1 - lp); d[i] = lp; }
  for (let i = 0, p = 0; i < y.length; i++) { const a = d[(p + L - n) % L], b = d[(p + L - n - 1) % L], v = a + (b - a) * fr, o = (v + prev) * .5 * sustain; prev = v; d[p] = o; p = (p + 1) % L; y[i] = v; }
  return fade(y, .0005, .05);
}
// Band-limited saw, `det` cents detuned copies.
export function saw(hz, s, { det = [0], phase = 1 } = {}) {
  const y = silence(s), r = rng(phase);
  for (const c of det) { let p = r(); const inc = hz * 2 ** (c / 1200) / SR; for (let i = 0; i < y.length; i++) { let v = 2 * p - 1; if (p < inc) { const t = p / inc; v -= t + t - t * t - 1; } else if (p > 1 - inc) { const t = (p - 1) / inc; v -= t * t + t + t + 1; } y[i] += v / det.length; p += inc; if (p >= 1) p -= 1; } }
  return y;
}
const adsr = (x, a, h, r) => env(x, t => t < a ? .5 - .5 * Math.cos(Math.PI * t / a) : t < a + h ? 1 : Math.exp(-(t - a - h) / r));
const note = n => 440 * 2 ** ((n - 69) / 12);

// ===================================================================== recipes
// S[name] = { kind, loud: target loudness in dB, kbps, make(): one array, or several variations }
const S = {};
const def = (name, kind, loud, kbps, make, extra = {}) => { S[name] = { kind, loud, kbps, make, ...extra }; };
const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

// ------------------------------------------------ footsteps: a recorded step plus a boot thud
const FT = 'fantozzi/Fantozzi-footsteps/flac/Fantozzi-', KR = 'krpg/OGG/', RM = 'rdmetal/', R1 = 'rd100/', RP = 'rdrpg/';
const LR = ['L1', 'R1', 'L2', 'R2', 'L3', 'R3'], BOOT = [1, 8, 3, 7, 0, 4];
const boot = (i, hz = 420) => eq(norm(part(`${KR}footstep0${BOOT[i % 6]}.ogg`, { th: -22 })), ['lp', hz, .7], ['hp', 60]);
const calm = (x, crest) => { let m = 0; for (let i = 0; i + 2400 <= x.length; i += 480) m = Math.max(m, rms(x, i, i + 2400)); return limit(x, m * db(crest), .02); };   // no spike more than `crest` dB above the loudest 50 ms
const step = (x, lo, hi) => fade(calm(balance(compress(x, { th: -22, ratio: 2.6, att: .0015, rel: .06 }), lo, hi), 12.5), .0004, .06);
def('step_stone', 'step', -20.5, 56, () => many(6, i => {
  const a = norm(part(`${FT}Stone${LR[i]}.flac`, { th: -24 }));
  return step(mix([eq(a, ['hp', 140], ['peak', 2600, .8, 2], ['high', 7500, .7, -3]), 1], [boot(i), .55], [thump(.12, 150, 78, .02, .03), .28]), .16, .36, 'stone');
}));
def('step_sand', 'step', -21.5, 56, () => many(6, i => {
  const a = norm(compress(part(`${FT}Sand${LR[i]}.flac`, { th: -24 }), { th: -16, ratio: 3, att: .001, rel: .05 }));
  return step(mix([eq(a, ['hp', 220], ['lp', 8200, .6], ['peak', 1500, .8, 2]), .9], [boot(i, 260), .5], [thump(.12, 120, 64, .025, .035), .3]), .2, .34, 'sand');
}));
def('step_wood', 'step', -20, 56, () => many(5, i => {
  const w = [7, 3, 4, 8, 1][i], m = [6, 3, 7, 8, 4][i];
  const plank = norm(eq(part(`${RM}wood_misc_0${m}.ogg`, { th: -22 }), ['lp', 1900]));
  return step(mix([boot(i, 1400), .8], [decay(norm(part(`${RM}wood_hit_0${w}.ogg`, { th: -22 })), .22), .32, .002], [decay(plank, .28), .3, .004],
    [modal(.25, [[172 + i * 9, .05, 1], [318 + i * 14, .035, .6], [604 - i * 11, .022, .35]], i + 5), .34], [click(2, i + 15, 2600), .22], [eq(norm(part(`${FT}Stone${LR[i]}.flac`, { th: -24 })), ['hp', 900], ['lp', 6500]), .26]), .26, .14, 'wood');
}));
def('step_metal', 'step', -20, 56, () => many(5, i => {
  const sheet = norm(part(`${R1}metal_${['03', '07', '05', '04', '10'][i]}.ogg`, { th: -22 })), top = norm(part(`${RM}metal_sheet_0${[1, 2, 4, 5, 3][i]}.ogg`, { th: -22 }));
  return step(mix([boot(i, 900), .75], [decay(sheet, .38), .55, .001], [decay(eq(top, ['hp', 900]), .22), .2, .001],
    [modal(.4, [[388 + i * 17, .075, 1], [931 - i * 23, .055, .6], [1710 + i * 41, .035, .35], [2920 - i * 60, .02, .2]], i + 31), .2], [decay(eq(top, ['hp', 2200]), .2), .3], [eq(norm(part(`${FT}Stone${LR[(i + 2) % 6]}.flac`, { th: -24 })), ['hp', 1200]), .22]), .14, .28, 'metal');
}));
def('step_tile', 'step', -20.5, 56, () => many(5, i => {
  const a = norm(part(`${FT}Stone${LR[(i * 2 + 1) % 6]}.flac`, { th: -22 })), heel = norm(part(`${RP}item_stone_0${[2, 4, 3, 2, 4][i]}.ogg`, { th: -20 }));
  return step(mix([decay(eq(speed(a, 1.14), ['hp', 260], ['peak', 3900, 1, 4]), .34), .85], [decay(heel, .05), .22], [decay(boot(i, 380), .12), .24],
    [modal(.12, [[1180 + i * 46, .012, 1], [2370 - i * 70, .009, .7], [3850 + i * 90, .006, .4]], i + 12), .5]), .12, .42, 'tile');
}));
const cloth = (i, hz = 5200) => norm(eq(part(`${KR}cloth${i}.ogg`, { th: -20 }), ['hp', 160], ['lp', hz], ['peak', 2400, .7, 5]));
def('jump', 'step', -22.5, 48, () => many(2, i => fade(mix([cloth([1, 2][i]), .7], [boot(i + 2, 500), .5, .01], [norm(part(`${FT}Stone${LR[i * 3]}.flac`, { th: -22 })), .22, .008]), .002, .08)));
def('land', 'step', -17.5, 56, () => many(3, i => fade(balance(mix(
  [boot(i, 600), 1], [boot(i + 3, 500), .8, .028 + i * .006], [norm(part(`${FT}Stone${LR[i * 2]}.flac`, { th: -22 })), .45], [norm(part(`${FT}Sand${LR[i * 2 + 1]}.flac`, { th: -22 })), .25, .03],
  [thump(.22, 130, 52, .03, .055), .85], [cloth([2, 1, 3][i]), .22, .02], [eq(norm(part(`${KR}beltHandle1.ogg`)), ['lp', 7000]), .05, .035]), .42, .18), 0, .08)));

// ------------------------------------------------ weapon handling (recordings of real bolts, slides and airsoft reloads)
const ev = (file, a, b, o = { th: -26, pre: .002 }) => norm(trim(cut(load(file), a, b), o));
const LF3 = 'lfa3/equipment_clicks3.wav', AR = 'springy/assaultriflereload1_0.wav', PI = 'springy/gunreload1.wav', SG = 'springy/shotguncock_0.wav', ZR = 'zreload/reload.wav', ZS = 'zshotgun/ShotgunSounds/';
const lead = (x, s) => { let p = 0; for (let i = 1; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[p])) p = i; return fade(x.slice(Math.max(0, p - sec(s))), .001); };   // loudest point `s` seconds in
const slideNoise = (s, seed, lo = 1800, hi = 4200) => env(sweep(noise(s, seed), 'bp', t => lo + (hi - lo) * t / s, 1.4), t => Math.sin(Math.PI * Math.min(1, t / s)) ** 1.5);
const tock = (hz, seed = 3) => modal(.09, [[hz, .012, 1], [hz * 2.31, .008, .6], [hz * 4.1, .004, .5]], seed);
const warm = x => eq(x, ['hp', 90], ['peak', 320, .8, 4], ['high', 7000, .7, -5]);
def('dryfire', 'foley', -24, 56, () => fade(mix([ev(LF3, 5.08, 5.15), .8], [tock(1450), .5], [thump(.05, 420, 210, .006, .008), .35]), 0, .02));
def('mag_out', 'foley', -20, 56, () => warm(mix([ev(LF3, .86, .99), .75], [ev(PI, .07, .29), .8, .03], [slideNoise(.16, 5), .22, .04], [thump(.08, 260, 130, .01, .018), .3, .03])));
def('mag_in', 'foley', -18, 56, () => warm(mix([slideNoise(.04, 9, 3200, 1700), .26], [lead(ev('bmac/clipload1.wav', .02, .26), .02), .75, .004], [lead(ev(ZR, .57, .75), .02), .6, .008], [thump(.1, 240, 105, .012, .024), .6, .022])));
def('bolt_pull', 'foley', -19, 56, () => warm(mix([ev(AR, 1.04, 1.25), .75], [slideNoise(.14, 12, 1500, 3600), .3, .04], [ev(SG, .04, .2), .5, .12], [thump(.07, 300, 150, .01, .016), .3, .12])));
def('bolt_release', 'foley', -17, 56, () => warm(mix([slideNoise(.03, 14, 3600, 1800), .22], [ev(PI, 1.26, 1.5), 1, .008], [ev(SG, .2, .44), .35, .01], [thump(.1, 260, 105, .012, .022), .6, .01])));
def('slide_release', 'foley', -18, 56, () => warm(mix([ev(ZR, 1.16, 1.32), .8], [ev(KR + 'metalLatch.ogg', .03, .2), .55, .004], [thump(.07, 330, 160, .01, .015), .45, .004])));
def('pump', 'foley', -16.5, 64, () => warm(mix([ev(SG, .03, .2), .85], [slideNoise(.15, 21, 1300, 3000), .3, .05], [ev(SG, .2, .46), 1, .2], [ev(ZS + 'Rack.mp3', .6, 1.08), .22], [thump(.1, 250, 110, .012, .025), .5, .2])));
def('shell_in', 'foley', -20, 56, () => [[.67, .95], [.92, 1.21]].map(([a, b], i) => warm(mix([ev(ZS + 'Subsequent Shells.mp3', a, b), .5], [ev('bmac/singlebullet1.wav', .09, .22), .7, .03 + i * .01], [tock(820 + i * 90, 5 + i), .4, .1], [thump(.07, 280, 140, .01, .018), .45, .1]))));
def('draw_rifle', 'foley', -22, 56, () => many(2, i => warm(mix([cloth(1 + i), .8], [ev(LF3, [.18, 2.78][i], [.33, 2.98][i]), .32, .11], [ev(LF3, [3.72, 20.84][i], [3.88, 21.01][i]), .28, .2], [thump(.1, 210, 110, .015, .028), .35, .2], [eq(norm(part(KR + 'beltHandle2.ogg')), ['lp', 6000]), .08, .05]))));
def('draw_pistol', 'foley', -23, 56, () => warm(mix([cloth(2), .7], [ev(LF3, 2.15, 2.35), .35, .07], [ev(ZR, .57, .75), .22, .12])));
def('draw_knife', 'foley', -23, 56, () => many(2, i => fade(mix([norm(eq(part(`${KR}drawKnife${i + 1}.ogg`, { th: -22 }), ['hp', 500], ['peak', 5200, 1, 4])), .8], [env(modal(.5, [[4130 + i * 210, .16, 1], [6890 - i * 130, .11, .6], [9320, .07, .35]], 4 + i), t => Math.min(1, t / .07)), .14, .05], [cloth(3), .3]), .002, .08)));
def('scope_in', 'foley', -25, 56, () => fade(mix([ev('kui51/switch2.wav', .02, .15), .5], [ev('kui51/switch26.wav', .03, .14), .45, .055], [env(sweep(noise(.16, 8), 'bp', t => 900 + 9000 * t, 2), t => Math.sin(Math.PI * t / .16) ** 2), .16]), 0, .03));
def('scope_out', 'foley', -26, 56, () => fade(mix([ev('kui51/switch26.wav', .03, .14), .5], [ev('kui51/switch12.wav', 0, .05), .35, .045], [env(sweep(noise(.13, 9), 'bp', t => 2200 - 11000 * t, 2), t => Math.sin(Math.PI * t / .13) ** 2), .14]), 0, .03));
def('awp_bolt', 'foley', -18, 64, () => warm(fade(mix(
  [ev(LF3, 1.45, 1.67), .5], [ev(LF3, 21.27, 21.5), .35, .012],                                       // handle up
  [slideNoise(.17, 31, 1200, 2900), .34, .12], [ev(SG, .03, .2), .62, .25], [thump(.07, 260, 130, .012, .02), .3, .25],   // back
  [slideNoise(.15, 32, 2900, 1300), .32, .42], [ev(PI, 1.26, 1.5), .8, .54], [thump(.1, 230, 100, .014, .026), .55, .54], // forward
  [ev(LF3, 13.28, 13.46), .6, .68], [ev(KR + 'metalLatch.ogg', .03, .2), .35, .685]), 0, .05)));                     // handle down

// ------------------------------------------------ bullet impacts
const debris = (i, hz = 9000) => norm(eq(part(`${RP}stones_0${i}.ogg`, { th: -20 }), ['hp', 700], ['lp', hz]));
const crack = (seed, f = 2600, ms = 26) => mix([decay(eq(noise(.12, seed), ['hp', 900], ['peak', f, 1.1, 10], ['lp', 12000]), ms / 1000 * 2.2), .5], [click(2.2, seed + 50, 5200), .6]);
def('hit_stone', 'hit', -15.5, 64, () => many(4, i => fade(balance(mix([crack(40 + i, 2100 + i * 260), 1], [norm(part(`${R1}slam_0${[1, 5, 6, 1][i]}.ogg`, { th: -18 })), .45], [debris(1 + i % 4), .3, .02], [thump(.12, 260 - i * 14, 92, .012, .028), .45],
  [env(eq(noise(.4, 70 + i), ['hp', 1800], ['lp', 7800]), t => .2 * Math.exp(-t / .075) * (1 - Math.exp(-t / .006))), 1]), .3, .33), 0, .1)));
def('hit_wood', 'hit', -15.5, 64, () => many(4, i => fade(balance(mix([crack(50 + i, 1500, 14), .55], [norm(part(`${RM}wood_${['breaking_01', 'hit_03', 'breaking_02', 'hit_01'][i]}.ogg`, { th: -18 })), [.5, .7, .45, .7][i]], [norm(part(`${RM}wood_hit_0${[7, 9, 7, 8][i]}.ogg`, { th: -18 })), .6],
  [modal(.3, [[236 + i * 21, .05, 1], [512 - i * 17, .034, .8], [935 + i * 33, .02, .5]], i + 3), .5]), .27, .13), 0, .08)));
def('hit_metal', 'hit', -15, 64, () => many(4, i => fade(mix([crack(60 + i, 3600, 9), .5], [norm(part(`${RM}${['hammer_01', 'metal_hit_04', 'hammer_02', 'metal_hit_01'][i]}.ogg`, { th: -18 })), .7], [decay(norm(part(`kscifi/Audio/impactMetal_00${i}.ogg`, { th: -18 })), .35), .3],
  [modal(.7, [[742 + i * 58, .11, .8], [1687 - i * 91, .15, 1], [2893 + i * 133, .12, .8], [4377 - i * 160, .08, .55], [6120 + i * 97, .045, .35]], i + 9), .34], [thump(.08, 240, 110, .01, .02), .4]), 0, .15)));
def('hit_sand', 'hit', -18, 56, () => many(3, i => fade(balance(mix([thump(.16, 190 - i * 12, 62, .018, .04), .5], [decay(eq(noise(.06, 80 + i), ['lp', 2600], ['hp', 300]), .05), .6], [norm(part(`${FT}Sand${LR[i * 2]}.flac`, { th: -22 })), .32, .004],
  [env(eq(pink(.5, 90 + i), ['hp', 900], ['lp', 5200]), t => Math.exp(-t / .1) * (1 - Math.exp(-t / .012))), 1.3], [click(2.5, 88 + i, 2600), .35]), .4, .2), 0, .12)));
def('hit_flesh', 'hit', -14.5, 64, () => many(4, i => fade(balance(mix([norm(part(`${R1}hit_0${[3, 4, 3, 4][i]}.ogg`, { th: -18 })), .6], [norm(part(`${KR}${['chop', 'bookPlace1', 'bookPlace3', 'bookPlace2'][i]}.ogg`, { th: -18 })), .7],
  [decay(norm(eq(part(`${RP}creature_slime_0${[1, 3, 2, 1][i]}.ogg`, { th: -14 }), ['hp', 500], ['lp', 6500])), .16), .3, .006], [thump(.14, 210 - i * 12, 74, .016, .034), .75], [crack(95 + i, 1700, 7), .35]), .42, .1), 0, .07)));
// Helmet "dink": a hard steel plate struck once - sharp, high, gone in a fifth of a second.
def('hit_head', 'hit', -11.5, 72, () => many(3, i => fade(mix([modal(.42, [[2240 + i * 74, .062, 1], [3385 - i * 52, .05, .85], [4710 + i * 101, .034, .8], [6840 - i * 140, .022, .55], [9150, .012, .4], [1130 + i * 30, .03, .35]], i + 21), .62],
  [crack(100 + i, 4200, 8), .55], [norm(part(`${RM}${['hammer_02', 'hammer_04', 'metal_hit_01'][i]}.ogg`, { th: -18 })), .5], [norm(part(`${KR}chop.ogg`, { th: -18 })), .3, .003], [thump(.09, 320, 120, .01, .022), .5]), 0, .1)));
def('ricochet', 'hit', -18, 64, () => many(4, i => {
  const s = .62 + .06 * i, f0 = [3900, 3200, 4600, 2700][i], f1 = [1500, 1250, 2050, 900][i], vib = 24 + i * 7;
  const f = t => (f1 + (f0 - f1) * Math.exp(-t / (.2 + .03 * i))) * (1 + .018 * Math.sin(TAU * vib * t));
  const bell = t => (1 - Math.exp(-t / .012)) * Math.exp(-t / .17);
  return fade(mix([crack(110 + i, 3000, 10), .55], [modal(.15, [[3120 + i * 200, .03, 1], [5230, .02, .6]], i), .3], [env(tone(s, f, { shape: v => v + .25 * v * v * v }), bell), .42, .004], [env(sweep(noise(s, 120 + i), 'bp', f, 9), bell), .9, .004], [env(sweep(noise(s, 140 + i), 'bp', t => f(t) * 1.98, 12), bell), .3, .004]), 0, .15);
}));
// A bullet passing the ear: the tiny supersonic snap, then the torn air behind it.
def('whiz', 'whiz', -15, 64, () => many(4, i => {
  const w = norm(part(`swoshes/swosh-${['01', '05', '12', '20'][i]}.flac`, { th: -16 })), s = .2 + i * .02, pass = .035;
  const bell = t => Math.exp(-Math.abs(t - pass) / (t < pass ? .012 : .042));
  return fade(mix([click(1.3, 150 + i, 6500), .8, pass - .003], [env(sweep(noise(s, 160 + i), 'bp', t => 1700 + 6200 / (1 + Math.exp((t - pass) / .012)), 1.6), bell), 1], [env(speed(w, 2.6), t => Math.exp(-t / .07)), .35]), .002, .05);
}));
// Spent brass: a tiny bell that bounces faster and faster.
def('shell_drop', 'foley', -27, 56, () => many(4, i => {
  const r = rng(170 + i), base = 3650 + i * 310, L = []; let t = 0, gap = .125 - i * .012, v = 1;
  for (let k = 0; k < 5; k++) { L.push([modal(.12, [[base * (1 + .012 * (r() - .5)), .02 + .012 * r(), 1], [base * 1.61, .016, .75], [base * 2.43, .010, .5], [base * .46, .007, .3]], k * 7 + i, .0001), v, t], [click(.8, k + 180, 7000), v * .5, t]); t += gap; gap *= .66 + .08 * r(); v *= .58; }
  return fade(mix(...L, [norm(part('bmac/singlebullet1.wav', { th: -16 })), .25]), 0, .05);
}));

// ------------------------------------------------ knife
const swosh = (n, r = 1) => norm(eq(speed(part(`swoshes/swosh-${String(n).padStart(2, '0')}.flac`, { th: -20 }), r), ['hp', 250]));
def('knife_slash', 'foley', -18, 56, () => [3, 9, 15].map((n, i) => fade(mix([swosh(n, 1.15 + i * .06), .9], [env(sweep(noise(.2, 200 + i), 'bp', t => 1100 + 4200 * Math.exp(-(((t - .07) / .04) ** 2)), 1.6), t => Math.exp(-(((t - .07) / .035) ** 2))), .7]), .004, .05)));
def('knife_wall', 'hit', -16, 64, () => many(2, i => fade(mix([norm(part(`${RM}hammer_0${[3, 4][i]}.ogg`, { th: -18 })), .6], [modal(.45, [[2810 + i * 170, .09, 1], [4480, .06, .7], [7010 - i * 200, .04, .45]], i + 41), .32], [crack(210 + i, 2400, 12), .5], [debris(4), .22, .02], [thump(.07, 220, 110, .01, .016), .4]), 0, .1)));
def('knife_flesh', 'hit', -15, 64, () => many(2, i => fade(balance(mix([decay(norm(part(`${KR}knifeSlice${['', '2'][i]}.ogg`, { th: -16 })), .4), .35], [norm(part(`${KR}chop.ogg`, { th: -18 })), .7, .01], [decay(norm(part(`${RP}creature_slime_0${i * 2 + 1}.ogg`, { th: -14 })), .22), .45, .015], [thump(.14, 190, 76, .016, .034), .7, .008]), .38, .16), .001, .08)));

// ------------------------------------------------ grenades
def('nade_pin', 'foley', -22, 56, () => fade(mix([ev(LF3, 7.22, 7.34), .6], [norm(part(`${RM}keys_01.ogg`, { th: -20 })), .2, .02], [modal(.3, [[5230, .05, 1], [7900, .035, .6], [3310, .03, .5]], 7), .2, .06], [ev(LF3, 7.96, 8.04), .5, .11]), 0, .05));
def('nade_throw', 'foley', -22, 56, () => fade(mix([swosh(22, .78), .7], [cloth(1), .55], [eq(ev(LF3, 8.6, 8.7), ['hp', 1500]), .16, .05]), .003, .08));
const can = (i, r = 1) => modal(.3, [[1130 * r, .032, 1], [1890 * r, .026, .8], [3070 * r, .018, .6], [4920 * r, .011, .4], [640 * r, .02, .5]], i + 51);
def('nade_bounce', 'nade', -17, 56, () => many(3, i => fade(mix([can(i, 1 + i * .07), .6], [norm(part(`${RM}metal_hit_0${[4, 5, 1][i]}.ogg`, { th: -18 })), .35], [norm(part(`${FT}Stone${LR[i]}.flac`, { th: -18 })), .25], [crack(220 + i, 1700, 6), .3], [thump(.07, 300 - i * 20, 130, .01, .018), .6]), 0, .08)));
// Explosions: crack, pressure wave, a recorded blast for the texture, rumble, falling grit and the echo of the town.
const blast = (len, o) => {
  const { f0 = 120, f1 = 34, boomDecay = .22, tail = 1.4, toneHz = 1500, seed = 300, rec = [], bright = 1, grit = .25 } = o;
  const core = mix([click(5, seed, 4200), 1.1 * bright], [thump(len * .6, f0, f1, .06, boomDecay), 1.25], [decay(eq(noise(.5, seed + 1), ['lp', 5200 * bright], ['hp', 90]), .22), .75],
    [env(sweep(noise(len * .8, seed + 2), 'lp', t => 240 + 5200 * bright * Math.exp(-t / .07), .8), t => Math.exp(-t / (boomDecay * .9))), .9], ...rec);
  const hot = drive(norm(balance(drive(gain(norm(core), 1.25), 1.8), o.lo ?? .5, o.hi ?? .2)), 1.3), wet = space(hot, { time: tail, tone: toneHz, low: 45, pre: .018, seed: seed + 5, build: .05, echoes: [[.11, .8], [.19, .6], [.31, .4]] });
  const dust = env(eq(noise(len, seed + 7), ['hp', 1400], ['lp', 6800]), t => grit * .12 * Math.exp(-t / (len * .22)) * (1 - Math.exp(-t / .12)) * (.6 + .4 * Math.sin(t * 61) * Math.sin(t * 23)));
  const fall = o.fall ?? .32, y = limit(norm(mix([hot, 1], [wet, .34]).slice(0, sec(len)), 2), 1);
  return fade(mix([env(y, t => .1 * Math.exp(-t / (fall * 3.2)) + .9 * Math.exp(-((t / fall) ** .85))), 1], [dust, .8]).slice(0, sec(len)), 0, len * .35);
};
const SF = 'kscifi/Audio/';
def('he_explode', 'boom', -6, 72, () => many(2, i => blast(2.3, { seed: 300 + i * 20, f0: 135 - i * 10, f1: 36, boomDecay: .2, rec: [[norm(part(`rdbang/${['cannon_02', 'bang_06'][i]}.ogg`, { th: -14 })), .7], [decay(norm(part(`${SF}explosionCrunch_00${i}.ogg`, { th: -14 })), .9), .5], [debris(3), .16, .25]] })));
def('flash_explode', 'boom', -6.5, 72, () => blast(1.5, { seed: 340, fall: .13, lo: .25, hi: .45, f0: 210, f1: 62, boomDecay: .07, tail: .8, toneHz: 4200, bright: 2, grit: .1, rec: [[norm(part('rdbang/bang_09.ogg', { th: -12 })), .6], [env(mix([tone(1.4, 3150), 1], [tone(1.4, 4710), .4]), t => .09 * Math.exp(-t / .35) * Math.min(1, t / .02)), 1]] }));
def('smoke_pop', 'nade', -12, 64, () => fade(balance(mix([thump(.25, 230, 60, .025, .06), 1], [crack(360, 1500, 16), .6], [norm(part('rdbang/shot_01.ogg', { th: -14 })), .5], [env(eq(pink(1, 361), ['hp', 700], ['lp', 7000]), t => .5 * (1 - Math.exp(-t / .03)) * Math.exp(-t / .28)), 1]), .4, .2), 0, .3));
const hiss = seed => { const n = noise(8.2, seed), m = pink(8.2, seed + 1); return mix([env(eq(n, ['hp', 2200], ['lp', 9000, .6], ['peak', 4300, .8, 5]), t => .34 * (1 + .13 * Math.sin(t * 5.1) + .09 * Math.sin(t * 13.7))), 1], [env(eq(m, ['hp', 240], ['lp', 1900]), t => .55 * (1 + .2 * Math.sin(t * 3.3 + 1))), 1]); };
def('smoke_hiss', 'flame', -24, 48, () => hiss(370), { loop: [4.6, 1.2] });
def('molotov_break', 'nade', -12, 72, () => fade(balance(mix([norm(part(`${R1}glass_04.ogg`, { th: -18 })), .75], [norm(part(`${R1}glass_05.ogg`, { th: -18 })), .5, .025], [crack(380, 3200, 9), .4], [thump(.6, 130, 48, .06, .1), .35, .05],
  [env(sweep(noise(1.3, 381), 'lp', t => 300 + 3300 * Math.exp(-(((t - .2) / .2) ** 2)), .8), t => (1 - Math.exp(-t / .05)) * Math.exp(-t / .3)), .8, .04]), .2, .5), 0, .4));
def('fire', 'flame', -22, 56, () => {
  const s = 9, r = rng(390), rec = norm(gate(eq(cut(load('pagdev/fire.wav'), 4, 4 + s), ['hp', 120]), -60, -6)), L = [];
  for (let t = .05; t < s - .1; t += .02 + r() * .13) L.push([click(.5 + r() * 1.6, Math.floor(r() * 1e6), 1600 + r() * 3800), .1 + .5 * r() ** 4, t]);
  const roar = env(eq(pink(s, 391), ['lp', 520], ['hp', 50]), t => .9 * (1 + .25 * Math.sin(t * 7.3) * Math.sin(t * 2.9) + .15 * Math.sin(t * 17)));
  const flut = env(eq(pink(s, 392), ['hp', 500], ['lp', 3200]), t => .33 * (1 + .35 * Math.sin(t * 9.1 + Math.sin(t * 4)) ** 2));
  return tilt(mix([roar, 1], [flut, 1], [rec, .5], [mix(...L), .9]), .38, .13);
}, { loop: [6.4, 1.4] });

// ------------------------------------------------ bomb and pickups
const beep = (hz, s, k = 1) => env(mix([tone(s, hz, { shape: v => Math.tanh(v * 1.8) }), .8], [tone(s, hz * 2.003), .12 * k], [tone(s, hz * 3.01), .07 * k]), t => Math.min(1, t / .0015) * Math.min(1, (s - t) / .006));
const box = x => eq(pad(x, x.length / SR + .035), ['hp', 500], ['peak', 2700, 1.2, 4], ['lp', 9000]);
// (box() rings a little, so give it room to finish)
def('c4_beep', 'beep', -13, 64, () => box(mix([beep(2480, .095), 1], [click(.8, 400, 5000), .14], [space(beep(2480, .095), { time: .16, tone: 6000, pre: .003, build: .004 }), .2])));
def('c4_key', 'foley', -21, 56, () => [1290, 1447, 1624, 1180].map((hz, i) => box(mix([ev('kui51/' + ['switch13', 'switch7', 'switch12', 'click3'][i] + '.wav', 0, .15), .45], [beep(hz, .055), .5, .012]))));
def('c4_planted', 'beep', -12.5, 64, () => box(mix([ev(LF3, 12.53, 12.75), .4], [beep(1860, .07), .7, .1], [beep(2210, .07), .75, .2], [beep(2780, .2), .9, .3], [space(mix([beep(2210, .07), .7], [beep(2780, .2), .9, .1]), { time: .5, tone: 5000 }), .16, .2])));
def('c4_explode', 'boom', -4.5, 80, () => {
  const a = blast(4.8, { fall: .8, lo: .58, hi: .15, seed: 420, f0: 105, f1: 26, boomDecay: .55, tail: 3.1, toneHz: 1100, grit: .5, rec: [[norm(part(`${SF}explosionCrunch_003.ogg`, { th: -14 })), .7], [norm(part('rdbang/cannon_02.ogg', { th: -12 })), .7], [norm(eq(load('joth/Chunky Explosion.mp3'), ['lp', 3000])), .8, .01], [norm(part(`${SF}lowFrequency_explosion_000.ogg`, { th: -16 })), .6, .02], [debris(3), .14, .5], [debris(2), .12, .9]] });
  const rumble = env(sweep(pink(4.8, 430), 'lp', t => 70 + 240 * Math.exp(-t / .8), .9), t => 1.1 * (1 - Math.exp(-t / .15)) * Math.exp(-t / 1.1));
  return fade(mix([a, 1], [norm(rumble), .22]), 0, 1.6);
});
def('defuse_start', 'beep', -19, 56, () => box(mix([ev(LF3, 16.12, 16.42), .55], [norm(part(`${RM}tools_08.ogg`, { th: -20 })), .25, .1], [beep(1560, .045, .5), .4, .28], [beep(1560, .045, .5), .4, .36])));
def('defuse_done', 'beep', -14, 64, () => box(mix([ev(LF3, 11.36, 11.58), .7], [click(1.5, 440, 4800), .4], [beep(2480, .07), .55, .09], [env(tone(.34, t => 1980 * Math.exp(-t / .5), { shape: v => Math.tanh(v * 1.6) }), t => Math.min(1, t / .004) * Math.exp(-t / .16) * Math.min(1, (.34 - t) / .12)), .6, .17])));
def('pickup', 'foley', -21, 56, () => many(2, i => warm(mix([cloth(2 - i), .6], [ev(LF3, [20.84, 21.97][i], [21.01, 22.18][i]), .5, .03], [ev('bmac/clipload1.wav', .02, .26), .4, .05], [thump(.07, 240, 120, .01, .02), .3, .06]))));
def('drop', 'foley', -18, 56, () => many(2, i => fade(warm(mix([norm(part(`${R1}metal_${['06', '01'][i]}.ogg`, { th: -18 })), .6], [ev(SG, .03, .2), .45], [norm(part(`${FT}Stone${LR[i + 2]}.flac`, { th: -18 })), .35], [thump(.12, 190, 80, .016, .03), .7], [ev(LF3, 3.25, 3.42), .4, .13 + i * .03], [thump(.07, 210, 110, .012, .018), .35, .13 + i * .03])), 0, .08)));

// ------------------------------------------------ interface
const KI = 'kinterface/Audio/';
const bell = (hz, s, d = .25, seed = 1) => modal(s, [[hz, d, 1], [hz * 2.005, d * .6, .35], [hz * 3.01, d * .35, .16], [hz * 4.2, d * .2, .08]], seed, .002);
def('ui_hover', 'ui', -31, 48, () => fade(mix([norm(part(KI + 'tick_002.ogg')), .5], [modal(.05, [[1900, .008, 1], [3100, .005, .5]]), .5]), 0, .01));
def('ui_click', 'ui', -24, 56, () => fade(mix([norm(part(KI + 'select_001.ogg')), .55], [modal(.09, [[1240, .016, 1], [2480, .01, .5], [620, .014, .5]]), .6], [ev('kui51/switch13.wav', 0, .03), .35]), 0, .02));
def('ui_back', 'ui', -25, 56, () => fade(mix([norm(part(KI + 'back_002.ogg')), .55], [modal(.09, [[830, .018, 1], [1660, .01, .4], [415, .016, .5]]), .6]), 0, .02));
def('buy', 'ui', -21, 56, () => fade(mix([ev('bmac/clipload1.wav', .02, .26), .6], [ev(LF3, 21.97, 22.18), .4, .05], [bell(1318, .25, .05), .16, .05], [bell(1976, .25, .07, 2), .16, .1]), 0, .05));
def('buy_fail', 'ui', -23, 56, () => fade(mix([env(tone(.09, 196, { shape: v => Math.tanh(v * 2.5) }), t => Math.min(1, t / .003) * Math.min(1, (.09 - t) / .01)), .6], [env(tone(.13, 165, { shape: v => Math.tanh(v * 2.5) }), t => Math.min(1, t / .003) * Math.min(1, (.13 - t) / .02)), .6, .115], [click(1.5, 450, 2200), .3]), 0, .02));
def('kill', 'ui', -21, 56, () => fade(mix([thump(.1, 340, 170, .012, .022), .5], [modal(.16, [[1480, .022, 1], [2217, .018, .7], [3330, .012, .6], [5200, .007, .4]], 3), .6], [click(1.2, 460, 5200), .8]), 0, .03));
def('headshot_kill', 'ui', -19.5, 56, () => fade(mix([thump(.1, 360, 170, .012, .022), .6], [modal(.4, [[2093, .07, 1], [3136, .055, .7], [4720, .035, .45], [6900, .02, .25]], 4), .5], [click(1, 461, 6000), .5], [modal(.3, [[2793, .06, 1], [4186, .04, .5]], 5), .28, .055]), 0, .08));

// ------------------------------------------------ guns: real recordings (The Free Firearm Sound Library, CC0)
// near: [file, seconds of each shot used]; far: [file, second] from the mid-distance microphones, used for the tail.
// A raw close recording is a 20 ms spike and a faint echo, so every gun is built in layers: the spike, a compressed copy that
// brings the blast up, a pressure thump, the moving parts of the action and the outdoor tail.
const FF = 'ffsl/Prepared SFX Library/';
const shot = (file, t, len = 1.4, ch = 0) => { const x = eq(cut(load(FF + file, ch), t - .012, t + len), ['hp', 38]); return norm(x.slice(Math.max(0, onset(x, -22) - 12))); };
function gun(o) {
  const { near, far, r = 1, punch = [150, 55, .05], punchLv = .8, body = .12, bodyLv = .8, bodyHz = 3200, snap = 3000, snapLv = .5, mech = [], tailLv = .3, tailLen = 1, tailHz = 5200, bands = [], k = 2, len = 1.2, lo = .3, hi = .3, seed = 1 } = o;
  const takes = near[1].map((t, i) => {
    const raw = speed(shot(near[0], t, 1.2), r * (1 + [0, .012, -.011, .006][i % 4]));
    const spike = fade(raw.slice(0, sec(.09)), 0, .03);
    const blastLayer = norm(compress(fade(raw.slice(0, sec(.11)), 0, .05), { th: -30, ratio: 5, att: .0025, rel: .07 }));
    // Blast body: the recording's own spike smeared over `body` seconds, so its colour stays that of the gun.
    const smear = norm(space(eq(spike, ['lp', bodyHz, .6]), { time: body * 9, tone: bodyHz, low: 110, pre: .0006, build: .0016, seed: seed + i * 7 }));
    const hit = mix([spike, 1], [env(blastLayer, t => Math.exp(-t / (body * 1.3))), .55], [env(smear, t => Math.exp(-t / body)), bodyLv],
      [fade(thump(punch[2] * 7, punch[0] * (1 + i * .02), punch[1], .022, punch[2]), 0, punch[2] * 2), punchLv], [decay(eq(noise(.06, seed + 40 + i), ['hp', snap * .6], ['peak', snap, 1, 8], ['lp', Math.min(15000, snap * 3.4)]), .03), snapLv], ...mech);
    const hot = drive(norm(balance(drive(norm(balance(eq(hit, ...bands), lo, hi)), k), lo, hi)), 1.15);
    // The tail starts 0.2 s into the mid-distance recording, behind its own echoes: only the smooth roll-off is wanted here.
    const late = far[1][i % far[1].length] + .2, t0 = compress(speed(eq(cut(load(FF + far[0], 0), late, late + tailLen + .3), ['hp', 110], ['lp', tailHz]), r), { th: -40, ratio: 2, att: .004, rel: .2 });
    const tail = env(gain(t0, 1 / (rms(t0, 0, sec(.12)) || 1)), t => (1 - Math.exp(-t / .025)) * Math.exp(-3.2 * t / tailLen));
    return fade(shape(mix([hot, 1], [tail, tailLv, .01]).slice(0, sec(len)), 2.5, 0), 0, len * .4);
  }).map(x => master(x, o.loud));
  const fix = [[.07, .17], [.3, .5]].map(([a, b]) => { const v = takes.map(x => toDb(rms(x, sec(a), sec(b)) / rms(x, 0, sec(.03)))), want = Math.min(...v) * .6 + v.reduce((p, q) => p + q) / v.length * .4; return v.map(l => Math.max(-14, Math.min(7, want - l))); });
  return takes.map((x, i) => env(x, t => db(t < .12 ? fix[0][i] * t / .12 : fix[0][i] + (fix[1][i] - fix[0][i]) * Math.min(1, (t - .12) / .28))));
}
const act = (x, g, at) => [decay(warm(x), .1), g * .55, at];                                                 // one sound of the action
const clack = () => ev(SG, .03, .2), ping = (hz, d = .05) => modal(.3, [[hz, d, 1], [hz * 1.63, d * .7, .6], [hz * 2.41, d * .5, .35]], 9);
def('fire_ak47', 'gun', -8, 80, () => gun({ loud: -8, lo: .4, hi: .25, near: ['AK-47/C_28P.wav', [.61, 3.256, 9.156]], far: ['AK-47/C_31P.wav', [.336, 4.398]], r: .95, punch: [148, 50, .062], punchLv: 1.15, body: 0.078, bodyLv: 1.05, bodyHz: 2700, snap: 2500, snapLv: .5,
  mech: [act(clack(), .16, .042)], tailLv: 0.05, tailLen: 1.1, bands: [['peak', 125, .9, 3], ['peak', 620, .8, 2], ['peak', 2400, .9, 4], ['high', 7000, .7, -3]], k: 2.3, len: 1.25, seed: 501 }), { far: 'far_rifle' });
def('fire_m4a4', 'gun', -8.8, 80, () => gun({ loud: -8.8, lo: .22, hi: .42, near: ['AR-15/D_32P.wav', [.702, 5.646, .702]], far: ['AR-15/D_24P.wav', [.546, 3.908]], r: 1.06, punch: [205, 82, .034], punchLv: .75, body: 0.043, bodyLv: 1, bodyHz: 5200, snap: 4300, snapLv: .85,
  mech: [act(ping(2650), .05, .036)], tailLv: 0.024, tailLen: .85, tailHz: 7000, bands: [['low', 160, .7, -2], ['peak', 1500, .9, -2], ['peak', 4100, .8, 5], ['high', 8000, .7, 2]], k: 1.9, len: 1, seed: 511 }), { far: 'far_rifle' });
def('fire_galil', 'gun', -8.8, 80, () => gun({ loud: -8.8, lo: .3, hi: .29, near: ['SKS/U_14P.wav', [3.576, 6.754, 13.29]], far: ['AR-15/D_24P.wav', [3.908, .546]], r: 1.07, punch: [176, 70, .042], punchLv: .85, body: 0.064, bodyLv: 1.05, bodyHz: 3600, snap: 3300, snapLv: .5,
  mech: [act(clack(), .1, .034)], tailLv: 0.042, tailLen: .9, bands: [['peak', 950, .8, 4], ['peak', 3000, 1, 2], ['high', 7500, .7, -2]], k: 2.1, len: 1.05, seed: 521 }), { far: 'far_rifle' });
def('fire_famas', 'gun', -9.2, 80, () => gun({ loud: -9.2, lo: .15, hi: .48, near: ['AR-15/D_32P.wav', [5.646, .702, 5.646]], far: ['Savage 10 .300 Blackout/T_17P.wav', [.86, 4.252]], r: 1.2, punch: [245, 104, .026], punchLv: .7, body: 0.042, bodyLv: 1.05, bodyHz: 6200, snap: 5400, snapLv: .8,
  mech: [act(ping(3900, .03), .05, .028)], tailLv: 0.028, tailLen: .75, tailHz: 7500, bands: [['low', 200, .7, -3], ['peak', 2100, 1, 3], ['peak', 5600, .9, 4]], k: 2, len: .9, seed: 531 }), { far: 'far_rifle' });
def('fire_glock', 'gun', -11, 76, () => gun({ loud: -11, lo: .2, hi: .3, near: ['Walther PPQ/X_39P.wav', [1.404, 6.442]], far: ['Walther PPQ/X_31P.wav', [1.082, 5.24]], r: 1.05, punch: [235, 112, .026], punchLv: .65, body: 0.04, bodyLv: 0.95, bodyHz: 3600, snap: 3100, snapLv: .45,
  mech: [act(ev(ZR, 1.16, 1.32), .12, .03)], tailLv: 0.03, tailLen: .65, bands: [['peak', 1250, .8, 3], ['high', 7000, .7, -2]], k: 1.7, len: .8, seed: 541 }), { far: 'far_pistol' });
def('fire_p250', 'gun', -10, 76, () => gun({ loud: -10, lo: .26, hi: .4, near: ['Bersa/F_47P.wav', [.332, 4.406]], far: ['Bersa/F_41P.wav', [.436, 4.806]], r: 1.02, punch: [205, 88, .034], punchLv: .8, body: 0.052, bodyLv: 1, bodyHz: 5000, snap: 4700, snapLv: .8,
  mech: [act(ev(ZR, 1.16, 1.32), .1, .034), act(ping(3300, .025), .04, .03)], tailLv: 0.034, tailLen: .75, tailHz: 6500, bands: [['peak', 420, .9, 3], ['peak', 3800, .9, 4]], k: 2, len: .85, seed: 551 }), { far: 'far_pistol' });
def('fire_deagle', 'gun', -7.8, 80, () => gun({ loud: -7.8, lo: .46, hi: .24, near: ['1911/A_42P.wav', [.938, 4.998]], far: ['1911/A_34P.wav', [1.54, 6.652]], r: .86, punch: [165, 46, .075], punchLv: 1.2, body: 0.085, bodyLv: 1.15, bodyHz: 3000, snap: 2900, snapLv: .65,
  mech: [act(ev(PI, 1.26, 1.5), .17, .05), act(ping(1870, .07), .07, .012)], tailLv: 0.042, tailLen: 1.15, bands: [['peak', 105, .9, 4], ['peak', 700, .8, -1], ['peak', 2800, 1, 3]], k: 2.4, len: 1.3, seed: 561 }), { far: 'far_pistol' });
def('fire_mac10', 'gun', -10, 76, () => gun({ loud: -10, lo: .34, hi: .17, near: ['Carl Gustav M45/G_31P.wav', [.308, 3.5, 6.726]], far: ['Carl Gustav M45/G_20P.wav', [.346, 5.264]], r: .88, punch: [190, 84, .034], punchLv: .95, body: 0.042, bodyLv: 1, bodyHz: 2200, snap: 1900, snapLv: .35,
  mech: [act(clack(), .2, .022)], tailLv: 0.026, tailLen: .55, tailHz: 4000, bands: [['peak', 300, .8, 4], ['peak', 1700, 1, 2], ['high', 5000, .7, -5]], k: 2.2, len: .65, seed: 571 }), { far: 'far_pistol' });
def('fire_mp9', 'gun', -10.5, 76, () => gun({ loud: -10.5, lo: .12, hi: .46, near: ['PPSh/P_30P.wav', [.968, 4.386, 11.42]], far: ['Carl Gustav M45/G_20P.wav', [5.264, .346]], r: 1.16, punch: [265, 130, .02], punchLv: .6, body: 0.036, bodyLv: 0.95, bodyHz: 5600, snap: 4900, snapLv: .7,
  mech: [act(ping(2900, .02), .06, .018)], tailLv: 0.026, tailLen: .5, tailHz: 7000, bands: [['low', 220, .7, -3], ['peak', 1900, .9, 3], ['peak', 5200, 1, 3]], k: 1.8, len: .6, seed: 581 }), { far: 'far_pistol' });
def('fire_nova', 'gun', -7.5, 80, () => gun({ loud: -7.5, lo: .48, hi: .23, near: ['Nova/O_21P.wav', [.428, 3.462]], far: ['Nova/O_17P.wav', [.692, 3.706]], r: .94, punch: [128, 42, .085], punchLv: 1.25, body: 0.115, bodyLv: 1.3, bodyHz: 3800, snap: 1700, snapLv: .7,
  mech: [], tailLv: 0.058, tailLen: 1.2, bands: [['peak', 95, .9, 3], ['peak', 480, .8, 3], ['peak', 1900, .8, 2]], k: 2.6, len: 1.35, seed: 591 }), { far: 'far_shotgun' });
def('fire_ssg08', 'gun', -8.2, 80, () => gun({ loud: -8.2, lo: .28, hi: .42, near: ['Tikka/W_29P.wav', [.576, 5.664]], far: ['Tikka/W_24P.wav', [.752, 5.374]], r: 1.05, punch: [168, 58, .06], punchLv: .95, body: 0.06, bodyLv: 1, bodyHz: 4600, snap: 3900, snapLv: .9,
  mech: [act(ping(2300, .08), .05, .01)], tailLv: 0.045, tailLen: 1.5, tailHz: 6500, bands: [['peak', 3500, .9, 5], ['peak', 300, .8, -2]], k: 2, len: 1.6, seed: 601 }), { far: 'far_sniper' });
def('fire_awp', 'gun', -6.6, 80, () => gun({ loud: -6.6, lo: .54, hi: .22, near: ['Mosin Nagant/M_21P.wav', [1.032, 9.154]], far: ['Mosin Nagant/M_26P.wav', [1.134, 6.102]], r: .8, punch: [122, 33, .15], punchLv: 1.5, body: 0.15, bodyLv: 1.35, bodyHz: 2900, snap: 2600, snapLv: .85,
  mech: [[norm(shot('1917/B_24P.wav', 6.73, .4)), .7, .004], act(ping(1400, .12), .06, .012)], tailLv: 0.085, tailLen: 2, bands: [['peak', 70, .8, 5], ['peak', 250, .8, 2], ['peak', 2500, .9, 4]], k: 3, len: 2.2, seed: 611 }), { far: 'far_sniper' });
// Suppressed pistol: no crack, just the cough of gas and the slide working.
def('fire_usp', 'quiet', -15.5, 72, () => [[1.404, 0], [6.442, 1]].map(([t, i]) => {
  const raw = speed(shot('Walther PPQ/X_39P.wav', t, .5), .84), puff = env(eq(pink(.4, 620 + i), ['hp', 260], ['lp', 3000, .6], ['peak', 1150, .8, 5]), t => (1 - Math.exp(-t / .0012)) * (Math.exp(-t / .02) + .28 * Math.exp(-t / .075)));
  return fade(drive(balance(mix([eq(raw.slice(0, sec(.2)), ['lp', 1350, .6], ['lp', 2600]), .9], [norm(puff), .62], [thump(.16, 215, 88, .012, .026), .75], [decay(eq(warm(ev(ZR, 1.03, 1.15)), ['lp', 5500]), .07), .07, .02], [decay(eq(warm(ev(ZR, 1.16, 1.32)), ['lp', 5500]), .09), .11, .05], [decay(eq(noise(.05, 630 + i), ['hp', 4200], ['lp', 10000]), .02), .12]), .3, .24), 1.3), 0, .12);
}));
// What is left of a shot after a few blocks: the boom and the echo off the houses.
const afar = (file, t, r, o) => { const x = compress(speed(shot(file, t, 1.6), r), { th: -28, ratio: 3, att: .001, rel: .15 }), y = eq(x, ['lp', o.hz, .6], ['lp', o.hz * 1.5, .6], ['hp', 60]);
  return fade(mix([y, .8], [thump(.4, o.f, o.f * .42, .03, .07), o.boom * .5], [space(y, { time: o.time, tone: o.hz * .8, low: 70, pre: .03, build: .05, seed: 640, echoes: [[.14, .9], [.24, .7], [.37, .5], [.55, .3]] }), .5]).slice(0, sec(o.len)), .0008, o.len * .5); };
const farOff = (...a) => env(balance(norm(afar(...a)), .42, .04), t => 10 ** (-1.15 * Math.min(1, t / .5) - .5 * t));
def('far_rifle', 'far', -15.5, 48, () => [farOff('AK-47/C_31P.wav', .336, .9, { hz: 1500, f: 120, boom: .7, time: 1.5, len: 1.9 }), farOff('AR-15/D_24P.wav', .546, .92, { hz: 1700, f: 130, boom: .6, time: 1.4, len: 1.8 })]);
def('far_pistol', 'far', -17.5, 48, () => farOff('1911/A_34P.wav', 1.54, 1, { hz: 1700, f: 160, boom: .45, time: 1.1, len: 1.4 }));
def('far_shotgun', 'far', -15, 48, () => farOff('CD/H_16P.wav', .604, .88, { hz: 1300, f: 100, boom: .9, time: 1.6, len: 1.9 }));
def('far_sniper', 'far', -13.5, 48, () => farOff('Mosin Nagant/M_26P.wav', 1.134, .84, { hz: 1350, f: 86, boom: 1, time: 2.3, len: 2.8 }));

// ------------------------------------------------ radio voice
// Windows' built-in voices -> compressor -> 350-3200 Hz -> mild distortion -> hiss -> squelch click at both ends.
const radio = (file, r, seed) => {
  const v = tighten(speed(trim(load(file), { th: -32, pre: .01, end: -38, post: .03 }), r)), band = x => eq(x, ['hp', 350, .7], ['hp', 350, .9], ['lp', 3200, .7], ['lp', 3200, .9]);
  const talk = norm(band(drive(norm(compress(eq(norm(v), ['hp', 300], ['peak', 2200, .7, 8]), { th: -24, ratio: 5, att: .003, rel: .09 })), 2.6))), lead = .055, n = talk.length / SR + lead + .07;
  const air = band(env(noise(n, seed), t => Math.min(1, t / .004) * Math.min(1, Math.max(0, (n - t) / .006)))), key = band(mix([click(3, seed + 1, 1800), 1], [click(2, seed + 2, 2600), .7, .014])), off = band(env(noise(.085, seed + 3), t => Math.min(1, t / .002) * (t < .05 ? 1 : Math.exp(-(t - .05) / .01))));
  return fade(mix([talk, .9, lead], [air, .045], [norm(key), .34], [norm(off), .26, n - .045], [norm(key), .2, n + .03]), .0005, .012);
};
const LINES = 'bomb_planted bomb_defused ct_win t_win go fire_in_the_hole flash_out smoke_out enemy_spotted need_backup cover_me sector_clear rush_a rush_b i_have_the_bomb bomb_dropped defusing nice_shot last_man affirmative'.split(' ');
for (const [i, l] of LINES.entries()) for (const team of ['ct', 't']) def(`vo_${l}_${team}`, 'radio', -14, 48, () => radio(`voice/vo_${l}_${team}.wav`, team === 't' ? .96 : 1.02, 700 + i * 4 + (team === 't' ? 2 : 0)));

// ------------------------------------------------ original music: D Phrygian dominant, low drums, a plucked string, a clock
// Like balance(), but measured over the whole piece.
const tilt = (x, lo, hi) => { let gl = 0, gh = 0, y = x; for (let i = 0; i < 7; i++) { const n = 1 << 16; let l = 0, m = 0, h = 0; for (let a = 0; a < Math.max(1, x.length - n / 2); a += n / 2) { const e = rms(y, a, Math.min(y.length, a + n)) ** 2, s = shares(y, a, n); l += s[0] * e; m += s[1] * e; h += s[2] * e; } const mid = 1 - lo - hi; gl = Math.max(-24, Math.min(12, gl + 8 * Math.log10((lo / mid) / (l / m + 1e-9)))); gh = Math.max(-12, Math.min(14, gh + 8 * Math.log10((hi / mid) / (h / m + 1e-9)))); y = biquad(biquad(x, 'low', 210, .7, gl), 'high', 2700, .7, gh); } return y; };
const taiko = (v = 1, hz = 62, seed = 1) => mix([thump(1, hz * 2.3, hz, .035, .17), .8 * v], [thump(.5, hz * 3.6, hz * 2.1, .02, .09), .7 * v], [modal(.4, [[hz * 4.3, .07, 1], [hz * 6.9, .045, .6], [hz * 9.4, .03, .4]], seed), .22 * v], [fade(decay(eq(noise(.2, 800 + seed), ['bp', 520, .6]), .13), .0006, .02), 1.3 * v], [fade(click(3, 820 + seed, 1500), .0003), .3 * v]);
const brass = (notes, s, { open = 2600, shut = 320, att = .03, rel = .5, hold = .2, tau = .35 } = {}) => mix(...notes.map((n, i) => [env(sweep(saw(note(n), s, { det: [-9, 2, 8], phase: 900 + n }), 'lp', t => shut + (open - shut) * Math.min(1, t / att) * Math.exp(-Math.max(0, t - att) / tau), .9), t => Math.min(1, t / att) * (t < att + hold ? 1 : Math.exp(-(t - att - hold) / rel))), (i ? .5 : .8) / notes.length ** .5]));
const oud = (n, v = 1, seed = 1) => [eq(pluck(note(n), 2.2, { bright: .42, sustain: .9962, seed: 930 + seed + n }), ['hp', 90], ['peak', 260, 1, 4], ['peak', 620, 1.4, 3], ['lp', 4200]), v];
const tick = (v = 1, hz = 2900) => [modal(.06, [[hz, .006, 1], [hz * 1.53, .004, .6], [hz * .38, .007, .5]], 3), v];
const hall = (x, time = 1.8, lv = .35, hz = 3000) => mix([x, 1], [space(x, { time, tone: hz, low: 150, pre: .022, build: .03, seed: 950 }), lv]);
const sting = (x, len, lo = .5, hi = .07) => { const y = hall(x).slice(0, sec(len)); return fade(tilt(y, lo, hi), 0, len * .35); };
def('round_start', 'ui', -19, 64, () => sting(mix([taiko(.8, 58, 1), 1], [taiko(1, 58, 2), 1, .2], [brass([38, 50, 57], 1.6, { open: 1900, rel: .35 }), .8, .2], [brass([62, 69], 1.2, { open: 2600, rel: .25, hold: .08 }), .28, .2], [...oud(74, .25), .2]), 1.9));
def('round_win', 'ui', -18, 64, () => sting(mix([taiko(1, 60, 3), 1], [brass([38, 50, 57, 62], 1, { rel: .2, hold: .1 }), .7], [brass([43, 55, 59, 62], 1, { rel: .2, hold: .12 }), .7, .26], [brass([45, 57, 62, 66, 69], 2.4, { open: 3200, rel: .8, hold: .5, tau: .7 }), .95, .52], [taiko(1, 60, 4), .9, .52], ...[74, 78, 81, 86].map((n, i) => [bell(note(n), 1.2, .3, i), .16, .52 + i * .085])), 2.9));
def('round_loss', 'ui', -19.5, 64, () => sting(mix([taiko(.9, 52, 5), 1], [brass([38, 50, 58], 1.4, { open: 1500, rel: .4, hold: .22 }), .8], [brass([33, 45, 57, 61], 1.4, { open: 1300, rel: .4, hold: .2 }), .75, .46], [brass([26, 38, 50, 53, 57], 2.4, { open: 1000, rel: .9, hold: .5, tau: .8 }), 1, .95], [taiko(.8, 46, 6), 1, .95]), 3));
def('ten_seconds', 'ui', -20, 64, () => sting(mix(...[0, .5, 1, 1.5].flatMap(t => [[...tick(.55, 2900), t], [...tick(.38, 2200), t + .25], [taiko(.42, 54, 7), 1, t]]), [brass([38, 39], 2.1, { open: 900, shut: 200, att: 1.3, rel: .3, hold: .3, tau: 1 }), .5]), 2.5));
def('mvp', 'ui', -18.5, 64, () => sting(mix([taiko(1, 60, 8), 1], [...oud(62, .5), 0], [...oud(66, .5), .15], [...oud(69, .55), .3], [...oud(74, .7), .45], [brass([38, 50, 57, 62, 66], 2.4, { open: 3000, rel: .8, hold: .6, tau: .8 }), .9, .45], [taiko(1, 60, 9), .9, .45], [bell(note(86), 1.4, .4, 2), .16, .45], [bell(note(93), 1.4, .35, 3), .1, .6]), 3.2));
def('match_win', 'ui', -17.5, 64, () => sting(mix([taiko(1, 58, 10), 1], [brass([34, 46, 53, 58, 62], 1.6, { open: 2400, rel: .35, hold: .5, tau: .6 }), .85], [taiko(.8, 58, 11), 1, .75], [brass([36, 48, 55, 60, 64], 1.6, { open: 2700, rel: .35, hold: .5, tau: .6 }), .85, .75], [taiko(.6, 62, 12), 1, 1.2], [taiko(.8, 62, 13), 1, 1.35], [taiko(1.1, 56, 14), 1, 1.5],
  [brass([26, 38, 50, 57, 62, 66, 69], 4, { open: 3400, rel: 1.3, hold: 1.4, tau: 1.6 }), 1.15, 1.5], ...[74, 78, 81, 86, 90].map((n, i) => [bell(note(n), 1.6, .4, i), .15, 1.5 + i * .11]), [...oud(74, .4), 1.5], [...oud(81, .35), 1.95]), 5.6));
def('match_loss', 'ui', -19, 64, () => sting(mix([taiko(.9, 50, 15), 1], [brass([31, 43, 50, 55, 58], 1.8, { open: 1500, rel: .45, hold: .6, tau: .7 }), .85], [brass([33, 45, 52, 57, 61], 1.8, { open: 1400, rel: .45, hold: .6, tau: .7 }), .85, 1], [taiko(.7, 48, 16), 1, 1], [brass([26, 38, 45, 50, 53], 3.6, { open: 1100, rel: 1.3, hold: 1.1, tau: 1.3 }), 1.1, 2], [taiko(1, 44, 17), 1, 2], [...oud(62, .35), 2.4], [...oud(58, .35), 2.9], [...oud(57, .4), 3.4]), 5.4));

// Adds layers onto a ring of `s` seconds: whatever runs past the end continues at the start, so the loop has no seam at all.
function ring(s, ...layers) { const n = sec(s), y = new Float32Array(n); for (const [x, g = 1, at = 0] of layers) { const o = sec(at); for (let i = 0; i < x.length; i++) y[(o + i) % n] += x[i] * g; } return y; }
def('menu_music', 'bed', -23.5, 64, () => {
  const beat = .75, bar = 4 * beat, LEN = 16 * bar, at = (b, q = 0) => (b * 4 + q) * beat;
  const P = { drone: [], pads: [], melody: [], drums: [], clock: [], bass: [], swell: [] };
  const drone = seamless(eq(mix([saw(note(38), LEN + 4, { det: [-5, 0, 6], phase: 21 }), .5], [saw(note(45), LEN + 4, { det: [-4, 4], phase: 22 }), .22], [tone(LEN + 4, note(26)), .5]), ['lp', 420, .6]), LEN, 3, 0).data;
  P.drone.push([env(sweep(drone, 'lp', t => 190 + 130 * (1 - Math.cos(TAU * t / 24)), .8), t => .8 + .2 * Math.cos(TAU * t / 12)), .5]);
  // pads, two bars each: open fifths on D, leaning on E flat, B flat and A
  [[50, 57, 64], [50, 57, 62], [51, 58, 62], [50, 57, 62], [46, 53, 62], [43, 50, 58], [51, 55, 62], [45, 52, 61]].forEach((c, i) => c.forEach((n, k) =>
    P.pads.push([adsr(eq(saw(note(n), 2 * bar + 4, { det: [-11, -3, 5, 12], phase: 30 + i * 5 + k }), ['lp', 950 - 120 * k, .6], ['hp', 120]), 2.2, 2 * bar - 2.2, 1.1), .1, at(i * 2)])));
  const dry = P.melody;                                              // the plucked melody: few notes, long silences
  [[0, 0, 62, .8], [0, 2.5, 63, .5], [0, 3, 62, .6], [1, 1.5, 57, .5], [2, 0, 66, .6], [2, .5, 67, .5], [2, 1, 66, .5], [2, 2, 63, .7], [3, 0, 62, .6], [4, 2, 58, .6], [4, 2.5, 60, .5], [4, 3, 62, .7], [5, 1, 63, .5], [6, 0, 62, .6], [6, 3, 57, .5], [7, 2, 50, .7],
    [8, 0, 74, .5], [8, 1.5, 75, .4], [8, 2, 74, .45], [9, 0, 69, .6], [9, 2.5, 70, .4], [9, 3, 69, .5], [10, 0, 67, .6], [10, 1, 66, .5], [10, 2, 63, .7], [11, 1, 62, .6], [12, 0, 62, .7], [12, .75, 63, .5], [12, 1.5, 66, .6], [12, 2.25, 67, .5], [12, 3, 69, .6], [13, 2, 70, .6], [14, 0, 69, .6], [14, 1, 66, .5], [14, 2, 63, .6], [15, 0, 61, .6], [15, 2, 57, .6]]
    .forEach(([b, q, n, v], i) => { const o = oud(n, v * .5, i); dry.push([o[0], o[1], at(b, q)]); for (let e = 1; e < 4; e++) dry.push([eq(o[0], ['lp', 2600 / e]), o[1] * .36 ** e, at(b, q) + e * beat * .75]); });
  for (const [b, q, v] of [[0, 0, 1], [1, 3.5, .5], [2, 0, .8], [3, 3, .45], [3, 3.5, .6], [4, 0, 1], [5, 3.5, .5], [6, 0, .8], [7, 2, .5], [7, 3, .6], [7, 3.5, .75],
    [8, 0, 1.1], [8, 2.5, .5], [9, 0, .7], [9, 3.5, .55], [10, 0, 1], [10, 2.5, .5], [11, 0, .7], [11, 3, .5], [11, 3.5, .6], [12, 0, 1.1], [12, 2.5, .55], [13, 0, .8], [13, 3.5, .6], [14, 0, 1], [14, 2.5, .55], [15, 0, .8], [15, 2, .6], [15, 2.5, .5], [15, 3, .7], [15, 3.5, .8]]) P.drums.push([taiko(v, 55, b + q * 4), .55, at(b, q)]);
  for (let b = 4; b < 16; b++) for (let q = 0; q < 4; q += .5) P.clock.push([...tick((q % 1 ? .05 : .085) * (b < 8 ? .7 : 1), q % 1 ? 3700 : 2900), at(b, q)]);
  for (let b = 8; b < 16; b++) for (let q = 0; q < 4; q += .5) P.bass.push([env(eq(saw(note([38, 38, 38, 38, 34, 31, 39, 33][b - 8]), .36, { det: [0, 7], phase: 60 + b }), ['lp', 260, .9]), t => Math.min(1, t / .006) * Math.exp(-t / .11)), q % 2 ? .2 : .28, at(b, q)]);
  for (const b of [7, 15]) P.swell.push([env(sweep(noise(bar, 70 + b), 'bp', t => 500 + 2600 * (t / bar) ** 2, .8), t => .16 * (t / bar) ** 2.6), 1, at(b)]);
  const LEVEL = { drone: -33, pads: -33, melody: -26, drums: -26, clock: -45, bass: -34, swell: -43 }, M = {};
  for (const [k, l] of Object.entries(P)) { const x = ring(LEN, ...l); M[k] = gain(x, db(LEVEL[k]) / rms(x)); }
  const wet = ring(LEN, [space(eq(mix([M.melody, 1], [M.pads, .7], [M.drums, .25]), ['hp', 180]), { time: 2.8, tone: 2800, low: 200, pre: .03, build: .05, seed: 951 }), 1]);
  const all = mix(...Object.values(M), [wet, .5]);
  return compress(tilt(eq(norm(all), ['hp', 34], ['peak', 320, .8, -2]), .5, .035), { th: -10, ratio: 1.8, att: .01, rel: .2 });
}, { ring: true, flat: true });
// A light desert wind between houses, a hum of the far city, a few birds somewhere.
def('ambience', 'bed', -37, 48, () => {
  const len = 22, x = 3, s = len + x + .1, slow = (t, a, b, c) => .5 + .22 * Math.sin(TAU * t / a + 1) + .17 * Math.sin(TAU * t / b + 2.2) + .11 * Math.sin(TAU * t / c);
  const wind = env(sweep(pink(s, 960), 'bp', t => 260 + 420 * slow(t, 11, 6.3, 3.1), .9), t => .35 + .9 * slow(t, 9.2, 5.1, 2.3) ** 2), air = env(eq(pink(s, 961), ['hp', 1400], ['lp', 6000, .5]), t => .1 + .22 * slow(t, 9.2, 5.1, 2.3) ** 2), hum = eq(pink(s, 962), ['lp', 170, .6], ['lp', 260], ['hp', 45]);
  const B = 'isaiah/birds-isaiah658_0.ogg', far = (a, b, v, at) => { const w = eq(ev(B, a, b, { th: -30, pre: .01 }), ['hp', 1500], ['lp', 5200, .5]); return [mix([w, .5], [space(w, { time: 1.3, tone: 3600, low: 700, pre: .05, build: .06, seed: 970 }), .9]), v, at]; };
  return mix([wind, 1.15], [air, 1], [hum, .8], far(5.06, 5.48, .13, 2.4), far(11.45, 12.35, .1, 6.1), far(16.27, 17.32, .12, 10.2), far(1.46, 1.9, .09, 13.9), far(9.89, 10.27, .12, 16.2), far(24.79, 25.27, .085, 19.6));
}, { loop: [22, 3], flat: true });
// ===================================================================== pack
const run = (cmd, args, input) => new Promise((res, rej) => { const p = execFile(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 28 }, (e, out, err) => e ? rej(new Error(String(err).slice(0, 500))) : res(out)); if (input) { p.stdin.on('error', () => {}); p.stdin.end(input); } });
const encode = (x, kbps) => run('ffmpeg', ['-v', 'error', '-f', 'wav', '-i', '-', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', `${kbps}k`, '-vbr', 'on', '-compression_level', '10', '-application', 'audio', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'ogg', '-'], wav(x));
// Brings a sound to its category loudness; the limiter only touches what would stick out above -0.4 dBFS.
function master(x, loud) {
  let y = gain(x, db(loud - loudness(x)));
  for (let i = 0; i < 9 && peak(y) > .87; i++) { y = limit(y, .87); const miss = loud - loudness(y); if (miss < .15) break; y = gain(y, db(Math.min(2, miss * 1.4))); }
  return limit(y, .87);
}
async function main() {
  const a = process.argv.slice(2), opt = {}; for (let i = 0; i < a.length; i++) { const k = a[i].replace(/^--/, ''); opt[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true; }
  if (!opt.src) throw new Error('usage: node tools/bake-audio.mjs --src <source packs> [--only a,b] [--wav <folder>] [--dry]');
  setSource(opt.src);
  const only = opt.only ? String(opt.only).split(',') : null, list = [], t0 = Date.now();
  for (const [name, d] of Object.entries(S)) {
    if (only && !only.some(o => name.startsWith(o))) continue;
    let v; try { v = d.make(); } catch (e) { throw new Error(`${name}: ${e.stack}`); }
    const takes = Array.isArray(v) ? v : [v];
    takes.forEach((x, i) => {
      let e = { id: takes.length > 1 ? `${name}_${i + 1}` : name, d };
      if (d.ring) { const g = sec(.06), lead = sec(.45), n = x.length, z = new Float32Array(n + 2 * g); for (let j = 0; j < z.length; j++) z[j] = x[(j - g - lead + 2 * n) % n]; x = z; e.loop = [g, g + n]; }
      if (d.loop) { const s = seamless(x, d.loop[0], d.loop[1]); e.loop = [s.start, s.end]; x = s.data; }
      e.x = d.flat ? gain(x, db(d.loud - toDb(rms(x)))) : master(x, d.loud); if (d.flat) e.x = limit(e.x, .9);
      if (!e.x.every(Number.isFinite)) throw new Error(e.id + ' contains NaN');
      list.push(e);
    });
  }
  if (opt.wav) { fs.mkdirSync(opt.wav, { recursive: true }); for (const e of list) fs.writeFileSync(path.join(opt.wav, e.id + '.wav'), wav(e.x)); }
  for (let i = 0; i < list.length; i += 10) await Promise.all(list.slice(i, i + 10).map(async e => { e.ogg = await encode(e.x, e.d.kbps); }));
  const sounds = {}, chunks = []; let at = 0;
  for (const e of list) { const q = [at, e.ogg.length, e.x.length, e.d.kind, +db(loudness(e.x)).toFixed(4)]; if (e.loop || e.d.far) q.push(...(e.loop || [null, null])); if (e.d.far) q.push(e.d.far); sounds[e.id] = q; chunks.push(e.ogg); at += e.ogg.length; }
  console.log(`${list.length} sounds, ${(at / 1024).toFixed(0)} KB, ${(list.reduce((s, e) => s + e.x.length, 0) / SR).toFixed(0)} s of audio, baked in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const groups = {}; for (const e of list) { const k = e.d.kind; groups[k] = (groups[k] || 0) + e.ogg.length; } console.log(Object.entries(groups).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}`).join('  '));
  if (opt.dry || only) return;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'bank.bin'), Buffer.concat(chunks));
  fs.writeFileSync(path.join(OUT, 'bank.json'), `{"version":1,"rate":${SR},"fields":"offset, bytes, samples, kind, loudness, loop start, loop end, distant layer","sounds":{\n${Object.entries(sounds).map(([k, v]) => `"${k}":${JSON.stringify(v)}`).join(',\n')}\n}}\n`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });

