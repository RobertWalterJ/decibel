// Echo test: estimates a room's reverberation time (RT60) from one clap.
import { $, T, cl, fitCanvas, pctl, toast } from './util.js';
import { CAPTURE_WORKLET } from './mic.js';
import { tab } from './shell.js';
import { ctx, src } from './meter.js';

// ---- room: echo test (RT60 from a clap) ----
function biquadBP(x, sr, fc, Q) {
  const w0 = 2 * Math.PI * fc / sr, al = Math.sin(w0) / (2 * Q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0, y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
// Octave-band RT60: Schroeder backward integration, T20 (-5 to -25 dB) when the decay is clean, T10 (-5 to -15 dB) otherwise.
function rtBand(x, sr, fc) {
  const y = biquadBP(biquadBP(x, sr, fc, Math.SQRT2), sr, fc, Math.SQRT2), n = y.length, e = new Float64Array(n);
  for (let i = 0; i < n; i++) e[i] = y[i] * y[i];
  const cs = new Float64Array(n + 1); for (let i = 0; i < n; i++) cs[i + 1] = cs[i] + e[i];
  const ma = (i, len) => { const a = Math.max(0, i - (len >> 1)), b = Math.min(n, a + len); return (cs[b] - cs[a]) / (b - a); };
  const w5 = Math.max(1, Math.round(0.005 * sr)), w20 = Math.round(0.02 * sr);
  let p = 0, pe = -1; for (let i = 0; i < n; i += w5 >> 1 || 1) { const v = ma(i, w5); if (v > pe) { pe = v; p = i; } }
  const m = n - p; if (m < sr * 0.3) return { fail: 'short' };
  const e2 = e.subarray(p), tail0 = Math.floor(m * 0.85); let fl = 0; for (let i = tail0; i < m; i++) fl += e2[i]; fl = Math.max(fl / (m - tail0), 1e-30);
  const dr = 10 * Math.log10(pe / fl);
  let tr = m; for (let i = w20; i < m; i += 8) { const a = Math.max(0, i - (w20 >> 1)), b = Math.min(m, a + w20); if ((cs[p + b] - cs[p + a]) / (b - a) < 2 * fl) { tr = i; break; } }
  if (tr < sr * 0.05) tr = Math.min(m, Math.round(sr * 0.05));
  const sch = new Float64Array(tr); let acc = 0; for (let i = tr - 1; i >= 0; i--) { acc += e2[i]; sch[i] = acc; }
  const db = new Float64Array(tr); for (let i = 0; i < tr; i++) db[i] = 10 * Math.log10(sch[i] / sch[0] + 1e-30);
  const cross = lv => { for (let i = 0; i < tr; i++) if (db[i] <= lv) return i; return -1; };
  const fit = (i0, i1) => { let sx = 0, sy = 0, sxx = 0, sxy = 0, k = 0; for (let i = i0; i <= i1; i++) { const t = i / sr; sx += t; sy += db[i]; sxx += t * t; sxy += t * db[i]; k++; } const sl = (k * sxy - sx * sy) / (k * sxx - sx * sx); return { sl, ic: (sy - sl * sx) / k }; };
  const i5 = cross(-5), i15 = cross(-15), i25 = cross(-25);
  let method = null, i1 = -1;
  if (dr >= 35 && i25 > i5 + 4) { method = 'T20'; i1 = i25; } else if (dr >= 20 && i15 > i5 + 4) { method = 'T10'; i1 = i15; }
  const step = Math.max(1, Math.floor(tr / 240)), cv = []; for (let i = 0; i < tr; i += step) cv.push([i / sr, db[i]]);
  if (!method || i5 < 0) return { fail: dr < 20 ? 'quiet' : 'curve', dr, curve: cv };
  const f = fit(i5, i1);
  return { rt: -60 / f.sl, method, dr, curve: cv, fit: { sl: f.sl, ic: f.ic, t0: i5 / sr } };
}
export function analyzeRT60(x, sr) {
  const bands = { 500: rtBand(x, sr, 500), 1000: rtBand(x, sr, 1000) }, ok = [bands[500], bands[1000]].filter(b => b.rt > 0 && b.rt < 20);
  if (!ok.length) return { ok: false, msg: 'Too quiet. Clap louder or move closer to the middle of the room.', bands };
  const rt = ok.reduce((a, b) => a + b.rt, 0) / ok.length;
  return { ok: true, rt, estimate: ok.some(b => b.method === 'T10'), bands, ref: bands[1000].rt > 0 ? bands[1000] : bands[500] };
}
const rtWords = r => r < 0.3 ? 'Very dry, like a car or a heavily treated studio' : r < 0.5 ? 'Dry, like a furnished living room or office' : r < 0.8 ? 'Balanced, like a classroom or meeting room' : r < 1.5 ? 'Live, like a large hall or bare room' : r < 2.5 ? 'Very live, like a gym or church' : 'Cavernous, like a cathedral or parking garage';
export const E = { state: 'idle', node: null, mute: null, loaded: null, bg: [], prev: null, cap: [], got: 0, timer: 0, res: null };
export function echoUI() {
  const st = { idle: 'Ready', armed: 'Waiting', capturing: 'Measuring', done: 'Done' }[E.state];
  $('echo-st').textContent = st;
  $('echobtn').textContent = E.state === 'armed' || E.state === 'capturing' ? 'Cancel the echo test' : 'Test this room’s echo';
  $('echo-out').hidden = E.state === 'idle' && !E.res && !E.msg;
  $('echobtn').classList.toggle('armed', E.state === 'armed' || E.state === 'capturing');
  const r = E.res;
  if (E.state === 'armed') { $('rtv').textContent = '--'; $('rtd').textContent = 'Clap once, sharply.'; $('rtb').textContent = ''; }
  else if (E.state === 'capturing') { $('rtd').textContent = 'Listening to the decay. Stay quiet.'; }
  else if (E.state === 'done' && r) {
    if (!r.ok) { $('rtv').textContent = '--'; $('rtd').textContent = r.msg; $('rtb').textContent = ''; }
    else {
      $('rtv').textContent = r.rt.toFixed(2) + ' s'; $('rtd').textContent = rtWords(r.rt) + (r.estimate ? ' (rough estimate from a short decay)' : '');
      const t = k => r.bands[k].rt > 0 ? r.bands[k].rt.toFixed(2) + ' s' : 'No reading';
      $('rtb').textContent = '500 Hz ' + t(500) + '  ·  1 kHz ' + t(1000);
    }
  } else if (E.state === 'idle') { if (!r || E.msg) { $('rtd').textContent = E.msg || 'Clap once in the room to measure the echo.'; } }
  drawEcho();
}
export function drawEcho() {
  if (tab !== 'meter' || $('echo-out').hidden) return;
  const c = $('echoc'), w = c.parentElement.clientWidth - 24, h = 110; if (w <= 0) return;
  const g = fitCanvas(c, w, h), r = E.res, padL = 28, top = 6, base = h - 16, lo = -50;
  g.font = '400 10px ' + T.mono; g.textBaseline = 'middle'; g.lineWidth = 1;
  const Y = v => top + (base - top) * (0 - cl(v, lo, 0)) / -lo;
  for (const v of [0, -10, -20, -30, -40]) { g.strokeStyle = T.line; g.beginPath(); g.moveTo(padL, Math.round(Y(v)) + .5); g.lineTo(w, Math.round(Y(v)) + .5); g.stroke(); g.fillStyle = T.dim; g.textAlign = 'left'; g.fillText(v, 0, Y(v)); }
  const b = r && r.ok ? r.ref : r && r.bands ? (r.bands[1000].curve ? r.bands[1000] : null) : null;
  if (!b || !b.curve) return;
  const tmax = Math.max(0.5, Math.min(b.curve[b.curve.length - 1][0], r.ok ? r.rt * 1.4 : 2)), X = t => padL + (w - padL) * Math.min(1, t / tmax);
  g.fillStyle = T.dim; g.textAlign = 'right'; g.fillText(tmax.toFixed(1) + ' s', w, h - 5);
  g.strokeStyle = T.ink; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath(); let st = false;
  for (const [t, v] of b.curve) { if (t > tmax || v < lo + 1) break; st ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v)); st = true; } g.stroke();
  if (b.fit) { const f = b.fit, t0 = f.t0, t1 = Math.min(tmax, (lo - f.ic) / f.sl); g.strokeStyle = T.accent; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(X(t0), Y(f.ic + f.sl * t0)); g.lineTo(X(t1), Y(f.ic + f.sl * t1)); g.stroke(); g.setLineDash([]); }
}
export function echoCancel(msg) {
  clearTimeout(E.timer);
  if (E.node) { try { src && src.disconnect(E.node); } catch {} try { E.node.disconnect(); E.mute.disconnect(); E.node.port.onmessage = null; } catch {} E.node = null; E.mute = null; }
  E.bg = []; E.prev = null; E.cap = []; E.got = 0;
  if (E.state === 'armed' || E.state === 'capturing') { E.state = 'idle'; E.msg = msg || ''; echoUI(); }
}
async function echoArm() {
  if (E.state === 'armed' || E.state === 'capturing') { echoCancel('Cancelled.'); return; }
  if (!ctx) { toast('Start listening before the test'); return; }
  try {
    if (E.loaded !== ctx) { await ctx.audioWorklet.addModule(CAPTURE_WORKLET); E.loaded = ctx; }
    E.node = new AudioWorkletNode(ctx, 'dbl-cap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    E.mute = ctx.createGain(); E.mute.gain.value = 0; E.node.connect(E.mute); E.mute.connect(ctx.destination);
    src.connect(E.node);
  } catch (e) { E.node = null; toast('Echo test is not supported here'); return; }
  E.state = 'armed'; E.msg = ''; E.res = null; E.bg = []; E.prev = null; E.cap = []; E.got = 0;
  E.node.port.onmessage = ev => echoChunk(ev.data);
  E.timer = setTimeout(() => echoCancel('No clap heard. Try again.'), 10000);
  echoUI();
}
function echoChunk(x) {
  if (E.state === 'armed') {
    let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const L = 10 * Math.log10(s / x.length + 1e-12), sr = ctx.sampleRate, cap2s = Math.ceil(2 * sr / 1024);
    if (E.bg.length >= Math.ceil(sr / 1024) && L > -60 && L > pctl(E.bg, 0.1) + 25) { E.state = 'capturing'; E.cap = E.prev ? [E.prev, x] : [x]; E.got = 0; echoUI(); return; }
    E.bg.push(L); if (E.bg.length > cap2s) E.bg.shift(); E.prev = x;
  } else if (E.state === 'capturing') {
    E.cap.push(x); E.got += x.length;
    if (E.got >= 2.5 * ctx.sampleRate) {
      const sr = ctx.sampleRate, all = new Float32Array(E.cap.length * 1024); E.cap.forEach((c, i) => all.set(c, i * 1024));
      E.state = 'done'; clearTimeout(E.timer); E.res = analyzeRT60(all, sr); echoCancel(); echoUI();
    }
  }
}

export function initEcho() {
  $('echobtn').onclick = echoArm;
}
