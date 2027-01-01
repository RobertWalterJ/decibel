// Pitch, FIND: main pitch, spectrum, waterfall, Track peak and the source cards.
import { $, BLK, T, TEST, bandDb, cl, esc, fitCanvas, p2, setT, toast } from './util.js';
import { MIC, micRate } from './mic.js';
import { announce, showPanel, tab } from './shell.js';
import { FLOOR_MIN_HZ, PF_FFT, PF_FFT_CAD, PF_FFT_LOW, findPeaks, levelAt, localFloor, peakSlots, refine } from './dsp.js';
import { fdLock } from './direction.js';
import { CONF, cadStep, cadence, chirpStep, couldBe, steadiness } from './find-rules.js';

const PF_LOW_HZ = 300;          // below this the long FFT finds and refines the pitch
const PF_MIN_HZ = 30, PF_MAX_HZ = 20000, PF_TOP_MARGIN = 0.95; // peaks are looked for up to 20 kHz or 5% under Nyquist
const PF_TAU = 0.7;             // seconds: averaging of linear power for detection
const PF_TAU_VIEW = 0.15;       // seconds: averaging for the spectrum trace
const PF_FRAME_MS = 48;         // about 20 frames a second
const PF_FILL_MS = 700;         // wait this long for the FFT windows to fill before looking for peaks
const PF_PROM_DB = 10;          // a peak must stand this far above the local floor
export const PF_PROM_CATCH_DB = 20;    // CATCH works on single frames, so it asks for more
const PF_SEEN = 6, PF_OF = 10;  // present in 6 of the last 10 frames
export const PF_MATCH = 0.015;         // two frames are the same peak within 1.5%
const PF_HARM_MAX = 10, PF_HARM_DB = 30; // a harmonic is n <= 10 times a fundamental that is no more than 30 dB weaker
export const PF_STEADY_DRIFT = 0.003, PF_STEADY_DB = 3, PF_STEADY_MS = 3000; // under 0.3% drift and 3 dB over 3 s is steady
const PF_WF_ROWS = 300, PF_WF_MIN = -105, PF_WF_MAX = -35; // waterfall: 15 s at 20 rows a second, fixed dB colour range
const PF_SP_MIN = -120, PF_SP_MAX = -20;  // spectrum scale, relative dB
const PF_FMIN = 20;             // left edge of the log axis
// Magma colour map, 256 RGB entries (BIDS colormap by Nathaniel Smith and Stefan van der Walt, CC0).
const MAGMA_HEX = '00000401000501010601010802010902020b02020d03030f03031204041405041606051806051a07061c08071e0907200a08220b09240c09260d0a290e0b2b100b2d110c2f120d31130d34140e36150e38160f3b180f3d19103f1a10421c10441d11471e114920114b21114e22115024125325125527125829115a2a115c2c115f2d11612f116331116533106734106936106b38106c390f6e3b0f703d0f713f0f72400f74420f75440f764510774710784910784a10794c117a4e117b4f127b51127c52137c54137d56147d57157e59157e5a167e5c167f5d177f5f187f601880621980641a80651a80671b80681c816a1c816b1d816d1d816e1e81701f81721f817320817521817621817822817922827b23827c23827e24828025828125818326818426818627818827818928818b29818c29818e2a81902a81912b81932b80942c80962c80982d80992d809b2e7f9c2e7f9e2f7fa02f7fa1307ea3307ea5317ea6317da8327daa337dab337cad347cae347bb0357bb2357bb3367ab5367ab73779b83779ba3878bc3978bd3977bf3a77c03a76c23b75c43c75c53c74c73d73c83e73ca3e72cc3f71cd4071cf4070d0416fd2426fd3436ed5446dd6456cd8456cd9466bdb476adc4869de4968df4a68e04c67e24d66e34e65e44f64e55064e75263e85362e95462ea5661eb5760ec5860ed5a5fee5b5eef5d5ef05f5ef1605df2625df2645cf3655cf4675cf4695cf56b5cf66c5cf66e5cf7705cf7725cf8745cf8765cf9785df9795df97b5dfa7d5efa7f5efa815ffb835ffb8560fb8761fc8961fc8a62fc8c63fc8e64fc9065fd9266fd9467fd9668fd9869fd9a6afd9b6bfe9d6cfe9f6dfea16efea36ffea571fea772fea973feaa74feac76feae77feb078feb27afeb47bfeb67cfeb77efeb97ffebb81febd82febf84fec185fec287fec488fec68afec88cfeca8dfecc8ffecd90fecf92fed194fed395fed597fed799fed89afdda9cfddc9efddea0fde0a1fde2a3fde3a5fde5a7fde7a9fde9aafdebacfcecaefceeb0fcf0b2fcf2b4fcf4b6fcf6b8fcf7b9fcf9bbfcfbbdfcfdbf';
const MAGMA = new Uint8Array(768);
for (let i = 0; i < 768; i++) MAGMA[i] = parseInt(MAGMA_HEX.substr(i * 2, 2), 16);

export const PF = {
  on: false, raf: 0, last: 0, hold: false, away: true, an: null, lo: null, cad: null, bin: 1, binLo: 1, binCad: 1, top: PF_MAX_HZ, ny: 24000,
  db: null, dbLo: null, dbCad: null, inst: null, instLo: null, avg: null, avgLo: null, view: null, max: null,
  tracks: Array.from({ length: 10 }, () => ({ mask: 0, hz: 0, db: 0, prom: 0, seenAt: 0 })),
  hist: [], dom: null, pulses: [], watch: 0, watchProm: 20, onAt: 0, offAt: 0, high: false, listenAt: 0,
  band: null, char: '', bursts: [], frames: 0, pick: 0, catching: false, caught: null, cards: new Map(), cardsKey: null, cardT: 0,
  cols: 0, colLo: null, colHi: null, spW: 0, img: null, rows: 0, read: null, drawn: false
};

// ---- microphone ----
export function pfStart() { // part of the one shared listening state
  const c = MIC.ctx; if (!c) return;
  const mk = size => { const a = c.createAnalyser(); a.fftSize = size; a.smoothingTimeConstant = 0; MIC.src.connect(a); return a; };
  PF.an = mk(PF_FFT); PF.lo = mk(PF_FFT_LOW); PF.cad = mk(PF_FFT_CAD);
  PF.ny = micRate() / 2; PF.bin = c.sampleRate / PF_FFT; PF.binLo = c.sampleRate / PF_FFT_LOW; PF.binCad = c.sampleRate / PF_FFT_CAD;
  PF.top = Math.min(PF_MAX_HZ, PF.ny * PF_TOP_MARGIN);
  const f = n => new Float32Array(n);
  PF.db = f(PF_FFT / 2); PF.inst = f(PF_FFT / 2); PF.avg = f(PF_FFT / 2); PF.view = f(PF_FFT / 2);
  PF.dbLo = f(PF_FFT_LOW / 2); PF.instLo = f(PF_FFT_LOW / 2); PF.avgLo = f(PF_FFT_LOW / 2); PF.dbCad = f(PF_FFT_CAD / 2);
  PF.on = true; PF.hold = false; PF.caught = null; PF.catching = false; PF.pick = 0; PF.cols = 0;
  pfReset(); pfUi(); pfDraw(); if (!PF.raf) PF.raf = requestAnimationFrame(pfLoop);
}
export function pfStop() {
  cancelAnimationFrame(PF.raf); PF.raf = 0; PF.on = false; PF.catching = false; PF.hold = false;
  try { if (MIC.src) [PF.an, PF.lo, PF.cad].forEach(a => { if (a) MIC.src.disconnect(a); }); } catch {}
  PF.an = PF.lo = PF.cad = null; PF.dom = null; PF.cards.clear(); PF.cardsKey = null;
  pfUi(); pfDraw();
}
function pfReset() { // forget the past: after a start, or after the screen has been away
  PF.tracks.forEach(t => { t.mask = 0; }); PF.hist.length = 0; PF.pulses.length = 0; PF.dom = null; PF.watch = 0; PF.high = false; PF.onAt = 0; PF.offAt = 0;
  PF.band = null; PF.char = ''; PF.bursts.length = 0; PF.frames = 0; PF.cards.clear(); PF.cardsKey = null; PF.away = true; PF.last = 0; PF.cardT = 0;
  if (PF.avg) { PF.avg.fill(0); PF.avgLo.fill(0); PF.view.fill(0); }
  if (PF.max) PF.max.fill(-200);
  const c = $('pf-wf'); c.getContext('2d').clearRect(0, 0, c.width, c.height);
}
function pfLoop(now) {
  PF.raf = 0; if (!PF.on) return;
  PF.raf = requestAnimationFrame(pfLoop);
  const seen = tab === 'freq' && !document.hidden;
  if (PF.hold) return;
  if ((!seen && !PF.catching) || MIC.muted) { PF.away = true; return; }
  if (PF.away && !PF.catching) pfReset();
  if (PF.away) { PF.away = false; if (!PF.catching || !PF.listenAt) PF.listenAt = now; }
  cadStep(now); // every frame, so short beeps and gaps are not missed
  if (PF.last && now - PF.last < PF_FRAME_MS) return;
  const dt = PF.last ? Math.min(0.5, (now - PF.last) / 1000) : PF_FRAME_MS / 1000; PF.last = now;
  pfAnalyse(now, dt);
  if (seen) { pfText(now); pfPaintRow(); pfDrawSpec(); }
}
function toPower(db, out, n) { for (let k = 0; k < n; k++) { const v = db[k]; out[k] = v > -200 ? Math.pow(10, v / 10) : 0; } }
function pfAnalyse(now, dt) {
  const { db, inst, avg, view, dbLo, instLo, avgLo } = PF;
  PF.an.getFloatFrequencyData(db); PF.lo.getFloatFrequencyData(dbLo);
  const nLo = Math.min(dbLo.length, Math.ceil((PF_LOW_HZ + 2 * FLOOR_MIN_HZ) / PF.binLo) + 16);
  toPower(db, inst, inst.length); toPower(dbLo, instLo, nLo);
  // the long FFT needs 0.7 s to fill, and a running mean until the time constant takes over keeps one odd frame from looking like a peak
  const ready = now - PF.listenAt > PF_FILL_MS; PF.frames = ready ? PF.frames + 1 : 0;
  const a = Math.max(1 - Math.exp(-dt / PF_TAU), 1 / Math.max(1, PF.frames)), av = ready ? 1 - Math.exp(-dt / PF_TAU_VIEW) : 1;
  for (let k = 0; k < inst.length; k++) { avg[k] += (inst[k] - avg[k]) * a; view[k] += (inst[k] - view[k]) * av; }
  for (let k = 0; k < nLo; k++) avgLo[k] += (instLo[k] - avgLo[k]) * a;

  // tracks: which peaks have been there for long enough
  const T0 = PF.tracks; T0.forEach(t => { t.mask = (t.mask << 1) & ((1 << PF_OF) - 1); });
  const take = (n, binHz) => {
    for (let i = 0; i < n; i++) {
      const p = peakSlots[i];
      let t = T0.find(t => t.mask && !(t.mask & 1) && Math.abs(t.hz - p.hz) <= Math.max(t.hz * PF_MATCH, 2 * binHz));
      if (!t) { t = T0.find(t => !t.mask); if (!t) continue; }
      t.mask |= 1; t.hz = p.hz; t.db = p.db; t.prom = p.prom; t.seenAt = now;
    }
  };
  if (ready) take(findPeaks(avgLo, PF.binLo, PF_MIN_HZ, PF_LOW_HZ, PF_PROM_DB), PF.binLo);
  if (ready) take(findPeaks(avg, PF.bin, PF_LOW_HZ, PF.top, PF_PROM_DB), PF.bin);
  chirpStep(now, ready);

  // group harmonics under their fundamental, then keep up to three, strongest first
  const bits = m => { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; };
  const ok = T0.filter(t => bits(t.mask) >= PF_SEEN).sort((x, y) => x.hz - y.hz), groups = [];
  for (const t of ok) {
    const g = groups.find(g => { const n = Math.round(t.hz / g.hz); return n >= 2 && n <= PF_HARM_MAX && Math.abs(t.hz / g.hz - n) <= n * PF_MATCH && g.base >= t.db - PF_HARM_DB; });
    if (g) { g.harm++; if (t.db > g.db) { g.db = t.db; g.prom = t.prom; } } else groups.push({ hz: t.hz, db: t.db, base: t.db, prom: t.prom, harm: 0 });
  }
  groups.sort((x, y) => y.db - x.db); groups.length = Math.min(3, groups.length);
  let top = groups[0] || null;
  const prev = PF.dom && groups.find(g => Math.abs(g.hz - PF.dom.hz) <= PF.dom.hz * PF_MATCH);
  if (top && prev && top.db < prev.db + 3) top = prev; // do not flip between two peaks of about the same level
  if (top) {
    const low = top.hz < PF_LOW_HZ, pow = low ? instLo : inst, bin = low ? PF.binLo : PF.bin, c = Math.round(top.hz / bin), r = Math.max(2, Math.round(top.hz * PF_MATCH / bin));
    let k = c; for (let j = Math.max(2, c - r); j <= Math.min(pow.length - 3, c + r); j++) if (pow[j] > pow[k]) k = j;
    PF.hist.push({ t: now, hz: refine(pow, k) * bin, db: levelAt(pow, k), main: top.hz, on: pow[k] > localFloor(pow, k, bin) * 6 }); // this frame's reading, the averaged one, and whether it is sounding right now
    if (!PF.watch || Math.abs(top.hz - PF.watch) > PF.watch * 0.03) { PF.watch = top.hz; PF.pulses.length = 0; PF.high = false; PF.offAt = 0; }
    PF.watchProm = top.prom;
  }
  while (PF.hist.length && PF.hist[0].t < now - 6000) PF.hist.shift();
  PF.dom = top;
  spectralShape();

  if (PF.catching && findPeaks(inst, PF.bin, PF_MIN_HZ, PF.top, PF_PROM_CATCH_DB)) {
    const p = peakSlots[0];
    if (!PF.caught || p.db > PF.caught.db) { PF.caught = { hz: p.hz, db: p.db, prom: p.prom, at: new Date() }; caughtUi(); }
  }
  for (let x = 0; x < PF.cols; x++) { const v = colDb(x, inst); PF.max[x] = Math.max(v, PF.max[x] - 0.8 * dt); }
}

// Broad shape of the averaged spectrum: a hump of noise, rumble, hiss or mixed. 1/6 octave levels from 100 Hz to 16 kHz.
const SB_N = 45, sbDens = new Float32Array(SB_N), sbHz = i => 100 * Math.pow(2, i / 6);
function spectralShape() {
  const avg = PF.avg, bin = PF.bin, sum = (lo, hi) => { let s = 0; for (let k = Math.max(1, Math.ceil(lo / bin)), k1 = Math.min(avg.length - 1, Math.floor(hi / bin)); k <= k1; k++) s += avg[k]; return s; };
  let m = 0;
  for (let i = 0; i < SB_N; i++) { const lo = sbHz(i - 0.5), hi = sbHz(i + 0.5), n = Math.max(1, Math.floor(hi / bin) - Math.ceil(lo / bin) + 1); sbDens[i] = 10 * Math.log10(sum(lo, hi) / n + 1e-20); if (sbDens[i] > sbDens[m]) m = i; }
  let a = m, b = m; while (a > 0 && sbDens[a - 1] > sbDens[m] - 8) a--; while (b < SB_N - 1 && sbDens[b + 1] > sbDens[m] - 8) b++;
  // a band of noise: at most 1.5 octaves wide, with much less sound two thirds of an octave either side
  PF.band = a >= 4 && b < SB_N - 4 && b - a <= 9 && sbDens[a - 4] < sbDens[m] - 10 && sbDens[b + 4] < sbDens[m] - 10 ? { lo: sbHz(a - 0.5), hi: sbHz(b + 0.5), c: Math.sqrt(sbHz(a - 0.5) * sbHz(b + 0.5)), db: bandDb(2 * sum(sbHz(a - 0.5), sbHz(b + 0.5)) / BLK) } : null;
  const low = sum(30, 250), mid = sum(250, 2000), high = sum(2000, 16000), all = low + mid + high;
  let lg = 0, ar = 0, n = 0; for (let k = Math.ceil(500 / bin), k1 = Math.floor(12000 / bin); k <= k1; k++) { lg += Math.log(avg[k] + 1e-20); ar += avg[k]; n++; }
  const flat = ar > 0 ? Math.exp(lg / n) / (ar / n) : 0; // spectral flatness: near 1 for noise, near 0 for tones
  PF.char = bandDb(2 * all / BLK) < 30 ? 'Very quiet here' : low > high * 6.3 && low > mid ? 'Mostly low rumble' : flat > 0.2 && high * 4 > mid ? 'Broadband hiss' : 'A mixed sound';
}
function cardsStep(now, state, cad) {
  if (now - PF.cardT < 500 || now - PF.listenAt < 1500) return; PF.cardT = now; // wait for the averages to fill
  const d = PF.dom;
  const hz = PF.hist.filter(x => x.on).map(x => x.main), shifting = hz.length > 20 && (Math.max(...hz) - Math.min(...hz)) > 0.03 * hz[hz.length - 1];
  let swell = false; if (PF.band) { PF.bandDbs = (PF.bandDbs || []).filter(x => x[0] > now - 8000); PF.bandDbs.push([now, PF.band.db]); const l = PF.bandDbs.map(x => x[1]); swell = Math.max(...l) - Math.min(...l) > 4; }
  // between chirps and beeps there may be no peak at all: keep reasoning about the pitch that made them
  const f = cad && cad.type === 'chirp' ? cad.f : d ? d.hz : cad ? PF.watch : 0;
  const now3 = couldBe({ f, harm: d ? d.harm : 0, state: d ? state : '', cad, band: PF.band, char: PF.char, shifting, swell });
  const keep = now3.some(c => c.rank) ? 8000 : 2500;
  now3.forEach(c => PF.cards.set(c.id, { c, at: now }));
  PF.cards.forEach((v, id) => { if (now - v.at > keep || (now3.length && !now3.some(c => c.id === id) && now - v.at > 1500)) PF.cards.delete(id); });
  const list = [...PF.cards.values()].map(v => v.c).sort((p, q) => q.rank - p.rank || q.conf - p.conf).slice(0, 3);
  cardsUi(list, d);
}
function cardsUi(list, d) {
  const key = list.map(c => c.id + c.conf + c.title).join() + (list.length ? '' : d ? 't' : '');
  if (key === PF.cardsKey) return; PF.cardsKey = key;
  safetyUi(list.find(c => c.rank >= 2));
  $('pf-cards').innerHTML = list.map(c => '<article class="cbe' + (c.rank >= 2 ? ' warn' : '') + '" data-id="' + c.id + '"><div class="cbh"><h3>' + esc(c.title) + '</h3><span class="lab">' + CONF[c.conf] + '</span></div><p>' + esc(c.test) + '</p></article>').join('') ||
    '<p class="note">' + (d ? 'No suggestion for this pitch. Follow it with Find direction.' : PF.on ? 'Nothing to suggest yet.' : 'Suggestions appear here while listening.') + '</p>';
}

// An alarm-like match is repeated across the top of the face, where it cannot be missed. The words are the card's own.
let safetyId = null;
function safetyUi(c) {
  $('more-note').classList.toggle('alarm', !!c); // Possible sources stays reachable from Tune while there is an alarm
  const btn = $('safetybtn'), id = c ? c.id + c.rank : null;
  if (id === safetyId) return; safetyId = id; // written once per appearance, so it is announced once
  btn.hidden = !c;
  $('safety-t').textContent = c ? c.title : '';
  $('safety-p').textContent = c && c.rank >= 3 ? (c.test.match(/^.*?[.!?](?=\s|$)/) || [c.test])[0] : '';
}

// ---- words ----
const fmtKHz = (f, d = 2) => f >= 1000 ? (f / 1000).toFixed(d) + ' kHz' : Math.round(f) + ' Hz';
function pfBig(big, unit, sub, dim, msg) { // a message is never set as a numeral: the numeral shows --, the words go under it
  setT($('pf-num'), big); setT($('pf-unit'), unit); setT($('pf-sub'), sub);
  setT($('pf-msg'), msg || ''); $('pf-msg').hidden = !msg; $('pf-num').classList.toggle('dim', !!dim);
}
function pfText(now) {
  const d = PF.dom, cad = cadence(now);
  let state = '';
  if (d) {
    state = steadiness(now, cad);
    const khz = d.hz >= 999.5, num = khz ? (d.hz / 1000).toFixed(2) : state === 'Steady' ? d.hz.toFixed(1) : String(Math.round(d.hz));
    pfBig(num, khz ? 'kHz' : 'Hz', state + '  ·  ' + Math.round(d.prom) + ' dB above the background');
    announce(fmtKHz(d.hz) + ', ' + state.toLowerCase());
  } else {
    const b = PF.band;
    pfBig('--', '', cad && cad.type === 'chirp' ? 'A short chirp at ' + fmtKHz(cad.f) + ' every ' + Math.round(cad.period) + ' s' : b ? 'A band of noise from ' + fmtKHz(b.lo, 1) + ' to ' + fmtKHz(b.hi, 1) : PF.char, true, 'No single pitch stands out');
  }
  PF.read = { hz: d ? d.hz : 0, prom: d ? d.prom : 0, state, cad: cad ? cad.type : null, period: cad ? cad.period : 0, harm: d ? d.harm : 0, char: PF.char, band: PF.band && { lo: PF.band.lo, hi: PF.band.hi } };
  cardsStep(now, state, cad);
  if (PF.pick) pickText();
}

// ---- graphs: one log frequency axis from 20 Hz to Nyquist, shared by the spectrum and the waterfall ----
const xOfF = (f, w) => w * Math.log(f / PF_FMIN) / Math.log(PF.ny / PF_FMIN);
const fOfX = (x, w) => PF_FMIN * Math.pow(PF.ny / PF_FMIN, x / w);
function pfSize(w) { // map each pixel column to the FFT bins it covers
  if (w === PF.cols || !PF.on) return;
  PF.cols = w; PF.colLo = new Uint16Array(w); PF.colHi = new Uint16Array(w); PF.max = new Float32Array(w).fill(-200);
  const n = PF_FFT / 2;
  for (let x = 0; x < w; x++) {
    let a = Math.ceil(fOfX(x, w) / PF.bin), b = Math.ceil(fOfX(x + 1, w) / PF.bin) - 1;
    if (b < a) a = b = Math.round(fOfX(x + 0.5, w) / PF.bin); // at the low end one bin covers several columns
    PF.colLo[x] = cl(a, 1, n - 1); PF.colHi[x] = cl(b, 1, n - 1);
  }
  const c = $('pf-wf'); c.width = w; c.height = PF_WF_ROWS; PF.img = c.getContext('2d').createImageData(w, 1);
}
// Each column takes the MAXIMUM of its bins, so a thin high tone is not averaged away.
function colDb(x, pow) { let m = 0; for (let k = PF.colLo[x], k1 = PF.colHi[x]; k <= k1; k++) if (pow[k] > m) m = pow[k]; return m > 0 ? 10 * Math.log10(m) : -200; }
function pfPaintRow() { // shift the picture down one row and paint only the new one
  const c = $('pf-wf'); if (!PF.cols || c.width !== PF.cols) return;
  const g = c.getContext('2d'), d = PF.img.data;
  g.drawImage(c, 0, 0, PF.cols, PF_WF_ROWS - 1, 0, 1, PF.cols, PF_WF_ROWS - 1);
  for (let x = 0; x < PF.cols; x++) {
    const i = cl(Math.round((colDb(x, PF.inst) - PF_WF_MIN) / (PF_WF_MAX - PF_WF_MIN) * 255), 0, 255) * 3, o = x * 4;
    d[o] = MAGMA[i]; d[o + 1] = MAGMA[i + 1]; d[o + 2] = MAGMA[i + 2]; d[o + 3] = 255;
  }
  g.putImageData(PF.img, 0, 0);
}
const PF_TICKS = [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k'], [20000, '20k']];
function pfDrawSpec() {
  if (tab !== 'freq') return;
  const cv = $('pf-spec'), w = $('pf-plot').clientWidth, h = $('pf-plot').clientHeight; if (w <= 0 || h < 40) return;
  pfSize(w);
  const g = fitCanvas(cv, w, h), top = 16, base = h - 16, Y = v => base - (base - top) * (cl(v, PF_SP_MIN, PF_SP_MAX) - PF_SP_MIN) / (PF_SP_MAX - PF_SP_MIN);
  g.font = '400 10px ' + T.mono; g.lineWidth = 1; g.textBaseline = 'bottom'; g.textAlign = 'left';
  if (PF.ny > 16000) { // shaded: above 16 kHz phone microphones vary and often fall away
    const x = xOfF(16000, w); g.fillStyle = T.ink; g.globalAlpha = 0.14; g.fillRect(x, 0, w - x, base); g.globalAlpha = 1;
    g.fillStyle = T.dim; g.textAlign = 'right'; g.fillText('phones hear less up here', w - 1, 11);
  }
  g.textAlign = 'left'; g.fillStyle = T.dim; g.fillText('dB (relative)', 0, 11);
  for (let v = -100; v <= -40; v += 20) { const y = Math.round(Y(v)) + .5; g.strokeStyle = T.line; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillStyle = T.dim; g.fillText(v, 0, y - 1); }
  g.textBaseline = 'top';
  for (const [f, l] of PF_TICKS) {
    if (f > PF.ny) continue;
    const x = Math.round(xOfF(f, w)) + .5; g.strokeStyle = T.line; g.beginPath(); g.moveTo(x, base); g.lineTo(x, base + 3); g.stroke();
    g.fillStyle = T.dim; g.textAlign = 'center'; g.fillText(l, Math.min(w - 9, x), base + 4);
  }
  g.strokeStyle = T.line; g.beginPath(); g.moveTo(0, base + .5); g.lineTo(w, base + .5); g.stroke();
  if (!PF.cols || !PF.view) return;
  g.beginPath(); for (let x = 0; x < PF.cols; x++) { const y = Y(PF.max[x]); if (x) g.lineTo(x + .5, y); else g.moveTo(.5, y); }
  g.strokeStyle = T.dim; g.globalAlpha = 0.55; g.stroke(); g.globalAlpha = 1;
  g.beginPath(); for (let x = 0; x < PF.cols; x++) { const y = Y(colDb(x, PF.view)); if (x) g.lineTo(x + .5, y); else g.moveTo(.5, y); }
  g.strokeStyle = T.ink; g.lineWidth = 1.25; g.stroke();
  const d = PF.dom;
  if (d) { // the peak: a small orange triangle and its pitch
    const x = xOfF(d.hz, w), cx = Math.round(x), y = Math.max(top + 14, Y(Math.max(...[cx - 1, cx, cx + 1].map(i => colDb(cl(i, 0, PF.cols - 1), PF.view)))) - 3);
    g.fillStyle = T.accent; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 4, y - 7); g.lineTo(x + 4, y - 7); g.closePath(); g.fill();
    g.textBaseline = 'bottom'; g.textAlign = x > w - 36 ? 'right' : x < 36 ? 'left' : 'center'; g.fillText(fmtKHz(d.hz), x, y - 8);
  }
}
export function pfDraw() { // a full redraw, used when nothing is moving (theme, hold, stop, resize)
  if (tab !== 'freq') return;
  $('pf-top').textContent = PF.on ? fmtKHz(PF.ny, PF.ny % 1000 ? 2 : 0) + ' top' : '';
  pfDrawSpec(); pfCursor();
}

// The reading on the face, for the Log, with the spectrum reduced to 48 points and the peak marked.
export function pfSnap() {
  const r = PF.read; if (!r || !r.hz || !PF.cols || !PF.view) return null;
  const spark = [];
  for (let i = 0; i < 48; i++) {
    let m = PF_SP_MIN;
    for (let x = Math.floor(i * PF.cols / 48), end = Math.floor((i + 1) * PF.cols / 48); x < end; x++) m = Math.max(m, colDb(x, PF.view));
    spark.push(Math.round((cl(m, PF_SP_MIN, PF_SP_MAX) - PF_SP_MIN) / (PF_SP_MAX - PF_SP_MIN) * 255));
  }
  return { kind: 'find', value: $('pf-num').textContent + ' ' + $('pf-unit').textContent, sub: $('pf-sub').textContent.replace(/\s+/g, ' '), spark, mark: cl(Math.floor(xOfF(r.hz, PF.cols) / PF.cols * 48), 0, 47) };
}

// ---- tap to read a pitch from either graph ----
function pickText() {
  const x = cl(Math.round(xOfF(PF.pick, PF.cols)), 0, PF.cols - 1), v = PF.view ? colDb(x, PF.view) : -200;
  setT($('pf-picked'), 'Selected ' + fmtKHz(PF.pick) + (v > -200 ? ' · ' + Math.round(v) + ' dB' : ''));
}
function pfCursor() {
  const curs = [$('pf-cur'), $('pf-cur2')];
  if (!PF.pick || !PF.cols) { curs.forEach(c => { c.hidden = true; }); setT($('pf-picked'), 'No pitch selected'); return; }
  curs.forEach(c => { c.hidden = false; c.style.left = (xOfF(PF.pick, PF.cols) / PF.cols * 100) + '%'; }); pickText();
}

// ---- keys ----
const clock = d => p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
function caughtUi() {
  const c = PF.caught;
  $('pf-caught').hidden = !c && !PF.catching;
  setT($('pf-caught'), c ? 'Strongest peak at ' + clock(c.at) + ' was ' + fmtKHz(c.hz) + ', ' + Math.round(c.prom) + ' dB above the background.' : 'Waiting for a distinct peak.');
}
export function pfUi() {
  $('pf-hold').disabled = !PF.on; $('pf-catch').disabled = !PF.on;
  $('pf-hold').setAttribute('aria-pressed', String(PF.hold)); $('pf-catch').setAttribute('aria-pressed', String(PF.catching));
  $('pf-state').textContent = !PF.on ? 'Off' : PF.hold ? 'Held' : 'Live'; $('pf-statew').classList.toggle('on', PF.on && !PF.hold);
  caughtUi();
  if (PF.on && !PF.read) pfBig('--', 'Hz', 'Listening.', true);
  if (!PF.on) { PF.read = null; pfBig('--', 'Hz', 'Point the phone at the sound.', true); cardsUi([], null); }
}

export function initFind() {
  const tapGraph = e => {
    if (!PF.cols || !PF.view) return;
    const r = e.currentTarget.getBoundingClientRect(), x = cl(Math.round((e.clientX - r.left) / r.width * PF.cols), 0, PF.cols - 1);
    if (PF.pick && Math.abs(xOfF(PF.pick, PF.cols) - x) < 5) PF.pick = 0;
    else { // snap to the strongest column within a finger's width
      let best = x; for (let i = Math.max(0, x - 8); i <= Math.min(PF.cols - 1, x + 8); i++) if (colDb(i, PF.view) > colDb(best, PF.view) + 0.5) best = i;
      const k0 = PF.colLo[best], k1 = PF.colHi[best]; let k = k0; for (let j = k0; j <= k1; j++) if (PF.view[j] > PF.view[k]) k = j;
      PF.pick = refine(PF.view, cl(k, 1, PF.view.length - 2)) * PF.bin;
    }
    pfCursor();
  };
  $('pf-plot').addEventListener('click', tapGraph); $('pf-wfwrap').addEventListener('click', tapGraph);
  if (window.ResizeObserver) new ResizeObserver(() => pfDraw()).observe($('pf-plot'));
  $('safetybtn').onclick = () => showPanel($('src-panel'));
  $('pf-hold').onclick = () => { PF.hold = !PF.hold; if (!PF.hold) PF.last = 0; pfUi(); };
  $('pf-catch').onclick = () => { PF.catching = !PF.catching; if (PF.catching) { PF.caught = null; PF.hold = false; } pfUi(); };
  $('pf-dir').onclick = () => {
    const f = PF.pick || (PF.dom && PF.dom.hz) || (PF.caught && PF.caught.hz);
    if (!f) { toast('No pitch to follow yet'); return; }
    fdLock(f);
  };
  if (TEST) window.__pitch = { // test hook
    state: () => ({ on: PF.on, hold: PF.hold, catching: PF.catching, sr: PF.ny * 2, pick: PF.pick, read: PF.read && { ...PF.read },
      big: $('pf-num').textContent + ' ' + $('pf-unit').textContent, sub: $('pf-sub').textContent,
      cards: [...$('pf-cards').querySelectorAll('.cbe')].map(c => ({ id: c.dataset.id, conf: c.querySelector('.lab').textContent, title: c.querySelector('h3').textContent })),
      caught: PF.caught && { hz: PF.caught.hz, prom: PF.caught.prom, at: clock(PF.caught.at) }, pulses: PF.pulses.map(p => [Math.round(p.on), Math.round(p.off - p.on)]) })
  };
}
