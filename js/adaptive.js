// Adaptive noise: measures the speaker, estimates the room through the microphone and sets the noise level.
import { $, AD_NOTCH, BASE, NBOOST, clamp, fillRange, load, offset, save, setT, toast } from './util.js';
import { bindFader, disarm, seg, twoTap } from './widgets.js';
import { MIC } from './mic.js';
import { listenBusy, listenStart, listenStop, listening, setNight } from './shell.js';
import { aChain } from './meter.js';
import { A, COLORS, G, NOISE_SR, ampNoise, applyNoise, applyTone, buildGraph, glide, makeNotches, noiseBuffer,
  play, playing, respawnNoise, tones, volGain } from './generator.js';
import { changed, makeMode, selectNoise } from './make.js';
import { sl } from './timer.js';

// The generator sets its own level from the microphone on the same phone. Two background estimates are combined, and the lower one wins:
//  (a) energy subtraction: heard power minus the power the speaker is predicted to add (a coupling learned in a 3 s test),
//  (b) notch sensing: three narrow holes are cut in the noise, and the energy the microphone hears inside the holes is background only.
// Adaptive noise settings (saved) and run state (not saved).
const AD_OFF_MAX = 50; // wide, because a quiet room can be far below the level someone plays at
const AD_SETTLE = 8; // seconds of holding the starting level while the room estimate settles
const adLoad = o => {
  o = o && typeof o === 'object' ? o : {}; const n = (v, a, b, d) => v !== null && v !== undefined && Number.isFinite(+v) ? clamp(Math.round(+v), a, b) : d;
  return { mode: o.mode === 'hold' ? 'hold' : 'match', off: n(o.off, 0, AD_OFF_MAX, 10), target: n(o.target, 30, 70, 50), night: o.night === true, ceil: n(o.ceil, 40, 90, 80) };
};
export const ad = Object.assign(adLoad(load('adaptive', null)), {
  phase: 'off', msg: '', note: '', ts: 1, k: 0, lam: 0, rho: 0, sA: null, sB: null, bg: null, Lout: 20, v: 0, tRun: 0, cant: false,
  bgHist: [], hist: [], histT: 0, gh: [], timer: 0, last: 0, cal: null, mic: null, test: null, nightSet: false, busy: false,
  userOff: 10, before: 0, floor: null, // userOff is the saved choice; off may sit higher for one session, to start as loud as before
  gen: 0, ownsMic: false, genP: null, fadeFrom: 0, trace: [], probe: null, probeNext: 0, probes: 0
});
export const adCtl = () => ad.phase === 'cal' || ad.phase === 'run';  // the adaptive gain is in charge of the noise level
export const adActive = () => ad.phase !== 'off';
const AD_RISE = 0.5; // dB per second, the fastest the room estimate may climb while our noise is prominent
export const AD_FLOOR_DB = 22, AD_CAL_GAIN = 0.5 / NBOOST; // the same calibration level as before the boost
const dbOfP = p => 10 * Math.log10(p + 1e-14) + BASE + offset;
const pOfDb = d => Math.pow(10, (d - BASE - offset) / 10);
const adSave = () => save('adaptive', { mode: ad.mode, off: ad.userOff, target: ad.target, night: ad.night, ceil: ad.ceil });
const adCap = () => Math.min(ad.ceil, dbOfP(ad.k * Math.pow(volGain(), 2))); // loudest we may go: the ceiling, or what Volume allows

ad.userOff = ad.off;
// Power gain of the noise as it is playing now, before adaptive takes over: 0 if no noise is sounding. Swell lowers the average.
function heardGain2() {
  if (!playing || !A || G.mode !== 'noise' || !G.noise.on) return 0;
  const lo = Math.pow(10, -G.noise.swell / 100 * 8 / 20), mid = (1 + lo) / 2, amp = (1 - lo) / 2;
  return Math.pow(volGain() * ampNoise(), 2) * (mid * mid + amp * amp * (0.65 * 0.65 + 0.35 * 0.35) / 2);
}
function adOffSync() { $('adoff').value = ad.off; fillRange($('adoff')); }
const adOffFor = room => { ad.off = clamp(Math.round(ad.floor - room), ad.userOff, AD_OFF_MAX); adOffSync(); };

function adMicBuild() {
  const c = MIC.ctx, n = { inp: c.createGain() };
  MIC.src.connect(n.inp);
  n.chain = aChain(c); let node = n.inp; n.chain.forEach(x => { node.connect(x); node = x; });
  n.aA = c.createAnalyser(); n.aA.fftSize = 8192; n.aA.smoothingTimeConstant = 0; node.connect(n.aA);
  n.aF = c.createAnalyser(); n.aF.fftSize = 8192; n.aF.smoothingTimeConstant = 0; n.inp.connect(n.aF);
  n.tb = new Float32Array(8192); n.fb = new Float32Array(n.aF.frequencyBinCount); n.bin = c.sampleRate / 8192;
  ad.mic = n; adTestBuild();
}
function adMicFree() {
  const n = ad.mic; if (!n) return; ad.mic = null;
  try { if (MIC.src) MIC.src.disconnect(n.inp); } catch {}
  [n.inp, ...n.chain, n.aA, n.aF].forEach(x => { try { x.disconnect(); } catch {} });
  adTestFree();
}
function adRead() {
  const n = ad.mic; n.aA.getFloatTimeDomainData(n.tb);
  let s = 0, pk = 0; for (let i = 0; i < n.tb.length; i++) { const v = n.tb[i]; s += v * v; if (v > pk) pk = v; else if (-v > pk) pk = -v; }
  n.aF.getFloatFrequencyData(n.fb);
  let d = 0, cnt = 0; // mean power in the three holes
  for (const f of AD_NOTCH) for (let k = Math.max(1, Math.ceil(f * 0.985 / n.bin)), k1 = Math.floor(f * 1.015 / n.bin); k <= k1; k++) { const v = n.fb[k]; d += Number.isFinite(v) ? Math.pow(10, v / 10) : 0; cnt++; }
  return { pa: s / n.tb.length, dn: d / Math.max(1, cnt), pk };
}
// Test hook support. A fake microphone cannot hear the speaker, so tests put a stand-in for the room (speaker coupling and extra background) into the microphone context.
function adTestBuild() {
  const t = ad.test; if (!t || !ad.mic) return; const c = MIC.ctx;
  const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const mk = () => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };
  t.self = { src: mk(), g: c.createGain(), nn: makeNotches(c) }; t.self.g.gain.value = 0;
  if (t.leaky) t.self.src.connect(t.self.g); else { t.self.src.connect(t.self.nn.in); t.self.nn.out.connect(t.self.g); } t.self.g.connect(ad.mic.inp); // leaky: a speaker whose sound also fills the notches
  t.bgn = { src: mk(), g: c.createGain() }; t.bgn.g.gain.value = t.bg || 0; t.bgn.src.connect(t.bgn.g); t.bgn.g.connect(ad.mic.inp);
}
function adTestFree() { const t = ad.test; if (!t) return; ['self', 'bgn'].forEach(k => { if (t[k]) { try { t[k].src.stop(); t[k].src.disconnect(); t[k].g.disconnect(); } catch {} t[k] = null; } }); }
function adTestStep() {
  const t = ad.test; if (!t || !t.self || !A) return; const now = MIC.ctx.currentTime;
  t.self.g.gain.setTargetAtTime(Math.sqrt(t.kv) * A.master.gain.value * A.adg.gain.value * NBOOST, now, 0.03);
  t.bgn.g.gain.setTargetAtTime(t.bg || 0, now, 0.03);
}

async function adStart() {
  if (ad.phase !== 'off') return;
  const mine = ++ad.gen, gone = () => mine !== ad.gen; // off then on again while starting must not build two microphone graphs
  const orphan = () => { if (!adActive() && ad.ownsMic && !listenBusy) { ad.ownsMic = false; listenStop(); } };
  ad.before = heardGain2(); // read before anything changes the sound
  ad.phase = 'starting'; ad.msg = 'Starting the microphone.'; applyNoise(A); adUi();
  if (!listening) { if (listenBusy) { while (listenBusy) await new Promise(r => setTimeout(r, 50)); } else { ad.ownsMic = true; await listenStart(); } } // the one shared mic pipeline
  if (gone()) { orphan(); return; }
  if (!listening || !MIC.ctx || !MIC.src) { ad.phase = 'off'; ad.ownsMic = false; ad.msg = 'The microphone is blocked, and adaptive needs it. Allow the microphone for this site in your browser settings, then try again.'; adUi(); return; }
  if (G.mode !== 'noise') makeMode('noise');
  G.noise.on = true; selectNoise();
  if (playing) respawnNoise(); else await play();
  if (gone()) { orphan(); return; }
  if (!playing || !A) { ad.phase = 'off'; adUi(); orphan(); return; }
  ad.phase = 'cal'; ad.msg = 'Keep the room quiet while Decibel checks the speaker and microphone.';
  const t = A.ctx.currentTime;
  A.adg.gain.cancelScheduledValues(t); A.adg.gain.setValueAtTime(0, t);
  glide(A.nGain.gain, 1, 0.02); glide(A.dry.gain, 0, 0.02); glide(A.wet.gain, 1, 0.02); applyNoise(A);
  tones().forEach(L => applyTone(L, 'level'));
  if (ad.night) adNightOn();
  adMicBuild();
  Object.assign(ad, { k: 0, lam: 0, rho: 0, sA: null, sB: null, bg: null, out: null, Lout: 20, v: 0, tRun: 0, cant: false, note: '', bgHist: [], hist: [], histT: 0, gh: [0, 0, 0], genP: null, trace: [], probe: null, probeNext: 0 });
  ad.cal = { t0: performance.now(), b: [], p: [], up: false };
  ad.last = performance.now(); clearInterval(ad.timer); ad.timer = setInterval(adTick, 200);
  changed(); adUi();
}
function adTick() {
  if (!ad.mic || !A || !MIC.ctx || ad.mic.inp.context !== MIC.ctx) { adStop(); return; }
  const now = performance.now(), dtR = Math.min(5, (now - ad.last) / 1000); ad.last = now;
  adTestStep();
  if (ad.phase === 'cal') adCalStep(now); else if (ad.phase === 'run') { if (ad.probe) adProbeStep(now); else adRunStep(dtR); }
  adUi();
}
// Calibration, 3 s: 0.45 to 0.9 s the room alone, then the noise fades up to a known gain, and 1.8 to 3 s is measured at that gain.
function adCalStep(now) {
  const c = ad.cal, tr = (now - c.t0) / 1000, r = adRead();
  if (tr >= 0.45 && tr < 0.9) c.b.push(r);
  if (tr >= 0.9 && !c.up) { c.up = true; glide(A.adg.gain, AD_CAL_GAIN, 0.1); c.genP = genPower(); }
  if (tr >= 1.8 && tr < 3) { r.ge2 = Math.pow(A.master.gain.value * A.adg.gain.value, 2); c.p.push(r); }
  if (tr >= 3) adCalDone();
}
function adCalDone() {
  const c = ad.cal, mean = (a, f) => a.reduce((x, y) => x + f(y), 0) / Math.max(1, a.length);
  const Pb = mean(c.b, r => r.pa), Db = mean(c.b, r => r.dn), Pp = mean(c.p, r => r.pa), Dp = mean(c.p, r => r.dn), ge2 = mean(c.p, r => r.ge2 || 0), pk = Math.max(0, ...c.p.map(r => r.pk));
  ad.cal = null;
  if (!c.b.length || !c.p.length) return adFall('');
  if (pk > 0.9 || dbOfP(Pp) > 90) return adFall(' Try a lower Volume.');
  if (!(ge2 > 1e-5) || Pp < 2 * Pb) return adFall(' Try a higher Volume or a quieter room.');
  ad.k = (Pp - Pb) / ge2; ad.lam = Math.max(Dp - Db, 0) / ge2; ad.rho = Db > 1e-20 ? Pb / Db : 0;
  const bg0 = dbOfP(Math.max(Pb, pOfDb(AD_FLOOR_DB)));
  ad.sA = ad.sB = ad.bg = bg0; ad.bgHist = [{ t: 0, d: bg0 }]; ad.v = 0; ad.tRun = 0; ad.gh = [0, 0, 0];
  // Following the room must not begin quieter than the person was listening. Not saved: it belongs to this room and this Volume.
  ad.floor = null;
  if (ad.mode === 'match' && ad.before > 0) { ad.floor = Math.min(dbOfP(ad.k * ad.before), adCap()); adOffFor(bg0); }
  ad.Lout = clamp(Math.min(ad.mode === 'match' ? bg0 + ad.off : ad.target, adCap()), 20, 90);
  ad.phase = 'run'; ad.msg = ''; ad.fadeFrom = A.adg.gain.value;
  const gen = ad.gen; (c.genP || genPower()).then(p => { if (gen === ad.gen) { ad.genP = p; adRescale(); } }).catch(() => {}); // picks up any edit made during the test
}
// A-weighted output power of the noise graph with the present blend and shape, rendered off line. Only ratios of it are used.
async function genPower() {
  const sr = NOISE_SR, oc = new OfflineAudioContext(2, sr, sr), tap = oc.createGain();
  let node = tap; aChain(oc).forEach(x => { node.connect(x); node = x; }); node.connect(oc.destination);
  const O = buildGraph(oc, tap);
  O.master.gain.value = 1; O.nGain.gain.value = 1; O.adg.gain.value = AD_CAL_GAIN; O.dry.gain.value = 0; O.wet.gain.value = 1; applyNoise(O, true);
  COLORS.forEach(col => { if (G.noise.mix[col] > 0) { const s = oc.createBufferSource(); s.buffer = noiseBuffer(col); s.loop = true; s.connect(O.bw[col]); s.start(0, 1); } });
  const r = await oc.startRendering(); let sum = 0, n = 0;
  for (let ch = 0; ch < 2; ch++) { const d = r.getChannelData(ch); for (let i = sr / 5; i < d.length; i++) { sum += d[i] * d[i]; n++; } }
  return sum / n;
}
// A blend or shape change alters how strongly the microphone hears the noise, by about as much as it alters the noise itself.
// So the coupling is scaled by that change and the noise carries on, with no new test and no gap.
let scaling = false, scaleAgain = false;
export async function adRescale() {
  if (ad.phase !== 'run') return;
  if (ad.probe) { ad.probe = null; ad.trace = []; }
  if (scaling) { scaleAgain = true; return; }
  scaling = true;
  try {
    do {
      scaleAgain = false; const gen = ad.gen, p = await genPower();
      if (gen !== ad.gen || ad.phase !== 'run' || !ad.genP || !(p > 0)) continue;
      const r = p / ad.genP; ad.genP = p; ad.k *= r; ad.lam *= r; ad.trace = [];
    } while (scaleAgain);
  } finally { scaling = false; }
}
function adRunStep(dtR) {
  const dt = dtR * ad.ts, r = adRead(), vg = volGain(), geNow = A.master.gain.value * A.adg.gain.value;
  ad.gh.push(geNow * geNow); if (ad.gh.length > 3) ad.gh.shift();
  const ge2 = ad.gh[0], fl = pOfDb(AD_FLOOR_DB);
  ad.v += dt; ad.tRun += dt;
  // When our own noise is far louder than the room, the leftover is mostly estimation error, so neither estimate may fall more than 10 dB below what was heard. Output then steps down and the estimate becomes trustworthy again.
  const bgA = Math.max(r.pa - ad.k * ge2, 0.1 * r.pa, fl); // (a) energy subtraction, in linear power, with a floor
  const bgB = ad.rho > 0 ? Math.max(ad.rho * Math.max(r.dn - ad.lam * ge2, 0.1 * r.dn, 1e-30), fl) : null; // (b) notch sensing
  const a = 1 - Math.exp(-dt / (ad.night ? 4 : 2));
  ad.sA += a * (dbOfP(bgA) - ad.sA); if (bgB !== null) ad.sB += a * (dbOfP(bgB) - ad.sB);
  const before = ad.bg;
  ad.bg = bgB !== null ? Math.min(ad.sA, ad.sB) : ad.sA; // the lower of the two, smoothed
  // Guard against hearing ourselves (the phone volume turned up after the test): while our own noise is a large part of what is heard, the room estimate may only rise slowly.
  if (ad.mode === 'match' && ad.k * ge2 > 0.5 * pOfDb(before)) ad.bg = Math.min(ad.bg, before + AD_RISE * dt);
  ad.bgHist.push({ t: ad.v, d: ad.bg }); while (ad.bgHist.length && ad.bgHist[0].t < ad.v - 125) ad.bgHist.shift();
  let use = ad.bg;
  if (ad.night) { const w = ad.bgHist.filter(x => x.t >= ad.v - 120).map(x => x.d).sort((x, y) => x - y); use = w[Math.floor(0.1 * (w.length - 1))]; } // L90 of the last 2 min: doors and coughs cannot move it
  // The running estimate can settle a little under the one from the speaker test, so hold the starting level until it has, then count from it.
  if (ad.floor !== null && ad.tRun >= AD_SETTLE) { const w = ad.bgHist.filter(x => x.t >= ad.v - ad.tRun + 2).map(x => x.d).sort((x, y) => x - y); adOffFor(w.length ? w[w.length >> 1] : use); ad.floor = null; }
  const cap = adCap(), want = Math.max(20, ad.mode === 'match' ? Math.max(use + ad.off, ad.floor === null ? 0 : ad.floor) : ad.target);
  ad.cant = want > cap + (ad.cant ? 0.25 : 1.5); // out of reach under the ceiling or the Volume setting: hold, do not climb. The margin stops a start at full Volume from flickering into it
  const goal = Math.min(ad.cant ? ad.Lout : want, cap), up = ad.night ? 2 / 60 : 4, down = ad.night ? 1 / 60 : 4; // dB per second: night 2 dB/min up, 1 dB/min down
  ad.Lout += clamp(goal - ad.Lout, -down * dt, up * dt);
  const target = clamp(Math.sqrt(pOfDb(ad.Lout) / ad.k) / Math.max(vg, 0.001), 0, 1);
  const fade = Math.min(1, ad.tRun / (ad.night && target > ad.fadeFrom ? 30 : 3)); // from the gain the test left off at, so there is no dip
  glide(A.adg.gain, ad.fadeFrom + (target - ad.fadeFrom) * fade, 0.4);
  adWatch(dbOfP(ad.k * geNow * geNow));
  ad.out = dbOfP(ad.k * geNow * geNow); ad.want = want;
  ad.msg = ad.cant ? 'Cannot reach the target level' : '';
  ad.note = ad.cant ? (adCap() < ad.ceil ? 'The Volume setting limits playback.' : 'Playback has reached the maximum level you set.') : '';
}
// If the room estimate has climbed in step with our own output, it may be our own noise. Measure the coupling again.
function adWatch(ours) {
  if (ad.mode !== 'match' || ad.tRun < 6) { ad.trace = []; return; }
  const span = ad.night ? 100 : 20, least = ad.night ? 1.5 : 3;
  ad.trace.push({ v: ad.v, bg: ad.bg, o: ours }); while (ad.trace.length && ad.trace[0].v < ad.v - span) ad.trace.shift();
  const a = ad.trace[0];
  if (ad.v < ad.probeNext || ad.v - a.v < span * 0.9) return;
  const up = ad.bg - a.bg, out = ours - a.o;
  if (up > least && out > least && Math.abs(up - out) < 0.5 * Math.max(up, out)) { ad.probe = { t0: performance.now(), g: A.adg.gain.value, m: A.master.gain.value, hi: [], lo: [], down: false }; glide(A.adg.gain, ad.probe.g, 0.02); ad.probes++; ad.trace = []; }
}
// The gentle re-test: the noise keeps playing, eases down 6 dB for about two seconds, and the difference heard gives the coupling.
function adProbeStep(now) {
  const q = ad.probe, t = (now - q.t0) / 1000, r = adRead();
  if (Math.abs(A.master.gain.value - q.m) > 0.01) { ad.probe = null; return; } // the volume is moving: try another time
  const s = { p: r.pa, g: Math.pow(A.master.gain.value * A.adg.gain.value, 2) };
  if (t < 1) { q.hi.push(s); return; }
  if (!q.down) { q.down = true; glide(A.adg.gain, q.g / 2, 0.25); return; }
  if (t < 3.6) { if (t > 2.2) q.lo.push(s); return; }
  ad.probe = null; ad.probeNext = ad.v + 60;
  const mid = (a, key) => { const v = a.map(x => x[key]).sort((x, y) => x - y); return v[v.length >> 1]; };
  if (!q.hi.length || !q.lo.length) return;
  const ph = mid(q.hi, 'p'), pl = mid(q.lo, 'p'), gh = mid(q.hi, 'g'), gl = mid(q.lo, 'g');
  if (!(gh > gl) || !(pl < 0.8 * ph)) return; // our share was too small to measure
  const k = Math.min((ph - pl) / (gh - gl), ad.k * 100);
  if (!(k > ad.k * 1.6)) return; // only a louder coupling (by 2 dB or more) can cause a runaway
  ad.lam *= k / ad.k; ad.k = k;
  const room = dbOfP(Math.max(pl - k * gl, 0.1 * pl, pOfDb(AD_FLOOR_DB)));
  ad.sA = ad.sB = ad.bg = room; ad.bgHist = [{ t: ad.v, d: room }]; ad.gh = [gl, gl, gl]; ad.probeNext = ad.v + 10;
  ad.Lout = clamp(Math.min(dbOfP(k * q.m * q.m * q.g * q.g), room + ad.off, adCap()), 20, 90);
}
function adFall(tip) { // calibration failed: a steady level, and say so
  clearInterval(ad.timer); ad.timer = 0; adMicFree(); ad.cal = null; ad.phase = 'fixed'; ad.msg = 'Could not measure the room, so the noise is playing at a steady level.' + tip;
  if (A) { glide(A.wet.gain, 0, 0.05); glide(A.dry.gain, 1, 0.05); glide(A.adg.gain, 1, 0.3); glide(A.nGain.gain, ampNoise(), 0.3); applyNoise(A); }
  changed(); adUi();
}
export function adStop(msg) {
  ad.gen++; ad.probe = null; ad.genP = null; ad.trace = [];
  clearInterval(ad.timer); ad.timer = 0; adMicFree(); ad.cal = null; ad.phase = 'off'; ad.cant = false; ad.msg = msg || ''; ad.note = '';
  adNightOff(); ad.floor = null; ad.off = ad.userOff; adOffSync();
  if (A) { glide(A.wet.gain, 0, 0.05); glide(A.dry.gain, 1, 0.05); glide(A.nGain.gain, ampNoise(), 0.05); glide(A.adg.gain, 1, 0.6); applyNoise(A); tones().forEach(L => applyTone(L, 'level')); }
  changed(); adUi();
  if (ad.ownsMic && !listenBusy) { ad.ownsMic = false; listenStop(); } // adaptive turned listening on, so it turns it off again
}
function adNightOn() { $('nightdim').hidden = false; document.documentElement.classList.add('addim'); if (!document.documentElement.classList.contains('night')) { ad.nightSet = true; setNight(true, false); } }
function adNightOff() { $('nightdim').hidden = true; document.documentElement.classList.remove('addim'); if (ad.nightSet) { ad.nightSet = false; setNight(false, false); } }

export function adUi() {
  const act = adActive(), run = ad.phase === 'run';
  ['gadapt', 'adsw'].forEach(id => $(id).setAttribute('aria-checked', String(act)));
  setT($('gadapts'), { starting: 'Starting', cal: 'Measuring speaker output. Keep the room quiet.', run: ad.cant ? 'Target level out of reach' : ad.mode === 'match' ? ad.off + ' dB above the room' : 'Holding about ' + ad.target + ' dB', fixed: 'Room not measured. Playing at a fixed level.' }[ad.phase] || 'Uses the microphone to adjust playback.' + (ad.mode === 'match' ? ' Starts at the level you were playing.' : ''));
  gstatSync();
  $('adpanel').hidden = !act;
  $('adbg').textContent = run && ad.bg != null ? ad.bg.toFixed(0) : '--';
  $('adnz').textContent = run && ad.out != null ? ad.out.toFixed(0) : '--';
  const msg = ad.msg + (ad.note ? (ad.msg ? '. ' : '') + ad.note : ''); // nothing to say while all is well
  const fixed = ad.phase === 'fixed'; // no measurement: the readouts and level sliders would do nothing
  $('adnums').hidden = fixed;
  setT($('adm'), msg); $('adm').hidden = !msg;
  $('adm').classList.toggle('sr', ad.phase === 'cal'); // the line under the switch already shows that it is measuring; this one is only spoken
  $('adoffw').hidden = fixed || ad.mode !== 'match'; $('adtgw').hidden = fixed || ad.mode !== 'hold';
  $('adoffv').textContent = '+' + ad.off + ' dB'; $('adtgv').textContent = ad.target + ' dB(A)';
  const ceil = $('adcev'); // while a higher ceiling waits for its second tap, the proposed number is shown
  setT(ceil, adPend ? '→ ' + adPend + ' dB(A)' : ad.ceil + ' dB(A)');
  if (adPend) ceil.setAttribute('aria-label', 'Proposed maximum level ' + adPend + ' decibels, not applied yet'); else ceil.removeAttribute('aria-label');
  setT($('nsnote'), act ? 'Swell is off while adaptive noise uses the microphone.' : 'Low and High tilt the sound. Width goes from mono to wide. Swell is a slow rise and fall, like waves.');
}
let gadtHtml = '', adPend = 0;
export function gstatSync() {
  const adOn = adActive(), run = ad.phase === 'run';
  $('gsl').hidden = !sl.on; $('gad').hidden = !adOn; $('gstat').hidden = !sl.on && !adOn;
  if (adOn) {
    const t = $('gadt');
    t.classList.toggle('warn', run && ad.cant || ad.phase === 'fixed');
    const html = ad.phase === 'starting' ? 'Adaptive <b>starting</b>' : ad.phase === 'cal' ? 'Adaptive <b>measuring</b>'
      : ad.phase === 'fixed' ? 'Adaptive <b>room not measured</b>' : ad.cant ? 'Cannot reach the target level'
      : 'Adapting · room <b>' + (ad.bg == null ? '--' : ad.bg.toFixed(0)) + '</b> · noise <b>' + (ad.out == null ? '--' : ad.out.toFixed(0)) + '</b> dB(A)';
    if (html !== gadtHtml) t.innerHTML = gadtHtml = html;
  }
}

export function initAdaptive() {
  // ---- adaptive controls ----
  // the chip on the face is the shortcut; the switch at the top of the Adaptive panel does the same
  $('gadapt').onclick = $('adsw').onclick = () => { if (adActive()) { adStop('Adaptive stopped.'); toast('Adaptive stopped'); } else adStart(); };
  seg('admseg', ad.mode, v => { ad.mode = v; ad.floor = null; adSave(); adUi(); });
  seg('adnseg', ad.night ? 'night' : 'day', v => { ad.night = v === 'night'; adSave(); if (adActive()) { if (ad.night) adNightOn(); else adNightOff(); } adUi(); });
  $('adoff').value = ad.off; fillRange($('adoff')); $('adtg').value = ad.target; fillRange($('adtg'));
  $('adoff').addEventListener('input', e => { ad.off = ad.userOff = +e.target.value; ad.floor = null; fillRange(e.target); adSave(); adUi(); });
  $('adtg').addEventListener('input', e => { ad.target = +e.target.value; fillRange(e.target); adSave(); adUi(); });
  bindFader($('adoff'), 10); bindFader($('adtg'), 50);
  $('adcm').onclick = () => { disarm(); ad.ceil = Math.max(40, ad.ceil - 5); adSave(); adUi(); };
  $('adcp').onclick = () => { // above 80 dB(A) needs a second tap
    if (ad.ceil >= 90) return; const nv = ad.ceil + 5, go = () => { ad.ceil = nv; adSave(); adUi(); };
    if (nv <= 80) { go(); return; }
    twoTap($('adcp'), '+', 'Raise', go, 'raise the maximum level to ' + nv + ' decibels', () => { adPend = 0; adUi(); });
    if ($('adcp').classList.contains('armed')) { adPend = nv; adUi(); }
  };
}
