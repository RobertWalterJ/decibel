// Level: A-weighting, the level meter and its dial, session statistics, noise dose and CSV export.
import { $, BASE, T, cl, colorFor, fitCanvas, load, offKey, offset, offsetFor, p2, reduced, save, setOffset, setT, toast } from './util.js';
import { seg } from './widgets.js';
import { MIC, micAcquire, micRelease } from './mic.js';
import { announce, showErr, syncStatus, tab, updateChip } from './shell.js';
import { bandsForget, drawSpec, pitchClear, roomReset, roomStep, shapeForget, specInit, specStep } from './bands.js';
import { E, drawEcho, echoCancel } from './echo.js';

const MIN_DB = 20, MAX_DB = 120;
const weighting = 'A'; // fixed at A-weighting; C and Z choices saved by older versions are ignored
let response = load('response', 'fast');
if (response !== 'slow') response = 'fast';

const REFS = [[30,'Whisper'],[40,'Quiet library'],[50,'Quiet office'],[60,'Conversation'],[70,'Busy restaurant'],[80,'City traffic'],[85,'Hearing risk with long exposure'],[95,'Motorcycle'],[105,'Concert'],[115,'Very loud, limit exposure']];
const describe = db => { let t = 'Near silence'; for (const [lv, s] of REFS) if (db >= lv - 5) t = s; return t; };
export let ctx, stream, src, analyser, anZ, anR, chain = [], buf, fbuf, rbuf, raf, meterHead = null;
export let level = null, fastLv = null, sumEnergy = 0, count = 0, min = Infinity, max = -Infinity, t0 = 0, elapsed = 0, peakAbs = 0;
const HB = 1400;
let hist = new Uint32Array(HB + 1), histN = 0;
export let S = [], rows = [], sec = null, dose = 0, held = false, sampPk = 0, lastSamp = 0, wall0 = Date.now();
let sessKey = null; // calibration key of the microphone this session was recorded with
const sessOff = () => offsetFor(sessKey === null ? offKey : sessKey);
const history = []; // [time, db]
let heldTrace = null, shownDb = null, numRaf = 0; // for snapshots: the trace when Hold was pressed, and the level on the dial
export let lastDb = null, peak = null, peakT = 0, lastText = 0, settleUntil = 0, gapSince = 0, lastDraw = 0;
const nd = { x: null, v: 0 }; // needle position and velocity

const unitText = () => 'dB(' + weighting + ')';
// IEC 61672 A-weighting as three biquads and a gain. The meter and adaptive noise both use it, so their dB(A) agree.
// Web Audio reads the Q of a highpass or lowpass in dB: -6.02 dB is a double pole, and -9.54 dB at 281.9 Hz is the pair of single poles at 107.7 and 737.9 Hz.
// The lowpass is a touch below -6.02 to make up for the digital filter's warping, which keeps the response within 0.5 dB of the standard up to 8 kHz.
export function aChain(c) {
  const f = (type, freq, q) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = freq; b.Q.value = q; return b; };
  const g = c.createGain(); g.gain.value = Math.pow(10, 2.0 / 20);
  return [f('highpass', 20.6, -6.02), f('highpass', 281.9, -9.54), f('lowpass', 12194, -6.5), g];
}
function buildChain() {
  chain.forEach(n => n.disconnect()); if (meterHead) { try { src.disconnect(meterHead); } catch {} } chain = [];
  chain = aChain(ctx);
  let node = src; for (const n of chain) { node.connect(n); node = n; } node.connect(analyser);
  meterHead = chain.length ? chain[0] : analyser;
  src.connect(anZ);                 // flat tap for the spectrum
  if (E.node) src.connect(E.node);  // raw tap for the echo test
  $('unit').textContent = unitText();
  level = null; fastLv = null; settleUntil = performance.now() + 400; // a new chain starts from empty filters, and the old level belongs to the old weighting
}

export async function start() {
  try { await micAcquire('meter'); } catch (e) { showErr(); return; }
  // Readings from two microphones do not belong in one average or dose.
  if (count && sessKey !== offKey) { reset(); if (!MIC.missing) toast('New microphone: session reset'); }
  sessKey = offKey;
  ctx = MIC.ctx; stream = MIC.stream; src = MIC.src;
  analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
  buf = new Float32Array(analyser.fftSize);
  anZ = ctx.createAnalyser(); anZ.fftSize = 8192; anZ.smoothingTimeConstant = 0;
  fbuf = new Float32Array(anZ.frequencyBinCount);
  anR = ctx.createAnalyser(); anR.fftSize = 2048; rbuf = new Float32Array(2048); src.connect(anR); // raw tap: spots dropouts and reads the unweighted peak
  specInit();
  buildChain();
  if (!count) wall0 = Date.now();
  t0 = performance.now() - elapsed * 1000;
  syncStatus();
  let last = performance.now(); settleUntil = last + 500; gapSince = 0;
  const tick = now => {
    const step = Math.max(0, now - last), dt = Math.min(0.25, step / 1000); last = now;
    // Time with no samples (screen off or page hidden, microphone muted, audio engine not running) is left out of the listening time and the averages.
    const away = step > 1000, dead = MIC.muted || ctx.state !== 'running';
    if (away || dead) {
      t0 += step; level = null; fastLv = null; lastSamp = 0; gapSince = 0; settleUntil = now + 400;
      if (sec) { pushRow(sec, false); sec = null; }
      if (away && count) $('paused').hidden = false;
      if (dead) { raf = requestAnimationFrame(tick); return; }
    }
    analyser.getFloatTimeDomainData(buf);
    let s = 0, pk = 0; for (let i = 0; i < buf.length; i++) { const v = buf[i]; s += v * v; const a = v < 0 ? -v : v; if (a > pk) pk = a; }
    const ms = s / buf.length;
    // A real microphone is never digitally silent. A run of near-zero raw samples after a real signal is a dropout (stream starting up, muted by the system, audio output starting), not a quiet room. Hold the reading and keep it out of the statistics, then settle again once sound returns. The raw tap is used so the weighting filters' ring-down is not mistaken for sound.
    anR.getFloatTimeDomainData(rbuf); let rpk = 0; for (let i = 0; i < rbuf.length; i++) { const a = rbuf[i] < 0 ? -rbuf[i] : rbuf[i]; if (a > rpk) rpk = a; }
    if (rpk < 1e-5 && (level === null || 10 * Math.log10(level + 1e-12) + BASE + offset > 45)) {
      if (!gapSince) gapSince = now;
      if (now - gapSince < 4000) { elapsed = (now - t0) / 1000; raf = requestAnimationFrame(tick); return; }
    } else if (gapSince) { gapSince = 0; level = null; fastLv = null; settleUntil = now + 400; }
    const a = 1 - Math.exp(-dt / (response === 'fast' ? 0.125 : 1.0));
    level = level === null ? ms : level + a * (ms - level);
    fastLv = fastLv === null ? ms : fastLv + (1 - Math.exp(-dt / 0.125)) * (ms - fastLv);
    const db = Math.max(MIN_DB, 10 * Math.log10(level + 1e-12) + BASE + offset);
    elapsed = (now - t0) / 1000;
    if (now > settleUntil) accumulate(now, db, ms, pk, rpk);
    if (!history.length || elapsed - history[history.length - 1][0] >= 0.05) history.push([elapsed, db]);
    while (history.length && history[0][0] < elapsed - 60) history.shift();
    specStep(now);
    render(db, now, dt);
    roomStep(now);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

export function stop() {
  cancelAnimationFrame(raf);
  echoCancel();
  try { if (src && meterHead) src.disconnect(meterHead); if (src && anZ) src.disconnect(anZ); if (src && anR) src.disconnect(anR); } catch {}
  chain.forEach(n => { try { n.disconnect(); } catch {} }); chain = []; meterHead = null;
  ctx = null; src = null; stream = null; level = null; fastLv = null;
  micRelease('meter');
  syncStatus();
  updateChip(null);
}

function reset() {
  sumEnergy = 0; count = 0; min = Infinity; max = -Infinity; elapsed = 0; history.length = 0; peak = null; peakAbs = 0;
  hist.fill(0); histN = 0; S = []; rows = []; sec = null; dose = 0; sampPk = 0; wall0 = Date.now(); bandsForget();
  held = false; syncHold(); syncStatus();
  t0 = performance.now(); lastSamp = 0; $('paused').hidden = true; pitchClear();
  ['min','leq','max','l10','l90','pk'].forEach(id => $(id).textContent = '--'); $('dur').textContent = '0:00';
  expoSet('expo', 'Full dose', '--'); expoSet('dose', 'Session', '--');
  if (!ctx) {
    shownDb = null; cancelAnimationFrame(numRaf);
    $('num').textContent = '--'; $('num').style.color = ''; $('ref').textContent = 'Not listening'; lastDb = null; nd.x = null; nd.v = 0;
    dialTxt = 'no reading'; setDialLabel(); $('dialw').removeAttribute('data-needle');
    drawDial();
  }
  drawTrace(); roomReset(); shapeForget(); if (tab === 'meter') drawSpec();
}

// Per-frame bookkeeping once the settle delay has passed.
function accumulate(now, db, ms, pk, raw) { // pk is the weighted peak (used to spot impulses), raw is the unweighted one that is shown
  sumEnergy += Math.pow(10, db / 10); count++; min = Math.min(min, db); max = Math.max(max, db);
  if (raw > peakAbs) peakAbs = raw;
  if (pk > sampPk) sampPk = pk;
  if (now - lastSamp >= 125) { // level samples about every 125 ms: percentiles, room analysis, dose
    const took = lastSamp ? Math.min(0.5, (now - lastSamp) / 1000) : 0.125; // the real time this sample stands for, capped
    lastSamp = now;
    const dbc = cl(db, 0, HB / 10 - 0.05), f = cl(10 * Math.log10(fastLv + 1e-12) + BASE + offset, 0, 140), p = 20 * Math.log10(sampPk + 1e-9) + BASE + offset;
    sampPk = 0; hist[Math.floor(dbc * 10)]++; histN++;
    S.push({ t: elapsed, db: dbc, f, p }); while (S.length && S[0].t < elapsed - 60) S.shift();
    if (dbc >= 80) dose += (took / 60) / safeMin(dbc) * 100; // NIOSH dosimetry threshold: levels under 80 dB(A) add nothing
  }
  const si = Math.floor(elapsed);
  if (sec && si !== sec.i) { pushRow(sec, false); sec = null; }
  if (!sec) sec = { i: si, wall: Date.now(), ms: 0, n: 0, max: -Infinity, min: Infinity, pk: 0 };
  sec.ms += ms; sec.n++; if (db > sec.max) sec.max = db; if (db < sec.min) sec.min = db; if (raw > sec.pk) sec.pk = raw;
}
const safeMin = L => 480 / Math.pow(2, (L - 85) / 3); // NIOSH 85 dB(A), 3 dB exchange rate; minutes
const dpk = a => 20 * Math.log10(a + 1e-9) + BASE + sessOff();
function pushRow(r, partial) {
  const rec = { t: new Date(r.wall).toISOString(), eq: 10 * Math.log10(r.ms / r.n + 1e-12) + BASE + sessOff(), max: r.max, min: r.min, pk: dpk(r.pk) };
  if (partial) return rec; rows.push(rec); return rec;
}
const pct = p => { if (!histN) return null; const need = p * histN; let c = 0; for (let i = 0; i <= HB; i++) { c += hist[i]; if (c >= need) return i / 10; } return HB / 10; };

// ---- dial ----
const ANG0 = 150, SWEEP = 240; // degrees, clockwise from east: gap at the bottom
const ang = v => (ANG0 + SWEEP * (cl(v, MIN_DB, MAX_DB) - MIN_DB) / (MAX_DB - MIN_DB)) * Math.PI / 180;
export function drawDial() {
  if (tab !== 'meter') return;
  const box = $('dialbox'), w = $('dialw'), c = $('dial'), W = box.clientWidth; if (W <= 0) return;
  // as large as the face allows, by width or by height; the numeral and labels scale with the radius
  const R = Math.max(86, Math.min(150, Math.floor((W - 36) / 2), Math.floor((box.clientHeight - 32) / 1.5))), cy = R + 18, H = Math.round(cy + R * 0.5 + 14), cx = W / 2;
  w.style.height = H + 'px'; w.style.setProperty('--cy', cy + 'px'); w.style.setProperty('--r', R + 'px');
  const g = fitCanvas(c, W, H);
  const shown = nd.x === null ? -Infinity : nd.x, ra = R - 6;
  const arc = (r, lo, hi) => { g.beginPath(); g.arc(cx, cy, r, ang(lo), ang(hi)); g.stroke(); };
  // the track, lit up to the needle; the stop zone from 85 is a thin ring outside it
  g.lineCap = 'round'; g.lineWidth = 10;
  g.strokeStyle = T.line; arc(ra, MIN_DB, MAX_DB);
  if (shown > MIN_DB) { g.strokeStyle = shown >= 85 ? T.stop : T.ink; arc(ra, MIN_DB, Math.min(MAX_DB, shown)); }
  g.lineWidth = 2; g.strokeStyle = T.stop; g.globalAlpha = 0.8; arc(R + 4, 85, MAX_DB); g.globalAlpha = 1;
  // ticks every 10 dB, labels every 20
  g.lineCap = 'butt'; g.strokeStyle = T.dim; g.fillStyle = T.dim; g.font = '400 12px ' + T.mono; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 1;
  for (let v = MIN_DB; v <= MAX_DB; v += 10) {
    const a = ang(v), c0 = Math.cos(a), s0 = Math.sin(a), major = v % 20 === 0, r1 = R - 15, r2 = R - (major ? 23 : 19);
    g.beginPath(); g.moveTo(cx + c0 * r1, cy + s0 * r1); g.lineTo(cx + c0 * r2, cy + s0 * r2); g.stroke();
    if (major && (R >= 104 || v % 40 === 20)) g.fillText(v, cx + c0 * (R - 36), cy + s0 * (R - 36));
  }
  // session max: small hollow marker outside the arc
  if (count && max > -Infinity) { const a = ang(max); g.strokeStyle = T.ink; g.lineWidth = 1.5; g.beginPath(); g.arc(cx + Math.cos(a) * (R + 13), cy + Math.sin(a) * (R + 13), 3.5, 0, 7); g.stroke(); }
  // peak hold tick
  if (peak !== null) { const a = ang(peak); g.strokeStyle = T.accent; g.lineWidth = 2; g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12)); g.lineTo(cx + Math.cos(a) * (R + 1), cy + Math.sin(a) * (R + 1)); g.stroke(); }
  // needle
  if (nd.x !== null) {
    const a = ang(nd.x), c0 = Math.cos(a), s0 = Math.sin(a);
    g.strokeStyle = T.accent; g.fillStyle = T.accent; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + c0 * (R - 24), cy + s0 * (R - 24)); g.lineTo(cx + c0 * (R + 7), cy + s0 * (R + 7)); g.stroke();
    g.beginPath(); g.arc(cx + c0 * (R + 7), cy + s0 * (R + 7), 4, 0, 7); g.fill();
  }
}

function render(db, now, dt) {
  lastDb = db;
  if (held) return;
  // Needle: critically damped spring, about 150 ms (fast) or 600 ms (slow).
  if (nd.x === null || reduced.matches) { nd.x = db; nd.v = 0; }
  else {
    const w = 1 / (response === 'fast' ? 0.15 : 0.6), h = Math.min(dt, 0.1) / 4;
    for (let i = 0; i < 4; i++) { nd.v += (w * w * (db - nd.x) - 2 * w * nd.v) * h; nd.x += nd.v * h; }
  }
  if (peak === null || db >= peak) { peak = db; peakT = now; } else if (now - peakT > 2000) peak = Math.max(db, peak - 20 * dt);
  if (!document.hidden && now - lastDraw >= 48) { lastDraw = now; drawDial(); drawTrace(); } // about 20 frames a second is plenty, and saves battery
  if (now - lastText > 200) {
    lastText = now; updateChip(db);
    showNum(db);
    $('num').style.color = colorFor(db);
    $('ref').textContent = describe(db); if (tab === 'meter') announce(db.toFixed(0) + ' ' + unitText() + ', ' + describe(db));
    $('dialw').setAttribute('data-needle', nd.x.toFixed(1));
    dialTxt = db.toFixed(0) + ' ' + unitText() + ', ' + describe(db); setDialLabel();
    if (count) {
      $('min').textContent = min.toFixed(0);
      $('max').textContent = max.toFixed(0);
      $('leq').textContent = (10 * Math.log10(sumEnergy / count)).toFixed(0);
      const l10 = pct(0.9), l90 = pct(0.1);
      $('l10').textContent = l10 === null ? '--' : l10.toFixed(0); $('l90').textContent = l90 === null ? '--' : l90.toFixed(0);
      $('pk').textContent = peakAbs > 0 ? dpk(peakAbs).toFixed(0) : '--';
    }
    const m = Math.floor(elapsed / 60), s = Math.floor(elapsed % 60);
    $('dur').textContent = m + ':' + String(s).padStart(2, '0');
    exposureText();
  }
}

// A jump of 2 dB or more counts across in 120 ms, well inside the 200 ms between readings, so no change is held back.
function showNum(db) {
  const el = $('num'), from = Number(el.textContent);
  cancelAnimationFrame(numRaf); shownDb = db;
  if (reduced.matches || el.textContent === '--' || Math.abs(db - from) < 2) { el.textContent = db.toFixed(0); return; }
  const t0 = performance.now(), step = now => {
    const k = Math.min(1, Math.max(0, now - t0) / 120);
    el.textContent = (from + (db - from) * k).toFixed(0);
    if (k < 1) numRaf = requestAnimationFrame(step);
  };
  numRaf = requestAnimationFrame(step);
}
// The reading on the dial, for the Log, with the last minute's trace as 48 points on the same 30 to 110 scale as the graph.
export function levelSnap() {
  if (shownDb === null) return null;
  const t = held && heldTrace ? heldTrace : history, spark = [];
  for (let i = 0; i < 48 && t.length > 1; i++) spark.push(Math.round((cl(t[Math.round(i / 47 * (t.length - 1))][1], 30, 110) - 30) / 80 * 255));
  return { value: shownDb.toFixed(0) + ' ' + unitText(), sub: describe(shownDb), spark, mark: null, mic: sessKey };
}

function fmtDur(min) {
  if (min >= 480) return '8 h+';
  if (min < 59.5 / 60) return Math.max(1, Math.round(min * 60)) + ' s';
  const t = Math.round(min), h = Math.floor(t / 60); // round once, so it never reads 1 h 60 m
  if (t >= 480) return '8 h+';
  return h ? h + ' h ' + (t - h * 60) + ' m' : t + ' m';
}
const expoSet = (id, label, value) => { $(id).innerHTML = label + ' <b>' + value + '</b>'; };
function exposureText() {
  const cut = elapsed - 60, win = S.filter(x => x.t >= cut);
  if (!win.length) { expoSet('expo', 'Full dose', '--'); expoSet('dose', 'Session', dose.toFixed(1) + '%'); return; }
  const leq = 10 * Math.log10(win.reduce((a, x) => a + Math.pow(10, x.db / 10), 0) / win.length);
  expoSet('expo', 'Full dose', fmtDur(safeMin(leq)));
  expoSet('dose', 'Session', (dose < 10 ? dose.toFixed(1) : Math.round(dose)) + '%');
}

export function drawTrace() {
  if (tab !== 'meter') return;
  const c = $('trace'), w = c.parentElement.clientWidth - 24, h = 160;
  if (w <= 0) return;
  const g = fitCanvas(c, w, h);
  const lo = 30, hi = 110, padL = 28;
  const y = v => h - 4 - (h - 8) * (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo);
  g.font = '400 12px ' + T.mono; g.fillStyle = T.dim; g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineWidth = 1;
  for (const v of [40, 60, 85, 100]) {
    const stop = v === 85, yy = Math.round(y(v)) + .5;
    g.setLineDash(stop ? [4, 4] : []);
    g.strokeStyle = stop ? T.stop : T.line; g.globalAlpha = 1;
    g.beginPath(); g.moveTo(padL, yy); g.lineTo(w, yy); g.stroke();
    g.fillText(v, 0, yy);
  }
  g.setLineDash([]);
  if (!history.length) return;
  const tEnd = history[history.length - 1][0], x = t => padL + (w - padL) * (1 - (tEnd - t) / 60);
  g.beginPath(); g.moveTo(x(history[0][0]), h);
  history.forEach(([t, v]) => g.lineTo(x(t), y(v)));
  g.lineTo(x(tEnd), h); g.closePath();
  g.fillStyle = T.ink; g.globalAlpha = .12; g.fill(); g.globalAlpha = 1;
  g.beginPath(); history.forEach(([t, v], i) => i ? g.lineTo(x(t), y(v)) : g.moveTo(x(t), y(v)));
  g.strokeStyle = T.ink; g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke();
}

// ---- hold and export ----
let dialTxt = 'no reading';
function setDialLabel() { $('dialw').setAttribute('aria-label', 'Sound level, ' + dialTxt + (held ? '. Held. Press to resume' : '. Press to hold')); }
export function syncHold() {
  $('dialw').setAttribute('aria-pressed', String(held)); $('lv-hold').setAttribute('aria-pressed', String(held)); setDialLabel();
  $('holdt').textContent = held ? 'Held' : 'Tap to hold'; $('holdcap').classList.toggle('on', held);
}
function setHold(on) {
  held = on; heldTrace = on ? history.slice() : null; syncHold(); syncStatus();
  if (!on && lastDb !== null) { lastDraw = 0; render(lastDb, performance.now(), 0.016); }
}
const toggleHold = () => { if (ctx) setHold(!held); };
function buildCsv() {
  const L = weighting, all = rows.slice(); if (sec && sec.n) all.push(pushRow(sec, true));
  const f1 = v => Number.isFinite(v) ? v.toFixed(1) : '';
  const leq = count ? 10 * Math.log10(sumEnergy / count) : NaN, l10 = pct(0.9), l90 = pct(0.1);
  const sum = [
    ['Decibel session'], ['Started', new Date(wall0).toISOString()], ['Weighting', L], ['Response', response], ['Calibration offset dB', sessOff()],
    ['Duration s', Math.round(elapsed)], ['Leq dB(' + L + ')', f1(leq)], ['Min dB(' + L + ')', f1(min)], ['Max dB(' + L + ')', f1(max)],
    ['L10 dB(' + L + ')', f1(l10 === null ? NaN : l10)], ['L90 dB(' + L + ')', f1(l90 === null ? NaN : l90)], ['Peak unweighted dB', peakAbs > 0 ? f1(dpk(peakAbs)) : ''],
    ['Dose % NIOSH', L === 'A' ? dose.toFixed(2) : 'n/a (A-weighting only)']
  ];
  const lines = sum.map(r => r.join(','));
  lines.push('', ['time_iso', 'L' + L + 'eq_1s_dB', 'max_1s_dB', 'min_1s_dB', 'peak_1s_unweighted_dB'].join(','));
  all.forEach(r => lines.push([r.t, f1(r.eq), f1(r.max), f1(r.min), f1(r.pk)].join(',')));
  return lines.join('\r\n') + '\r\n';
}
let syncR;
function setResponse(v, fromSheet) { response = v; save('response', v); if (!fromSheet) syncR(v); }
export const showCal = () => {
  $('calv').textContent = (offset > 0 ? '+' : '') + offset;
  setT($('calfor'), 'Saved for: ' + (offKey === 'default' ? 'Phone default' : offKey));
};

export function initMeter() {
  $('dialw').addEventListener('click', toggleHold);
  $('dialw').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleHold(); } });
  $('lv-hold').onclick = toggleHold;
  // the dial follows the room the face leaves for it (banners, rotation, type size)
  if (window.ResizeObserver) new ResizeObserver(() => drawDial()).observe($('dialbox'));
  $('export').onclick = $('export2').onclick = () => {
    if (!count) { toast('Nothing to export yet'); return; }
    const d = new Date(), name = 'decibel-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.csv';
    const url = URL.createObjectURL(new Blob([buildCsv()], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000); toast('Saved ' + name);
  };
  syncR = seg('rseg', response, v => setResponse(v, true));
  $('calm').onclick = () => { setOffset(offset - 1); showCal(); };
  $('calp').onclick = () => { setOffset(offset + 1); showCal(); };
  showCal();
  $('unit').textContent = unitText();

  $('reset').onclick = reset;
}
