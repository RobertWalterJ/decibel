// Direction: estimates direction from a slow turn (Radar), or compares levels as you move.
import { $, BLK, T, TEST, bandDb, cl, fitCanvas, fmtPitch, load, median, save, setT } from './util.js';
import { seg } from './widgets.js';
import { MIC } from './mic.js';
import { announce, keySync, listening, setTab, tab } from './shell.js';
import { fbuf } from './meter.js';
import { binHz } from './bands.js';
import { fft, hann, selectNth } from './dsp.js';

// ===================== Where from =====================
// Direction from a turn. The phone is held against the chest and turned slowly in a full circle. Band power is binned by heading
// (72 bins of 5 degrees, averaged in linear power), small gaps are filled, the bins are smoothed with a circular Gaussian, and the
// bearing is the weighted centre of the top lobe. The whole analysis is one pure function, so it can be tested with synthetic scans.
const NB = 72, BIN = 5;
const FB = { low: [20, 250], mid: [250, 2000], high: [2000, 16000] };
const FB_LAB = { low: 'Low pitch', mid: 'Mid pitch', high: 'High pitch', lock: 'Locked' };
const FHINT = {
  radar: 'Turn slowly in a full circle. The plot estimates direction from changes in level. Reflections can shift the apparent direction.',
  closer: 'Move slowly and compare readings with the starting level. A louder reading does not tell you how far away the source is.'
};
const PTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const rad = Math.PI / 180, mod = a => ((a % 360) + 360) % 360, sd180 = a => { a = mod(a); return a > 180 ? a - 360 : a; };
const vib = ms => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch {} };
const vecPush = (v, deg, k) => { const x = Math.cos(deg * rad), y = Math.sin(deg * rad); if (!v.n) { v.x = x; v.y = y; v.n = 1; } else { v.x += (x - v.x) * k; v.y += (y - v.y) * k; } };
const vecDeg = v => v.n ? mod(Math.atan2(v.y, v.x) / rad) : 0;
const fm0 = load('findMode', 'radar'), fb0 = load('findBand', 'high');
export const fd = {
  mode: fm0 === 'closer' ? 'closer' : 'radar', // an older Camera choice becomes Radar
  band: ['low', 'mid', 'high'].includes(fb0) ? fb0 : 'high', // older All and Tone choices become High
  motion: 'idle', compass: 'idle', stereo: 'idle', needPerm: false, sensInit: false, cmp: load('findCompass', false) === true,
  rel: { x: 0, y: 0, n: 0 }, abs: { x: 0, y: 0, n: 0 }, off: { x: 0, y: 0, n: 0 }, simH: 0, h: 0,
  accP: 0, accN: 0, lvl: null, ls: 0, raf: 0, drawT: 0, sig: '', drawn: null,
  sum: new Float64Array(NB), cnt: new Uint16Array(NB), h0: null, pr: null, pl: 0,
  scanning: false, res: null, live: null, liveT: 0, keep: null, aligned: false, lastVib: 0,
  series: [], ref: null, refPending: true, pulseT: 0, st: null, lrPos: 0, lrT: 0, on: false
};

// heading: azimuth, clockwise, of the way the back of the phone faces (or the top edge when it lies flat)
function headingFrom(e) {
  const A = e.alpha * rad, B = e.beta * rad, G = e.gamma * rad, sA = Math.sin(A), cA = Math.cos(A), sB = Math.sin(B), cB = Math.cos(B), sG = Math.sin(G), cG = Math.cos(G);
  let E = -(cG * sA * sB + cA * sG), N = -(sA * sG - cA * cG * sB);
  if (Math.hypot(E, N) < 0.35) { E = -cB * sA; N = cA * cB; }
  return mod(Math.atan2(E, N) / rad);
}
const okAngles = e => e && e.alpha != null && e.beta != null && e.gamma != null;
function onOri(e) {
  if (!okAngles(e)) return;
  fd.motion = 'ok'; const h = headingFrom(e); vecPush(fd.rel, h, 0.25);
  if (e.absolute === true) { fd.compass = 'ok'; vecPush(fd.abs, h, 0.25); }
}
function onAbs(e) { if (!okAngles(e)) return; fd.compass = 'ok'; vecPush(fd.abs, headingFrom(e), 0.25); }
function sensorsAttach() {
  window.addEventListener('deviceorientation', onOri);
  if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', onAbs);
  fd.motion = fd.motion === 'ok' ? 'ok' : 'wait'; fd.compass = fd.compass === 'ok' ? 'ok' : 'wait'; chkSync();
  setTimeout(() => { if (fd.motion !== 'ok') fd.motion = 'none'; if (fd.compass !== 'ok') fd.compass = 'none'; chkSync(); }, 2000);
}
function sensorsInit() {
  if (fd.sensInit) return; fd.sensInit = true;
  const D = window.DeviceOrientationEvent;
  if (D && typeof D.requestPermission === 'function') { fd.needPerm = true; fd.motion = 'ask'; chkSync(); }
  else if (D || 'ondeviceorientation' in window) sensorsAttach();
  else { fd.motion = 'none'; fd.compass = 'none'; chkSync(); }
}
const curH = () => fd.motion === 'ok' ? vecDeg(fd.rel) : fd.simH;
const compassAt = b => (fd.motion === 'ok' && fd.compass === 'ok' && fd.h0 !== null) ? PTS[Math.round(mod(fd.h0 + vecDeg(fd.off) + b) / 45) % 8] : '';


// ---- band level, fed from the same unweighted FFT tap the spectrum uses ----
const bandHz = () => FB[fd.band];
export function findFeed() {
  if (tab !== 'find' || !fd.on) return;
  const b = bandHz(); if (!b) return;
  const k0 = Math.max(1, Math.ceil(b[0] / binHz)), k1 = Math.min(fbuf.length - 1, Math.floor(b[1] / binHz)); if (k1 < k0) return;
  let t = 0; for (let k = k0; k <= k1; k++) { const v = fbuf[k]; if (v > -200) t += Math.pow(10, v / 10); }
  if (fd.band === 'lock') t = Math.max(t - floorBeside(k0, k1) * (k1 - k0 + 1), t * 0.02); // take away the noise either side of the tone
  fd.accP += t; fd.accN++;
}

// The mean noise per bin beside a locked tone, from the median of up to 20 bins each side (the median of noise power is 0.69 of its mean).
const sideBuf = new Float32Array(40);
function floorBeside(k0, k1) {
  let n = 0;
  for (let d = 3; d < 23; d++) { if (k0 - d >= 1) sideBuf[n++] = Math.pow(10, Math.max(-200, fbuf[k0 - d]) / 10); if (k1 + d < fbuf.length) sideBuf[n++] = Math.pow(10, Math.max(-200, fbuf[k1 + d]) / 10); }
  return n ? selectNth(sideBuf, n, n >> 1) / 0.69 : 0;
}
export function fdLock(f) { // Where from, listening to one pitch only: f plus or minus 30 Hz or 1%, whichever is wider
  const w = Math.max(30, f * 0.01), name = fmtPitch(f);
  FB.lock = [f - w, f + w]; FB_LAB.lock = 'Locked ' + name;
  $('fb-lock').textContent = name; $('fb-lock').hidden = false; syncFBand('lock'); fdSetBand('lock', true);
  setTab('find', true);
}

// ---- scan bins ----
const pw10 = L => Math.pow(10, L / 10);
function binsReset() { fd.sum.fill(0); fd.cnt.fill(0); fd.h0 = null; fd.pr = null; fd.res = null; fd.live = null; fd.keep = null; fd.aligned = false; }
function addBin(r, L) { const i = Math.floor(mod(r) / BIN) % NB; fd.sum[i] += pw10(L); fd.cnt[i]++; }
function collect(h, L) {
  if (fd.h0 === null) fd.h0 = h;
  const r = mod(h - fd.h0);
  if (fd.pr !== null) { // a bin crossed between two samples at most 15 degrees apart is filled; a bigger jump leaves a gap
    const d = sd180(r - fd.pr);
    if (Math.abs(d) <= 15) { const n = Math.max(1, Math.ceil(Math.abs(d) / BIN)); for (let k = 1; k <= n; k++) addBin(fd.pr + d * k / n, fd.pl + (L - fd.pl) * k / n); }
    else addBin(r, L);
  } else addBin(r, L);
  fd.pr = r; fd.pl = L;
}
const covered = () => { let n = 0; for (let i = 0; i < NB; i++) if (fd.cnt[i] > 0) n++; return n * BIN; };

const GAUSS = (() => { const sg = 7.5 / BIN, K = Math.ceil(3 * sg), w = []; for (let d = -K; d <= K; d++) w.push(Math.exp(-d * d / (2 * sg * sg))); return { K, w }; })();
function radarAnalyze(sum, cnt) {
  const out = { ok: false, cov: 0, have: new Array(NB).fill(false), rel: new Float64Array(NB).fill(NaN), peak: null, contrast: 0, bearing: 0, width: 0, half: 0, conf: 'LOW', second: null };
  const meas = new Array(NB).fill(false), dbv = new Array(NB).fill(NaN); let nm = 0;
  for (let i = 0; i < NB; i++) if (cnt[i] > 0) { meas[i] = true; dbv[i] = 10 * Math.log10(sum[i] / cnt[i] + 1e-30); nm++; }
  if (!nm) return out;
  // 1. fill gaps of 15 degrees or less by circular interpolation; anything bigger stays unscanned
  const fill = dbv.slice(), s0 = meas.indexOf(true);
  for (let k = 1; k < NB;) {
    if (meas[(s0 + k) % NB]) { k++; continue; }
    let e = k; while (e < NB && !meas[(s0 + e) % NB]) e++;
    const len = e - k;
    if (len * BIN <= 15) { const a = dbv[(s0 + k - 1) % NB], b = dbv[(s0 + e) % NB]; for (let j = 0; j < len; j++) fill[(s0 + k + j) % NB] = a + (b - a) * (j + 1) / (len + 1); }
    k = e;
  }
  const have = fill.map(v => !isNaN(v)); out.have = have; out.cov = have.filter(Boolean).length * BIN;
  // 2. smooth with a circular Gaussian (sigma 7.5 degrees) in linear power, over the scanned bins only
  const lin = fill.map(v => isNaN(v) ? 0 : Math.pow(10, v / 10)), sdb = new Array(NB).fill(NaN);
  for (let i = 0; i < NB; i++) if (have[i]) {
    let a = 0, ws = 0;
    for (let d = -GAUSS.K; d <= GAUSS.K; d++) { const j = (i + d + NB) % NB; if (!have[j]) continue; const w = GAUSS.w[d + GAUSS.K]; a += w * lin[j]; ws += w; }
    sdb[i] = 10 * Math.log10(a / ws + 1e-30);
  }
  let pi = -1; for (let i = 0; i < NB; i++) if (have[i] && (pi < 0 || sdb[i] > sdb[pi])) pi = i;
  const peak = sdb[pi]; out.peak = peak;
  for (let i = 0; i < NB; i++) out.rel[i] = have[i] ? sdb[i] - peak : NaN;
  out.contrast = peak - median(sdb.filter(v => !isNaN(v)));
  out.ok = out.cov >= 300; if (!out.ok) return out;
  // 3. the top lobe: the run of bins within 3 dB of the peak. Its centre is a circular mean weighted by power; its width is where it falls 3 dB.
  const within = j => have[j] && out.rel[j] >= -3 - 1e-9;
  const lobe = p0 => {
    let lo = p0, hi = p0, n = 1;
    while (n < NB && within((lo - 1 + NB) % NB)) { lo = (lo - 1 + NB) % NB; n++; }
    while (n < NB && within((hi + 1) % NB)) { hi = (hi + 1) % NB; n++; }
    const set = new Set(); let sx = 0, sy = 0;
    for (let x = 0; x < n; x++) { const b = (lo + x) % NB, w = pw10(out.rel[b]), a = (b + 0.5) * BIN * rad; set.add(b); sx += w * Math.sin(a); sy += w * Math.cos(a); }
    let left = -0.5, right = n - 0.5;
    if (n < NB) {
      const e1 = (lo - 1 + NB) % NB, e2 = (hi + 1) % NB;
      if (have[e1]) left = -1 + (-3 - out.rel[e1]) / (out.rel[lo] - out.rel[e1]);
      if (have[e2]) right = (n - 1) + (out.rel[hi] + 3) / (out.rel[hi] - out.rel[e2]);
    }
    return { bearing: mod(Math.atan2(sx, sy) / rad), width: n >= NB ? 360 : Math.max(BIN, (right - left) * BIN), set };
  };
  const main = lobe(pi);
  out.bearing = main.bearing; out.width = main.width; out.half = main.width / 2;
  out.conf = out.contrast >= 6 && out.width <= 60 ? 'HIGH' : out.contrast >= 3 ? 'MEDIUM' : 'LOW';
  // 4. a second lobe within 3 dB of the peak and more than 90 degrees away
  let si = -1;
  for (let i = 0; i < NB; i++) {
    if (!within(i) || main.set.has(i)) continue;
    const l = have[(i - 1 + NB) % NB] ? out.rel[(i - 1 + NB) % NB] : -Infinity, r2 = have[(i + 1) % NB] ? out.rel[(i + 1) % NB] : -Infinity;
    if (out.rel[i] < l || out.rel[i] < r2) continue;
    if (Math.abs(sd180(((i + 0.5) * BIN) - main.bearing)) <= 90) continue;
    if (si < 0 || out.rel[i] > out.rel[si]) si = i;
  }
  if (si >= 0) { const l2 = lobe(si); if (Math.abs(sd180(l2.bearing - main.bearing)) > 90) out.second = { bearing: l2.bearing, width: l2.width }; }
  return out;
}
function scanStart() {
  if (!listening) return; binsReset(); fd.h0 = curH(); fd.scanning = true; findKeys();
}
function scanDone() { // with less than 300 degrees covered the scan carries on
  const a = radarAnalyze(fd.sum, fd.cnt);
  if (!a.ok) { fd.keep = a.cov; fd.live = a; findKeys(); return a; }
  fd.scanning = false; fd.res = a; fd.live = null; fd.keep = null;
  announce((fd.motion === 'ok' ? 'Estimated' : 'Simulated turn. Estimated') + ' direction ' + dirText(a.bearing - (fd.h0 === null ? 0 : mod(fd.h - fd.h0))).toLowerCase() + ', confidence ' + a.conf.toLowerCase());
  findKeys(); return a;
}
function dirText(b) {
  const d = sd180(b), a = Math.round(Math.abs(d));
  return a <= 2 ? 'AHEAD' : a >= 178 ? 'BEHIND' : a + '° ' + (d > 0 ? 'RIGHT' : 'LEFT');
}

// ---- stereo test and left/right strip (only when the phone gives two real channels) ----
function stereoInit() {
  stereoStop();
  if (!MIC.chs || MIC.chan === 1) { fd.stereo = 'none'; chkSync(); return; }
  const c = MIC.ctx, mk = () => { const a = c.createAnalyser(); a.fftSize = 4096; a.smoothingTimeConstant = 0; return a; };
  const aL = mk(), aR = mk(); MIC.chs.connect(aL, 0); MIC.chs.connect(aR, 1);
  const f = () => new Float64Array(4096);
  fd.st = { aL, aR, bL: new Float32Array(4096), bR: new Float32Array(4096), sxx: 0, syy: 0, sxy: 0, t: 0, last: 0, done: false, xr: f(), xi: f(), yr: f(), yi: f() };
  chkSync();
}
function stereoStop() { const s = fd.st; if (!s) return; try { MIC.chs.disconnect(s.aL); MIC.chs.disconnect(s.aR); } catch {} fd.st = null; }
function stereoStep(now) {
  const s = fd.st; if (!s || now - s.last < 40) return; s.last = now;
  s.aL.getFloatTimeDomainData(s.bL); s.aR.getFloatTimeDomainData(s.bR);
  let xx = 0, yy = 0, xy = 0; for (let i = 0; i < 4096; i++) { const a = s.bL[i], b = s.bR[i]; xx += a * a; yy += b * b; xy += a * b; }
  if (!s.done && 10 * Math.log10(Math.max(xx, yy) / 4096 + 1e-12) > -55) {
    s.sxx += xx; s.syy += yy; s.sxy += xy; s.t += 0.04;
    if (s.t >= 2) { // near identical channels mean the phone is faking stereo
      const corr = s.sxy / Math.sqrt(s.sxx * s.syy + 1e-30), ld = 10 * Math.log10((s.sxx + 1e-30) / (s.syy + 1e-30));
      fd.stereo = (s.syy < s.sxx * 1e-6 || (corr > 0.995 && Math.abs(ld) < 0.2)) ? 'none' : 'ok'; s.done = true; chkSync();
    }
  }
  if (fd.stereo === 'ok' && fd.mode !== 'closer' && now - fd.lrT >= 100) { fd.lrT = now; gccStep(); }
}
// GCC-PHAT between the channels, limited to the chosen band. A positive lag means the right channel heard it first.
function gccStep() {
  const s = fd.st, b = bandHz(); if (!s || !b) return;
  const N = 4096, w = hann(N), bh = MIC.ctx.sampleRate / N, k0 = Math.max(1, Math.ceil(b[0] / bh)), k1 = Math.min(N / 2 - 1, Math.floor(b[1] / bh));
  for (let i = 0; i < N; i++) { s.xr[i] = s.bL[i] * w[i]; s.xi[i] = 0; s.yr[i] = s.bR[i] * w[i]; s.yi[i] = 0; }
  fft(s.xr, s.xi); fft(s.yr, s.yi);
  const cr = s.xr.map(() => 0), ci = s.xi.map(() => 0);
  for (let k = k0; k <= k1; k++) {
    let re = s.xr[k] * s.yr[k] + s.xi[k] * s.yi[k], im = s.xi[k] * s.yr[k] - s.xr[k] * s.yi[k]; const m = Math.hypot(re, im);
    if (m < 1e-12) continue; re /= m; im /= m; cr[k] = re; ci[k] = im; cr[N - k] = re; ci[N - k] = -im;
  }
  for (let i = 0; i < N; i++) ci[i] = -ci[i];
  fft(cr, ci);
  let bt = 0, bv = -Infinity; for (let t = -24; t <= 24; t++) { const v = cr[(t + N) % N] / N; if (v > bv) { bv = v; bt = t; } }
  const tgt = bv > 0.08 ? Math.max(-1, Math.min(1, bt / 21)) : 0;
  fd.lrPos += (tgt - fd.lrPos) * 0.25;
}


// ---- UI state ----
function chkSync() { // the setup card appears only when something needs attention
  const T = { idle: 'Not checked yet', ask: 'Needs your permission', wait: 'Checking…', ok: 'Working', none: 'No motion sensor. Drag across the plot to simulate a turn.' };
  setT($('c-motion-t'), T[fd.motion] || ''); const led = $('c-motion-l'); led.classList.toggle('no', fd.motion === 'none' || fd.motion === 'ask');
  $('c-allow').hidden = !(fd.needPerm && fd.motion === 'ask');
  $('c-allow-chip').hidden = $('c-allow').hidden || fd.mode === 'closer'; // repeated under the face, so it is not missed
  $('f-chk').hidden = !((fd.motion === 'ask' || fd.motion === 'none') && fd.mode !== 'closer');
  $('f-cmpsec').hidden = !(fd.motion === 'ok' && fd.compass === 'ok'); $('fcmp').setAttribute('aria-checked', String(fd.cmp));
}
export function findKeys() {
  const sec = $('fd-sec'), show = listening && tab === 'find';
  sec.hidden = !show;
  if (fd.mode === 'closer') { sec.textContent = 'Set start level'; sec.removeAttribute('aria-pressed'); }
  else { sec.textContent = fd.scanning ? 'Done' : 'Scan'; sec.setAttribute('aria-pressed', String(fd.scanning)); }
  setT($('h-where'), FHINT[fd.mode]);
  setT($('f-bl'), FB_LAB[fd.band]);
  keySync();
}
function bandNote() {
  let s = '';
  if (fd.band === 'low') s = 'Low pitches bend around you, so the direction will be vague.';
  else if (fd.band === 'high') s = 'Best for direction. Everything above 2 kHz.';
  else if (fd.band === 'lock') s = 'Reflections can mislead you. Scan from two places, then try Compare levels.';
  else s = 'Voices and most everyday sounds, 250 Hz to 2 kHz.';
  setT($('f-bnote'), s);
}
let syncFMode;
let syncFBand;
function fdSetMode(v) {
  if (v === fd.mode) return;
  fd.mode = v; save('findMode', v); fd.scanning = false;
  if (v !== 'closer' && !fd.res) binsReset();
  if (v === 'closer') { fd.ref = null; fd.refPending = true; }
  findKeys(); bandNote(); chkSync();
}
function fdSetBand(v) {
  fd.band = v; if (v !== 'lock') save('findBand', v); fd.scanning = false; // a locked pitch lasts for this visit only
  binsReset(); fd.ref = null; fd.refPending = true; fd.series = [];
  fd.accP = 0; fd.accN = 0; fd.lvl = null;
  findKeys(); bandNote();
}
function setHere() { const c = closerCalc(performance.now()); if (c) { fd.ref = c.cur; fd.refPending = false; } else { fd.ref = null; fd.refPending = true; } }
export function findStart() { fd.on = true; sensorsInit(); stereoInit(); fd.accP = 0; fd.accN = 0; fd.series = []; fd.refPending = true; fd.ref = null; findKeys(); chkSync(); findKick(); }
export function findStop() { fd.on = false; stereoStop(); fd.scanning = false; fd.series = []; fd.lvl = null; fd.accP = 0; fd.accN = 0; findKeys(); chkSync(); }
export function findEnter() { sensorsInit(); findKeys(); bandNote(); chkSync(); findKick(); }
function findKick() { if (tab === 'find' && !fd.raf) fd.raf = requestAnimationFrame(findLoop); }
export function findInit() { findKeys(); bandNote(); chkSync(); syncFMode(fd.mode); syncFBand(fd.band); }

// ---- loop ----
function findLoop(now) {
  fd.raf = 0; if (tab !== 'find' || document.hidden) return;
  fd.raf = requestAnimationFrame(findLoop);
  const h = curH(); fd.h = h;
  if (fd.motion === 'ok' && fd.compass === 'ok') vecPush(fd.off, sd180(vecDeg(fd.abs) - vecDeg(fd.rel)), 0.05);
  if (now - fd.ls >= 100) { // about 10 samples a second
    fd.ls = now;
    if (fd.accN) {
      const L = bandDb(2 * (fd.accP / fd.accN) / BLK); fd.accP = 0; fd.accN = 0; fd.lvl = L;
      fd.series.push([now, L]); while (fd.series.length && fd.series[0][0] < now - 20000) fd.series.shift();
      if (fd.scanning) collect(h, L);
    }
  }
  if (fd.scanning && now - fd.liveT > 200) { fd.liveT = now; fd.live = radarAnalyze(fd.sum, fd.cnt); if (fd.live.cov >= 330) scanDone(); } // the scan ends by itself once nearly all of the circle is covered
  stereoStep(now);
  // Draw at about 20 frames a second, and when not listening only if something on the screen has changed.
  if (now - fd.drawT < 48) return;
  const sig = [fd.mode, fd.band, Math.round(h), fd.h0, fd.scanning, fd.motion, fd.compass, fd.cmp, $('f-vis').clientWidth, $('f-vis').clientHeight].join();
  if (listening || fd.scanning || sig !== fd.sig || fd.res !== fd.drawn) { fd.drawT = now; fd.sig = sig; fd.drawn = fd.res; findRender(now); }
}
function closerCalc(now) {
  const avg = a => a.reduce((x, p) => x + p[1], 0) / a.length;
  const w3 = fd.series.filter(p => p[0] >= now - 3000); if (!w3.length) return null;
  const a = fd.series.filter(p => p[0] >= now - 1500), b = fd.series.filter(p => p[0] < now - 1500 && p[0] >= now - 3000);
  let trend = 0; if (a.length > 3 && b.length > 3) { const d = avg(a) - avg(b); trend = d > 0.5 ? 1 : d < -0.5 ? -1 : 0; }
  return { cur: avg(w3), trend };
}


// ---- drawing ----
function findRender(now) {
  if (tab !== 'find') return;
  const cv = $('f-cv'), w = cv.parentElement.clientWidth, H = Math.min(w, 320, Math.max(140, cv.parentElement.clientHeight)); if (w <= 0) return; // the room the face leaves for the plot
  const r = fd.h0 === null ? 0 : mod(fd.h - fd.h0), closer = fd.mode === 'closer', res = fd.res;
  let big = '--', dim = true, sub = '', turn = '', on = false, cells = ['--', '--', '--'], an = null;
  if (closer) {
    const c = closerCalc(now);
    if (fd.refPending && c && fd.series.length >= 12) { fd.ref = c.cur; fd.refPending = false; }
    if (!listening) { turn = 'Start listening to compare levels.'; }
    else if (c && fd.ref !== null) {
      const dl = c.cur - fd.ref; dim = false;
      big = (dl >= 0 ? '+' : '-') + Math.abs(dl).toFixed(1) + ' dB';
      sub = (c.trend > 0 ? '▲ rising' : c.trend < 0 ? '▼ falling' : '▬ steady') + '  ·  start ' + fd.ref.toFixed(1) + ' dB';
      turn = dl >= 0.5 ? 'Louder than at the start.' : dl <= -0.5 ? 'Quieter than at the start.' : 'About the same as at the start.';
      if (dl > 1 && c.trend > 0) { const per = Math.min(4, 0.7 + dl / 2.5); if (now - fd.pulseT > 1000 / per) { vib(18); fd.pulseT = now; } }
      announce(dl >= 0.5 ? dl.toFixed(1) + ' dB louder' : dl <= -0.5 ? (-dl).toFixed(1) + ' dB quieter' : 'unchanged');
    } else turn = 'Hold still for a moment. Setting the starting level.';
  } else {
    an = fd.scanning ? fd.live : res;
    if (fd.scanning) {
      const cov = fd.keep !== null ? fd.keep : (fd.live ? fd.live.cov : covered());
      big = cov + '°'; dim = false; turn = 'Keep turning, ' + cov + '° of 360° scanned'; cells = ['--', '--', cov + '°'];
    } else if (res) {
      cells = [res.conf.charAt(0) + res.conf.slice(1).toLowerCase(), '±' + Math.round(res.half) + '°', res.cov + '°']; dim = false;
      if (res.conf === 'LOW') { cells[1] = '--'; big = 'UNCLEAR'; turn = 'No clear direction. The sound may be all around you or reflecting.'; }
      else {
        const diff = sd180(res.bearing - r), al = Math.abs(diff) <= 10;
        big = dirText(diff); on = al;
        turn = al ? 'Strongest signal ahead.' : 'Turn ' + Math.round(Math.abs(diff)) + '° ' + (diff > 0 ? 'right' : 'left');
        if (res.second) sub = 'Two possible directions: also ' + dirText(sd180(res.second.bearing - r));
        else { const cp = compassAt(res.bearing); if (cp) sub = 'Toward ' + cp + ' on the compass'; }
        if (al && !fd.aligned && now - fd.lastVib > 600) { vib(30); fd.lastVib = now; }
        fd.aligned = al; if (al) announce('Strongest signal ahead');
      }
    } else { turn = listening ? 'Tap Scan, then turn slowly in a full circle.' : 'Start listening to scan.'; fd.aligned = false; }
  }
  // without a motion sensor the turn comes from dragging the plot, so the result says so
  setT($('f-title'), !closer && fd.motion !== 'ok' && (fd.scanning || res) ? 'Simulated turn' : 'Direction');
  setT($('f-big'), big); $('f-big').classList.toggle('dim', dim);
  $('f-cells').hidden = closer; setT($('f-c1'), cells[0]); setT($('f-c2'), cells[1]); setT($('f-c3'), cells[2]);
  $('f-sub').hidden = !sub; setT($('f-sub'), sub); setT($('f-turn'), turn); $('f-turn').classList.toggle('on', on);
  $('f-adv').hidden = !(res && res.conf === 'LOW' && !closer && !fd.scanning);
  $('f-lr').hidden = !(fd.stereo === 'ok' && !closer && listening); $('f-lri').style.left = (50 + fd.lrPos * 48) + '%';
  cv.style.touchAction = (fd.motion !== 'ok' && !closer) ? 'none' : 'auto';
  setT($('f-bl'), FB_LAB[fd.band]); bandNote();
  const g = fitCanvas(cv, w, H);
  if (closer) drawCloser(g, w, H, now); else drawRadar(g, w, H, r, an, res, on);
}
export function findDraw() { if (tab === 'find') findRender(performance.now()); }
const polar = (cx, cy, rr, deg) => [cx + Math.sin(deg * rad) * rr, cy - Math.cos(deg * rad) * rr];
// The polar instrument. Rings are relative level (0, -6, -12 and -18 dB from the peak), the tick ring is 360 degrees, the arc outside the
// rings shows which bearings were scanned, the curve is the smoothed level, the orange needle is the estimate and the triangle is where the phone points now.
function drawRadar(g, w, H, r, an, res, al) {
  const cx = w / 2, cy = H / 2, R = Math.min(cx, cy) - 34, R0 = R * 0.12;
  const rr = rel => R0 + (R - R0) * (cl(rel, -18, 0) + 18) / 18;
  const cmpOn = fd.cmp && fd.compass === 'ok' && fd.motion === 'ok';
  const base = cmpOn ? mod((fd.h0 === null ? curH() : fd.h0) + vecDeg(fd.off)) : 0; // scan-frame bearing + base = angle on the plot
  const P = b => mod(b + base);
  g.lineCap = 'butt'; g.lineJoin = 'round';
  // range rings and spokes
  g.lineWidth = 1; g.strokeStyle = T.dim; g.globalAlpha = 0.45;
  for (const v of [0, -6, -12, -18]) { g.beginPath(); g.arc(cx, cy, rr(v), 0, 7); g.stroke(); }
  g.globalAlpha = 0.25; g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke(); g.globalAlpha = 1;
  // unscanned sectors, hatched
  if (an && an.cov > 0) {
    let any = false; g.save(); g.beginPath();
    for (let i = 0; i < NB; i++) if (!an.have[i]) { const a0 = (P(i * BIN) - 90) * rad; g.moveTo(cx, cy); g.arc(cx, cy, R, a0, a0 + BIN * rad); g.closePath(); any = true; }
    if (any) { g.clip(); g.strokeStyle = T.dim; g.globalAlpha = 0.4; g.lineWidth = 1; g.beginPath(); for (let x = -H; x < w + H; x += 7) { g.moveTo(x, H); g.lineTo(x + H, 0); } g.stroke(); }
    g.restore();
  }
  // the smoothed curve, one closed shape (a cubic through the 72 bins; unscanned bins fall to the floor)
  if (an && an.cov > 0) {
    const radii = Array.from(an.rel, (v, i) => an.have[i] ? rr(v) : R0), pts = [];
    for (let d = 0; d < 360; d += 2) {
      const p = d / BIN - 0.5, i0 = Math.floor(p), t = p - i0, q = k => radii[(((i0 + k) % NB) + NB) % NB], p0 = q(-1), p1 = q(0), p2 = q(1), p3 = q(2);
      pts.push([d, cl(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t), R0, R)]);
    }
    g.beginPath(); pts.forEach(([d, v], i) => { const [x, y] = polar(cx, cy, v, P(d)); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath();
    g.fillStyle = T.ink; g.globalAlpha = 0.15; g.fill(); g.globalAlpha = 1; g.strokeStyle = T.ink; g.lineWidth = 1.5; g.stroke();
  }
  // uncertainty and needles
  const est = res && res.conf !== 'LOW' && !fd.scanning;
  if (est) {
    const wedge = (b, half, a) => { const c = P(b); g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, (c - half - 90) * rad, (c + half - 90) * rad); g.closePath(); g.fillStyle = T.accent; g.globalAlpha = a; g.fill(); g.globalAlpha = 1; };
    const needle = (b, a, lw, dash) => { const [x, y] = polar(cx, cy, R + 8, P(b)); g.strokeStyle = T.accent; g.globalAlpha = a; g.lineWidth = lw; g.setLineDash(dash || []); g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; };
    wedge(res.bearing, res.half, 0.32); needle(res.bearing, 1, 3);
    if (res.second) { wedge(res.second.bearing, res.second.width / 2, 0.14); needle(res.second.bearing, 0.8, 2, [5, 4]); }
  }
  g.fillStyle = T.ink; g.beginPath(); g.arc(cx, cy, 4, 0, 7); g.fill();
  // range labels on one spoke, with a backing so they stay legible over the curve
  g.font = '400 9px ' + T.mono; g.textBaseline = 'middle'; g.textAlign = 'right';
  [[0, '0 dB'], [-6, '-6'], [-12, '-12'], [-18, '-18']].forEach(([v, t]) => {
    const [x, y] = polar(cx, cy, rr(v), 135), tw = g.measureText(t).width;
    g.fillStyle = T.bg; g.globalAlpha = 0.85; g.fillRect(x - tw - 5, y - 6, tw + 4, 12); g.globalAlpha = 1; g.fillStyle = T.dim; g.fillText(t, x - 3, y + 0.5);
  });
  // tick ring: minor every 5 degrees, major every 30, labelled
  const Rt = R + 9, labs = cmpOn ? { 0: 'N', 90: 'E', 180: 'S', 270: 'W' } : { 0: 'FRONT', 90: 'RIGHT', 180: 'BEHIND', 270: 'LEFT' };
  g.strokeStyle = T.dim; g.lineWidth = 1; g.globalAlpha = 0.9;
  for (let d = 0; d < 360; d += 5) { const major = d % 30 === 0, [x0, y0] = polar(cx, cy, Rt, d), [x1, y1] = polar(cx, cy, Rt + (major ? 6 : 3), d); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); }
  g.globalAlpha = 1; g.font = '400 9px ' + T.mono; g.textAlign = 'center';
  for (let d = 0; d < 360; d += 30) {
    const t = labs[d] || String(d), [x, y] = polar(cx, cy, Rt + 17, d);
    g.fillStyle = labs[d] ? T.ink : T.dim; g.fillText(t, cl(x, g.measureText(t).width / 2 + 2, w - g.measureText(t).width / 2 - 2), y);
  }
  // coverage arc: solid where scanned, a faint track elsewhere
  g.lineWidth = 3; g.strokeStyle = T.dim; g.globalAlpha = 0.25; g.beginPath(); g.arc(cx, cy, R + 4.5, 0, 7); g.stroke(); g.globalAlpha = 1;
  g.strokeStyle = fd.scanning ? T.accent : T.ink;
  for (let i = 0; i < NB; i++) if (an ? an.have[i] : fd.cnt[i] > 0) { const a0 = (P(i * BIN) - 90) * rad; g.beginPath(); g.arc(cx, cy, R + 4.5, a0, a0 + BIN * rad + 0.01); g.stroke(); }
  // where the phone points now
  { const a = P(r) * rad, s = Math.sin(a), c = Math.cos(a), tip = R + 2, bse = R + 14, hw = 6, bx = cx + s * bse, by = cy - c * bse;
    g.fillStyle = al ? T.accent : T.ink; g.beginPath(); g.moveTo(cx + s * tip, cy - c * tip); g.lineTo(bx + c * hw, by + s * hw); g.lineTo(bx - c * hw, by - s * hw); g.closePath(); g.fill(); }
}
function drawCloser(g, w, H, now) {
  const pts = fd.series; g.font = '400 10px ' + T.mono; g.textBaseline = 'middle';
  if (pts.length < 2) { g.fillStyle = T.dim; g.textAlign = 'center'; g.fillText(listening ? 'Waiting for sound' : 'Not listening', w / 2, H / 2); return; }
  let lo = Infinity, hi = -Infinity; pts.forEach(p => { if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; });
  if (fd.ref !== null) { lo = Math.min(lo, fd.ref); hi = Math.max(hi, fd.ref); }
  const mid = (hi + lo) / 2, span = Math.max(10, hi - lo); lo = mid - span / 2 - 1; hi = mid + span / 2 + 1;
  const X = t => (t - (now - 20000)) / 20000 * w, Y = v => H - 16 - (H - 30) * (v - lo) / (hi - lo);
  g.strokeStyle = T.line; g.lineWidth = 1; for (let i = 0; i <= 4; i++) { const y = Math.round(14 + (H - 30) * i / 4) + .5; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.beginPath(); g.moveTo(X(pts[0][0]), H - 16); pts.forEach(p => g.lineTo(X(p[0]), Y(p[1]))); g.lineTo(X(pts[pts.length - 1][0]), H - 16); g.closePath(); g.fillStyle = T.ink; g.globalAlpha = 0.15; g.fill(); g.globalAlpha = 1;
  g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1]))); g.strokeStyle = T.ink; g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke();
  if (fd.ref !== null) { g.strokeStyle = T.accent; g.lineWidth = 1.5; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(0, Y(fd.ref)); g.lineTo(w, Y(fd.ref)); g.stroke(); g.setLineDash([]); g.fillStyle = T.accent; g.textAlign = 'right'; g.fillText('START', w - 4, Y(fd.ref) - 8); }
  g.fillStyle = T.dim; g.textAlign = 'left'; g.fillText('-20 s', 2, H - 6); g.textAlign = 'right'; g.fillText('now', w - 2, H - 6);
}

export function initDirection() {
  $('c-allow').onclick = async () => {
    try { const r = await window.DeviceOrientationEvent.requestPermission(); if (r === 'granted') { fd.needPerm = false; sensorsAttach(); } else { fd.motion = 'none'; fd.compass = 'none'; } }
    catch { fd.motion = 'none'; fd.compass = 'none'; }
    chkSync();
  };

  // pointer drag to simulate a turn when there is no motion sensor
  { let dx0 = null; const cv = $('f-cv');
    cv.addEventListener('pointerdown', e => { if (fd.motion === 'ok' || fd.mode === 'closer') return; dx0 = e.clientX; try { cv.setPointerCapture(e.pointerId); } catch {} });
    cv.addEventListener('pointermove', e => { if (dx0 === null) return; fd.simH = mod(fd.simH + (e.clientX - dx0) * 1.2); dx0 = e.clientX; });
    const up = () => { dx0 = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  }
  $('fcmp').onclick = () => { fd.cmp = !fd.cmp; save('findCompass', fd.cmp); chkSync(); findDraw(); };
  $('c-allow-chip').onclick = () => $('c-allow').onclick(); // still inside the tap, as iOS requires
  syncFMode = seg('fmode', fd.mode, v => fdSetMode(v));
  syncFBand = seg('fband', fd.band, v => fdSetBand(v));
  $('fd-sec').onclick = () => {
    if (fd.mode === 'closer') { setHere(); return; }
    if (fd.scanning) scanDone(); else scanStart();
  };


  if (TEST) window.__find = { // test hook: run a synthetic scan through the same bins and analysis as a real one
    synth(pts, heading) { binsReset(); fd.scanning = true; if (heading !== undefined) fd.simH = heading; pts.forEach(([h, L]) => collect(h, L)); scanDone(); return this.state(); },
    reset() { binsReset(); fd.scanning = false; },
    state() {
      const a = radarAnalyze(fd.sum, fd.cnt), r = fd.res;
      return { scanning: fd.scanning, covered: covered(), cov: a.cov, ok: a.ok, keep: fd.keep, contrast: +a.contrast.toFixed(2),
        res: r && { bearing: +r.bearing.toFixed(1), half: +r.half.toFixed(1), width: +r.width.toFixed(1), conf: r.conf, contrast: +r.contrast.toFixed(2), two: !!r.second, second: r.second && { bearing: +r.second.bearing.toFixed(1), width: +r.second.width.toFixed(1) } },
        text: { big: $('f-big').textContent, c1: $('f-c1').textContent, c2: $('f-c2').textContent, c3: $('f-c3').textContent, turn: $('f-turn').textContent, sub: $('f-sub').hidden ? '' : $('f-sub').textContent } };
    }
  };
}
