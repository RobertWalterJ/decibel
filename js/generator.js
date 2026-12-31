// Sound output: the noise and tone audio graph, noise buffers, limiter, play and stop.
import { $, AD_NOTCH, FIXCAP, FMAX, FMIN, GMAX, NBOOST, clamp, load, save } from './util.js';
import { hintsSync, syncStatus } from './shell.js';
import { drawGen, kickGen, syncDisplay, syncLayers } from './make.js';
import { ad, adActive, adCtl, adStop } from './adaptive.js';
import { msSilence, msSync, slSchedule } from './timer.js';

export const WAVES = ['sine', 'square', 'triangle', 'sawtooth'];
export const COLORS = ['white', 'pink', 'brown'];

let nid = 1;
export const mkLayer = o => {
  o = o || {};
  const lv = Number(o.level), fr = Number(o.freq);
  return { id: nid++, wave: WAVES.includes(o.wave) ? o.wave : 'sine', freq: clamp(Number.isFinite(fr) && o.freq != null ? fr : 440, FMIN, FMAX), level: o.level != null && Number.isFinite(lv) ? clamp(lv, 0, 100) : 50, mute: !!o.mute };
};
// Noise is a blend of white, pink and brown (0 to 100 each) plus a shape: Low and High tone in dB, Width and Swell 0 to 100.
// A save with only a colour becomes a pure blend of that colour. The noise level is not saved: Volume is the control, and it is saved.
const mixOf = o => {
  const m = { white: 0, pink: 0, brown: 0 }, src = o && o.mix && typeof o.mix === 'object' ? o.mix : null;
  if (src) COLORS.forEach(c => { const v = Number(src[c]); m[c] = Number.isFinite(v) ? Math.round(clamp(v, 0, 100)) : 0; });
  if (!COLORS.some(c => m[c] > 0)) m[o && COLORS.includes(o.color) ? o.color : 'pink'] = 100;
  return m;
};
export const domColour = m => COLORS.reduce((b, c) => m[c] > m[b] ? c : b, 'white');
export const mkNoise = o => {
  o = o || {}; const num = (v, a, b, d) => v !== null && v !== undefined && Number.isFinite(+v) ? clamp(Math.round(+v), a, b) : d, mix = mixOf(o);
  return { on: !!o.on, color: domColour(mix), level: 100, mix, low: num(o.low, -12, 12, 0), high: num(o.high, -12, 12, 0), width: num(o.width, 0, 100, 100), swell: num(o.swell, 0, 100, 0) };
};
export const pureColour = () => { const on = COLORS.filter(c => G.noise.mix[c] > 0); return on.length === 1 ? on[0] : null; };
export const noiseName = () => { const p = pureColour(); return p ? p + ' noise' : 'blended noise'; };
// Saved shape: { layers: [...], noise, vol, mode }. Old saves have no mode: Noise if only the noise was sounding, else Tone.
export const slotsFrom = arr => { const s = Array(GMAX).fill(null); arr.slice(0, GMAX).forEach((o, i) => { s[i] = o && typeof o === 'object' ? mkLayer(o) : null; }); return s; };
const savedGen = load('gen', null);
export const G = {
  slots: savedGen && Array.isArray(savedGen.layers) ? slotsFrom(savedGen.layers) : slotsFrom([{ freq: 440 }]),
  noise: mkNoise(savedGen && savedGen.noise),
  vol: savedGen && Number.isFinite(savedGen.vol) ? clamp(Math.round(savedGen.vol), 0, 100) : 30, // the saved volume, 30% the first time
  mode: 'tone'
};
G.mode = savedGen && (savedGen.mode === 'noise' || savedGen.mode === 'tone') ? savedGen.mode : (G.noise.on && !G.slots.some(l => l && !l.mute) ? 'noise' : 'tone');
G.noise.on = G.mode === 'noise';
if (!G.slots.some(Boolean)) G.slots[0] = mkLayer({ freq: 440 });
export const tones = () => G.slots.filter(Boolean);
const plainOf = ({ wave, freq, level, mute }) => ({ wave, freq, level, mute });
export const plainLayers = () => tones().map(plainOf);
export const saveGenNow = () => save('gen', { layers: G.slots.map(l => l ? plainOf(l) : null), noise: { on: G.noise.on, color: G.noise.color, mix: G.noise.mix, low: G.noise.low, high: G.noise.high, width: G.noise.width, swell: G.noise.swell }, vol: G.vol, mode: G.mode });
let saveT = 0;
export const saveGen = () => { clearTimeout(saveT); saveT = setTimeout(saveGenNow, 250); };

// ---- audio engine ----
export let A = null, playing = false, seq = 0, suspendT = 0, nvoice = null;
export const voices = new Map();
const ampTone = L => L.mute || adActive() || G.mode !== 'tone' ? 0 : L.level / 100 * 0.5; // adaptive and Noise are noise only
export const volGain = () => G.vol / 100;
export const ampNoise = () => adCtl() ? 1 : Math.min(G.noise.level / 100, ad.phase === 'fixed' ? FIXCAP / Math.max(volGain(), 0.05) : 1);
export let refTone = null; // the tuner's reference tone, played through this same output path
export const setRefTone = v => { refTone = v; };
export const cancelSuspend = () => clearTimeout(suspendT);
export const suspendAfter = (fn, ms) => { clearTimeout(suspendT); suspendT = setTimeout(fn, ms); };
export const idleMaster = () => refTone ? volGain() : 0;

// Soft limiter: linear up to 0.6, then saturating toward 0.85. The ceiling leaves room for the 2x oversampling to ring without reaching full scale, so loud noise never hard clips. Input is pre-scaled by 0.25 so sums up to 4 stay smooth.
export function limiterCurve() {
  const n = 4097, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = 4 * (i / (n - 1) * 2 - 1), a = Math.abs(x), y = a <= 0.6 ? a : 0.6 + 0.25 * Math.tanh((a - 0.6) / 0.25); c[i] = x < 0 ? -y : y; }
  return c;
}
export function ensureAudio() {
  if (A) return A;
  const AC = window.AudioContext || window.webkitAudioContext;
  let c; // 'playback' asks for bigger output buffers, so the noise does not stutter while the microphone and analysers are busy
  try { c = new AC({ latencyHint: 'playback' }); } catch { c = new AC(); }
  A = buildGraph(c, c.destination); applyNoise(A, true);
  return A;
}
// The whole output graph. Noise: three colour voices -> width -> low and high tone -> swell -> level -> (notches or straight) -> adaptive gain -> boost.
export function buildGraph(c, dest) {
  const mix = c.createGain();
  const nGain = c.createGain(); nGain.gain.value = ampNoise();
  const adg = c.createGain(), dry = c.createGain(), wet = c.createGain(), boost = c.createGain(), nn = makeNotches(c); wet.gain.value = 0; boost.gain.value = NBOOST;
  nGain.connect(dry); dry.connect(adg); nGain.connect(nn.in); nn.out.connect(wet); wet.connect(adg); adg.connect(boost); boost.connect(mix);
  const bw = {}, inp = c.createGain(); inp.channelCount = 2; inp.channelCountMode = 'explicit';
  COLORS.forEach(col => { const g = c.createGain(); g.gain.value = 0; g.connect(inp); bw[col] = g; });
  const split = c.createChannelSplitter(2), merge = c.createChannelMerger(2), wg = {};
  inp.connect(split);
  [['ll', 0, 0], ['lr', 0, 1], ['rr', 1, 1], ['rl', 1, 0]].forEach(([k, from, to]) => { const g = c.createGain(); split.connect(g, from); g.connect(merge, 0, to); wg[k] = g; });
  const lo = c.createBiquadFilter(), hi = c.createBiquadFilter(), sw = c.createGain();
  lo.type = 'lowshelf'; lo.frequency.value = 200; hi.type = 'highshelf'; hi.frequency.value = 4000;
  merge.connect(lo); lo.connect(hi); hi.connect(sw); sw.connect(nGain);
  const lfo = [[1 / 9, 0.65], [1 / 6.3, 0.35]].map(([f]) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f; g.gain.value = 0; o.connect(g); g.connect(sw.gain); o.start(); return { o, g }; });
  const master = c.createGain(); master.gain.value = 0;
  const pre = c.createGain(); pre.gain.value = 0.25;
  const shaper = c.createWaveShaper(); shaper.curve = limiterCurve(); shaper.oversample = G.mode === 'noise' ? 'none' : '2x'; // noise has no need of oversampling, and without it the limiter output can never pass 0.85
  const an = c.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0.6; an.minDecibels = -100; an.maxDecibels = -10;
  mix.connect(master); master.connect(pre); pre.connect(shaper); shaper.connect(dest); shaper.connect(an);
  return { ctx: c, mix, nGain, adg, dry, wet, boost, master, an, bw, wg, lo, hi, sw, lfo, shaper, tbuf: new Float32Array(an.fftSize), fbuf: new Uint8Array(an.frequencyBinCount) };
}
export function makeNotches(c) { // two cascaded notches at each frequency: deep and narrow, so the hole is easy to read and hard to hear
  const inp = c.createGain(); let node = inp;
  AD_NOTCH.forEach(f => { for (let j = 0; j < 2; j++) { const b = c.createBiquadFilter(); b.type = 'notch'; b.frequency.value = f; b.Q.value = 5; node.connect(b); node = b; } });
  return { in: inp, out: node };
}
function glideOn(c, p, v, tc) {
  const t = c.currentTime; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.setTargetAtTime(v, t, tc || 0.015);
}
export const glide = (p, v, tc) => glideOn(A.ctx, p, v, tc);
// Blend weights, scaled by the root sum of squares so the loudness stays about constant. A pure colour is the same loudness at any fader position.
function blendGains(m) { const s = Math.sqrt(COLORS.reduce((t, c) => t + Math.pow(m[c] / 100, 2), 0)); return COLORS.map(c => s > 0 ? m[c] / 100 / s : 0); }
// Push the blend and shape to the graph. Every change glides, so nothing clicks. The swell rests while adaptive is on, so it cannot confuse the room estimate.
export function applyNoise(O, instant) {
  O = O || A; if (!O) return;
  const n = G.noise, gs = blendGains(n.mix), set = (p, v, tc) => { if (instant) p.value = v; else glideOn(O.ctx, p, v, tc || 0.06); };
  COLORS.forEach((c, i) => set(O.bw[c].gain, gs[i]));
  set(O.lo.gain, n.low); set(O.hi.gain, n.high);
  const th = (1 - n.width / 100) * Math.PI / 4, p = Math.cos(th), q = Math.sin(th); // 0 = mono (both ears get the same mix), 100 = left and right fully independent
  set(O.wg.ll.gain, p); set(O.wg.rr.gain, p); set(O.wg.lr.gain, q); set(O.wg.rl.gain, q);
  const D = adActive() ? 0 : n.swell / 100 * 8, lo = Math.pow(10, -D / 20), mid = (1 + lo) / 2, amp = (1 - lo) / 2; // up to 8 dB deep, never silent
  set(O.sw.gain, mid, 0.4); set(O.lfo[0].g.gain, amp * 0.65, 0.4); set(O.lfo[1].g.gain, amp * 0.35, 0.4);
}
export function rampMaster(target) {
  const t = A.ctx.currentTime, p = A.master.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(target, t + 0.03);
}
// Noise buffers: about 10 s of stereo per colour, left and right independent, with a crossfaded seam so the loop is seamless.
// Built without an audio context, so they can be made ahead of time. Each is made once and cached.
export const NOISE_SR = 48000, NOISE_SEC = 10;
function noiseChannel(color, N, F, W) {
  const raw = new Float32Array(N + F + W); let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = Math.random() * 2 - 1;
    if (color === 'pink') { // Paul Kellet filter
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
      raw[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
    } else if (color === 'brown') { // integrated white with leak
      last = (last + 0.02 * w) / 1.02; raw[i] = last * 3.5;
    } else raw[i] = w;
  }
  const out = new Float32Array(N); // skip the first W samples, where the filters are still settling
  for (let i = 0; i < N; i++) out[i] = raw[W + i];
  for (let i = 0; i < F; i++) { const k = i / F; out[i] = raw[W + i] * Math.sqrt(k) + raw[W + N + i] * Math.sqrt(1 - k); } // equal power: the two ends are unrelated noise
  return out;
}
export const noiseBufs = {};
export function noiseBuffer(color) {
  if (noiseBufs[color]) return noiseBufs[color];
  const sr = NOISE_SR, N = sr * NOISE_SEC, ch = [noiseChannel(color, N, 4096, 8192), noiseChannel(color, N, 4096, 8192)];
  let s = 0, pk = 0; for (const d of ch) for (let i = 0; i < N; i++) { s += d[i] * d[i]; const a = Math.abs(d[i]); if (a > pk) pk = a; }
  let gain = 0.2 / Math.sqrt(s / (2 * N)); if (pk * gain > 0.98) gain = 0.98 / pk;
  ch.forEach(d => { for (let i = 0; i < N; i++) d[i] *= gain; });
  let buf; try { buf = new AudioBuffer({ numberOfChannels: 2, length: N, sampleRate: sr }); } catch { buf = new OfflineAudioContext(2, 1, sr).createBuffer(2, N, sr); }
  buf.copyToChannel(ch[0], 0); buf.copyToChannel(ch[1], 1);
  return (noiseBufs[color] = buf);
}
export function warmNoise() { // make each colour while the page is idle, the saved blend first, so nothing is made at the moment Play is pressed
  const order = COLORS.slice().sort((x, y) => G.noise.mix[y] - G.noise.mix[x]); let i = 0;
  const later = f => { if (window.requestIdleCallback) requestIdleCallback(f, { timeout: 3000 }); else setTimeout(f, 400); };
  const step = () => { if (i < order.length) { try { noiseBuffer(order[i++]); } catch {} later(step); } };
  later(step);
}
export function spawnTone(L) {
  const c = A.ctx, t = c.currentTime;
  const osc = c.createOscillator(); osc.type = L.wave; osc.frequency.value = L.freq;
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(ampTone(L), t + 0.03);
  osc.connect(g); g.connect(A.mix); osc.start(t);
  voices.set(L.id, { osc, g });
}
// One looping source per colour that is in the blend, each into its own gain. Sources start at a random point in the loop.
function addNoiseVoice(v, col) {
  const c = A.ctx, t = c.currentTime, buf = noiseBuffer(col);
  const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
  const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.03);
  src.connect(g); g.connect(A.bw[col]); src.start(t, Math.random() * buf.duration);
  v.src[col] = src; v.g[col] = g;
}
function spawnNoise() { const v = { src: {}, g: {} }; COLORS.forEach(col => { if (G.noise.mix[col] > 0) addNoiseVoice(v, col); }); return v; }
export function ensureNoiseVoices() { if (playing && A && nvoice) COLORS.forEach(col => { if (G.noise.mix[col] > 0 && !nvoice.src[col]) addNoiseVoice(nvoice, col); }); }
function retireNoise(v) {
  const t = A.ctx.currentTime;
  COLORS.forEach(col => { const src = v.src[col], g = v.g[col]; if (!src) return; const p = g.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(0, t + 0.03);
    src.stop(t + 0.06); src.onended = () => { try { src.disconnect(); g.disconnect(); } catch {} }; });
}
export function retire(v) {
  const t = A.ctx.currentTime, p = v.g.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(0, t + 0.03);
  v.osc.stop(t + 0.06); v.osc.onended = () => { try { v.osc.disconnect(); v.g.disconnect(); } catch {} };
}
const PLAY_G = 'M3 2l11 6-11 6z', STOP_G = 'M3 3h10v10H3z';
export function syncPlayKey() { $('gplayl').textContent = playing ? 'Stop' : 'Play'; $('gplayg').setAttribute('d', playing ? STOP_G : PLAY_G); $('gplay').setAttribute('aria-pressed', String(playing)); $('gplay').setAttribute('aria-label', playing ? 'Stop the sound' : 'Play the sound'); syncLayers(); syncStatus(); hintsSync(); }
export async function play() {
  const mine = ++seq, a = ensureAudio(); clearTimeout(suspendT);
  playing = true; syncPlayKey(); syncDisplay(); kickGen();
  try { await a.ctx.resume(); } catch {}
  if (mine !== seq || !playing) return;
  tones().forEach(L => { if (!voices.has(L.id)) spawnTone(L); });
  if (G.noise.on && !nvoice) nvoice = spawnNoise();
  rampMaster(volGain()); slSchedule(); msSync(); msSilence(true);
}
export function stopAll() {
  seq++; playing = false; syncPlayKey(); syncDisplay();
  if (adActive()) adStop(); msSync(); msSilence(false);
  if (!A) return;
  rampMaster(idleMaster());
  voices.forEach(retire); voices.clear();
  if (nvoice) { retireNoise(nvoice); nvoice = null; }
  clearTimeout(suspendT);
  suspendT = setTimeout(() => { if (!playing && !refTone && A) A.ctx.suspend().catch(() => {}); drawGen(); }, 150);
}

export function applyTone(L, what) {
  if (!playing) return; const v = voices.get(L.id); if (!v) return;
  if (what === 'freq') glide(v.osc.frequency, L.freq, 0.02);
  else if (what === 'level') glide(v.g.gain, ampTone(L));
  else if (what === 'wave') { // dip the gain around the type change so it does not click
    glide(v.g.gain, 0, 0.004);
    setTimeout(() => { if (voices.get(L.id) === v) { v.osc.type = L.wave; glide(v.g.gain, ampTone(L)); } }, 25);
  }
}
export function respawnNoise() {
  if (!playing || !A) return;
  if (nvoice) { retireNoise(nvoice); nvoice = null; }
  if (G.noise.on) nvoice = spawnNoise();
}

export function initGenerator() {
  window.addEventListener('pagehide', saveGenNow);
}
