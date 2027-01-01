// Pitch, TUNE: the note tuner, several notes, overtones and the reference tone.
import { $, NF, NS, T, TEST, chordName, clamp, fitCanvas, load, median, reduced, save } from './util.js';
import { makeRuler, seg } from './widgets.js';
import { CAPTURE_WORKLET, MIC, micAcquire, micRelease } from './mic.js';
import { announce, showErr, tab } from './shell.js';
import { A, cancelSuspend, ensureAudio, playing, rampMaster, refTone, retire, setRefTone, suspendAfter,
  volGain } from './generator.js';
import { slSchedule } from './timer.js';
import { CHG, chordAnalyze, fitPartials, mpm, spectrum } from './dsp.js';

// ===================== Tuner =====================
// Settings. Concert pitch, names transposed for display only.
const TN_INS = ['chromatic', 'guitar', 'bass', 'ukulele', 'violin', 'viola', 'cello'];
const INSTR = { chromatic: null, guitar: [40, 45, 50, 55, 59, 64], bass: [28, 33, 38, 43], ukulele: [67, 60, 64, 69], violin: [55, 62, 69, 76], viola: [48, 55, 62, 69], cello: [36, 43, 50, 57] };
const SHIFT = { C: 0, Bb: 2, Eb: 9, F: 7 }, TRL = { C: 'C', Bb: 'B♭', Eb: 'E♭', F: 'F' };
export let A4 = Number(load('a4', 440)); A4 = Number.isFinite(A4) ? Math.min(466, Math.max(415, Math.round(A4 * 10) / 10)) : 440;
let TR = load('transpose', 'C'); if (!Object.prototype.hasOwnProperty.call(SHIFT, TR)) TR = 'C';
let INS = load('instrument', 'chromatic'); if (!TN_INS.includes(INS)) INS = 'chromatic';

const tn = {
  on: false, starting: false, mode: load('tunerMode', 'note') === 'chord' ? 'chord' : 'note', hold: false, frozen: null,
  node: null, mute: null, an: null, fb: null, loaded: null, raf: 0, ring: new Float32Array(65536), wp: 0, lastRun: 0, cLast: 0, ptLast: 0,
  lastF: 0, lastOk: 0, gone: 0, est: [], sm: null, sdBuf: [], stableSince: 0, disp: null, lastD: null, snapStable: null,
  nameKey: null, nameCand: null, nameCnt: 0, nc: null, last: 0, away: false, level: -120,
  tracks: new Map(), hist: [], sel: null, selEff: null, cres: null,
  trail: [], heldTrail: [], // cents of the current note, for a snapshot's thumbnail
  pt: null, partsOn: false, pexag: false, // partsOn: the Overtones panel can be seen pnum: false, pg: [], pin: -1
};
export const a4f = m => A4 * Math.pow(2, (m - 69) / 12);
const midiOf = f => 69 + 12 * Math.log2(f / A4);
function nmInfo(m) {
  const t = m + SHIFT[TR], pc = ((t % 12) + 12) % 12, oct = Math.floor(t / 12) - 1;
  return { pc, oct, base: NS[pc], name: NS[pc] + oct, alt: NS[pc] !== NF[pc] ? NF[pc] + oct : '' };
}
const fmtC = c => { const s = Math.abs(c).toFixed(1); return (c < 0 && s !== '0.0' ? '-' : '+') + s; };

// ---- microphone tap: an AudioWorklet hands over contiguous blocks, the ring keeps the last 65536 samples ----
const RM = 65535;
function ringPush(c) { const r = tn.ring; let w = tn.wp & RM; for (let i = 0; i < c.length; i++) { r[w] = c[i]; w = (w + 1) & RM; } tn.wp += c.length; }
const tnAvail = () => tn.node ? tn.wp : Math.floor(MIC.ctx.currentTime * MIC.ctx.sampleRate);
function tnLatest(n) {
  const out = new Float32Array(n);
  if (tn.node) { let w = (tn.wp - n) & RM; for (let i = 0; i < n; i++) { out[i] = tn.ring[w]; w = (w + 1) & RM; } }
  else { tn.an.getFloatTimeDomainData(tn.fb); out.set(tn.fb.subarray(tn.fb.length - n)); }
  return out;
}
const rmsDb = x => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return 20 * Math.log10(Math.sqrt(s / x.length) + 1e-12); };

export async function tunerStart() {
  if (tn.on || tn.starting) return;
  tn.starting = true;
  try { await micAcquire('tuner'); } catch (e) { tn.starting = false; showErr(); return; }
  const c = MIC.ctx;
  try {
    if (tn.loaded !== c) { await c.audioWorklet.addModule(CAPTURE_WORKLET); tn.loaded = c; }
    tn.node = new AudioWorkletNode(c, 'dbl-tun', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    tn.mute = c.createGain(); tn.mute.gain.value = 0; tn.node.connect(tn.mute); tn.mute.connect(c.destination);
    tn.node.port.onmessage = ev => ringPush(ev.data);
    MIC.src.connect(tn.node);
  } catch (e) { // no worklet: read the newest 32768 samples from an analyser instead
    tn.node = null; tn.an = c.createAnalyser(); tn.an.fftSize = 32768; tn.an.smoothingTimeConstant = 0; tn.fb = new Float32Array(32768); MIC.src.connect(tn.an);
  }
  tn.starting = false; tn.on = true; tn.wp = 0; tn.last = performance.now(); tn.away = false;
  tnResetNote(); tn.tracks.clear(); tn.hist = []; tn.lastRun = tnAvail(); tn.cLast = 0;
  syncTunerUI(); renderNote(null); renderChord();
  tn.raf = requestAnimationFrame(tunerLoop);
}
export function tunerStop() {
  cancelAnimationFrame(tn.raf); tn.raf = 0; tn.on = false; tn.starting = false;
  refStop();
  try { if (MIC.src) { if (tn.node) MIC.src.disconnect(tn.node); if (tn.an) MIC.src.disconnect(tn.an); } } catch {}
  try { if (tn.node) { tn.node.port.onmessage = null; tn.node.disconnect(); } if (tn.mute) tn.mute.disconnect(); } catch {}
  tn.node = null; tn.mute = null; tn.an = null;
  micRelease('tuner');
  tnResetNote(); tn.tracks.clear(); tn.hist = []; tn.cres = null; tn.hold = false; tn.frozen = null; tn.pt = null;
  renderNote(null); renderChord(); renderParts(); syncTunerUI(); tunerDraw(0);
}
function tnResetNote() {
  tn.trail = []; tn.est = []; tn.sm = null; tn.sdBuf = []; tn.stableSince = 0; tn.lastF = 0; tn.lastOk = 0; tn.disp = null; tn.snapStable = null;
  tn.nameKey = null; tn.nameCand = null; tn.nameCnt = 0; tn.nc = null;
}
export function tunerKick() { if (tab === 'tuner') tunerDraw(0); }
function tunerLoop(now) {
  tn.raf = requestAnimationFrame(tunerLoop);
  if (!tn.on) return;
  if (tab !== 'tuner' || document.hidden) { tn.away = true; return; }
  if (tn.away) { tn.away = false; tnResetNote(); tn.hist = []; tn.tracks.clear(); tn.lastRun = tnAvail(); tn.last = now; }
  const dt = clamp((now - tn.last) / 1000, 0.001, 0.1); tn.last = now;
  if (tn.mode === 'note') noteStep(now); else chordStep(now);
  partsStep(now);
  tunerDraw(dt);
}

// ---- NOTE mode ----
function tnTarget(f) {
  const x = midiOf(f), strs = INSTR[INS];
  if (!strs) { const m = Math.round(x); return { m, idx: -1, cents: (x - m) * 100 }; }
  let bi = 0, bd = Infinity;
  if (tn.pin >= 0 && tn.pin < strs.length) bi = tn.pin; else strs.forEach((m, i) => { const d = Math.abs(x - m); if (d < bd) { bd = d; bi = i; } });
  // Unpinned and well outside every string (more than 2.5 semitones away): show the plain note instead
  if (tn.pin < 0 && bd > 2.5) { const m = Math.round(x); return { m, idx: -1, cents: (x - m) * 100 }; }
  return { m: strs[bi], idx: bi, cents: (x - strs[bi]) * 100 };
}
function noteStep(now) {
  const sr = MIC.ctx.sampleRate, W = tn.lastF && tn.lastF < 80 ? 8192 : 4096, av = tnAvail();
  if (av < W || av - tn.lastRun < W / 2) return;
  tn.lastRun = av;
  const x = tnLatest(W), db = rmsDb(x); tn.level = db;
  let res = null;
  if (db > -55) { res = mpm(x, sr); if (res && (res.clarity < 0.85 || res.f < 27.5 || res.f > 4186)) res = null; }
  if (res) noteAccept(res.f, now); else noteMiss(now);
}
function noteMiss(now) {
  if (!tn.lastOk) { if (tn.lastF && now - tn.gone > 1500) tn.lastF = 0; return; }
  if (now - tn.lastOk < 600) return;
  tn.est = []; tn.sm = null; tn.sdBuf = []; tn.stableSince = 0; tn.disp = null; tn.nameCand = null; tn.nameCnt = 0; tn.gone = tn.lastOk; tn.lastOk = 0;
  if (!tn.hold) { tn.nameKey = null; renderNote(null); }
}
function noteAccept(f, now) {
  const lf = Math.log2(f);
  if (tn.sm !== null && Math.abs(1200 * (lf - tn.sm)) > 50) { tn.est = []; tn.sdBuf = []; tn.sm = null; tn.stableSince = 0; tn.trail = []; } // a new note: start over at once
  tn.est.push(lf); if (tn.est.length > 5) tn.est.shift();
  const med = median(tn.est);
  tn.sm = tn.sm === null ? med : tn.sm + 0.3 * (med - tn.sm);
  tn.sdBuf.push([now, med]); while (now - tn.sdBuf[0][0] > 500) tn.sdBuf.shift();
  let sd = NaN;
  if (tn.sdBuf.length >= 4) { const v = tn.sdBuf.map(p => p[1]), mu = v.reduce((a, b) => a + b, 0) / v.length; sd = 1200 * Math.sqrt(v.reduce((a, b) => a + (b - mu) * (b - mu), 0) / v.length); }
  if (sd < 0.5) { if (!tn.stableSince) tn.stableSince = now; } else tn.stableSince = 0;
  const stable = !!tn.stableSince && now - tn.stableSince >= 1000;
  tn.lastF = Math.pow(2, tn.sm); tn.lastOk = now;
  const t = tnTarget(tn.lastF), d = { f: tn.lastF, m: t.m, idx: t.idx, cents: t.cents, sd, stable };
  tn.trail.push(t.cents); if (tn.trail.length > 48) tn.trail.shift();
  tn.disp = d; tn.lastD = d; if (stable) tn.snapStable = d;
  if (!tn.hold) renderNote(d);
}
function setName(m) {
  if (m === null) { $('tn-l').textContent = '--'; $('tn-s').textContent = ''; $('tn-o').textContent = ''; $('tn-alt').textContent = ''; $('tn-sr').textContent = 'No note'; return; }
  const i = nmInfo(m);
  $('tn-l').textContent = i.base[0]; $('tn-s').textContent = i.base.slice(1); $('tn-o').textContent = i.oct; $('tn-alt').textContent = i.alt;
  $('tn-sr').textContent = i.base[0] + (i.base.length > 1 ? ' sharp ' : ' ') + i.oct;
  if (tab === 'tuner') announce('Note ' + $('tn-sr').textContent);
}
export function renderNote(d, force) {
  const strs = $('tn-strings');
  if (!d) {
    setName(null); $('tn-f').textContent = '--'; $('tn-c').textContent = '-- cents'; $('tn-c').className = 'tcent';
    $('tn-msg').textContent = tn.on ? 'Play a single note.' : 'Not listening';
    $('tn-stable').classList.remove('on'); $('tn-pad').setAttribute('aria-label', 'Tuner reading, no note. Press to hold');
    strs.querySelectorAll('button').forEach(b => b.classList.remove('near'));
    return;
  }
  const key = String(d.m);
  if (force || key === tn.nameKey) { if (force) { setName(d.m); tn.nameKey = key; } }
  else {
    if (key === tn.nameCand) tn.nameCnt++; else { tn.nameCand = key; tn.nameCnt = 1; }
    if (tn.nameCnt >= 3 || tn.nameKey === null && tn.nameCnt >= 2) { setName(d.m); tn.nameKey = key; }
  }
  $('tn-f').textContent = d.f.toFixed(2);
  const inTune = Math.abs(d.cents) <= 2;
  $('tn-c').textContent = fmtC(d.cents) + ' cents'; $('tn-c').className = 'tcent' + (inTune ? ' in' : '');
  $('tn-stable').classList.toggle('on', !!d.stable);
  $('tn-msg').textContent = inTune ? 'In tune' : d.cents < 0 ? 'Flat. Tune up.' : 'Sharp. Tune down.';
  strs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('near', i === d.idx));
  const i = nmInfo(d.m);
  $('tn-pad').setAttribute('aria-label', 'Tuner reading, ' + i.name + ', ' + d.f.toFixed(2) + ' hertz, ' + fmtC(d.cents) + ' cents' + (tn.hold ? '. Held. Press to resume' : '. Press to hold'));
}
function refreshNote() { // after a settings change, show the same pitch against the new names or reference
  if (tn.mode === 'note' && tn.lastF) { const t = tnTarget(tn.lastF); if (tn.disp) { tn.disp = Object.assign({}, tn.disp, { m: t.m, idx: t.idx, cents: t.cents }); if (!tn.hold) renderNote(tn.disp, true); } }
  else if (tn.mode === 'note' && !tn.disp) renderNote(null);
  renderChord(); if (tn.partsOn) { tn.ptLast = 0; } tunerDraw(0);
}
function tnToggleHold() {
  if (!tn.on || tn.mode !== 'note') return;
  if (!tn.hold) { const s = tn.snapStable || tn.disp; if (!s) return; tn.hold = true; tn.frozen = s; tn.heldTrail = tn.trail.slice(); renderNote(s, true); }
  else { tn.hold = false; tn.frozen = null; if (tn.disp) renderNote(tn.disp, true); }
  syncTunerUI();
}

// What the face shows, for the Log: the note with its cents over the last moments, or the notes heard together.
export function tunerSnap() {
  if (tn.mode === 'chord') {
    const list = shownNotes(); if (!list.length) return null;
    const names = list.map(x => nmInfo(Math.round(midiOf(Math.pow(2, x.d.lf)))).name);
    return { kind: 'tune', value: $('tc-name').textContent, sub: (names.length === 1 ? '1 note: ' : names.length + ' notes: ') + names.join(' '), spark: [], mark: null };
  }
  const d = tn.hold ? tn.frozen : tn.disp; if (!d || $('tn-l').textContent === '--') return null;
  const spark = (tn.hold ? tn.heldTrail : tn.trail).map(c => Math.round((clamp(c, -50, 50) + 50) / 100 * 255));
  return { kind: 'tune', value: nmInfo(d.m).name, sub: d.f.toFixed(2) + ' Hz · ' + fmtC(d.cents) + ' cents', spark, mark: null };
}

// strings
export function buildStrings() {
  const strs = INSTR[INS], el = $('tn-strings'); el.hidden = !strs;
  el.innerHTML = strs ? strs.map((m, i) => '<button type="button" data-i="' + i + '" aria-pressed="' + (tn.pin === i) + '" aria-label="String ' + (i + 1) + ', ' + nmInfo(m).name + '. Tap to pin as the target">' + nmInfo(m).name + '</button>').join('') : '';
}

// ---- CHORD mode ----
function shownNotes() { return [...tn.tracks.values()].filter(t => t.shown).sort((a, b) => a.d.lf - b.d.lf); }
function chordStep(now) {
  if (now - tn.cLast < 250 || tnAvail() < 16384) return;
  tn.cLast = now;
  const sr = MIC.ctx.sampleRate, x = tnLatest(16384), db = rmsDb(x); tn.level = db;
  const res = db > -55 ? chordAnalyze(x, sr) : null; tn.cres = res;
  const det = new Map();
  if (res) res.notes.forEach(n => { const key = Math.round(midiOf(n.f0)), p = det.get(key); if (!p || n.s > p.s) det.set(key, n); });
  tn.hist.push(new Set(det.keys())); if (tn.hist.length > 3) tn.hist.shift();
  for (const [key, n] of det) {
    let t = tn.tracks.get(key); if (!t) { t = { key, shown: false, miss: 0, d: null }; tn.tracks.set(key, t); }
    t.miss = 0; const lf = Math.log2(n.f0);
    t.d = Object.assign({}, n, { lf: t.d ? t.d.lf + 0.5 * (lf - t.d.lf) : lf });
  }
  for (const [key, t] of tn.tracks) {
    if (!det.has(key)) t.miss++;
    const app = tn.hist.filter(h => h.has(key)).length;
    if (!t.shown && app >= 2) t.shown = true;
    if (t.shown ? t.miss >= 2 : app === 0) tn.tracks.delete(key);
  }
  renderChord(); tn.ptLast = 0;
}
export function renderChord() {
  const list = shownNotes(), el = $('tc-chips');
  tn.selEff = list.some(t => t.key === tn.sel) ? tn.sel : list[0] ? list[0].key : null;
  const have = new Map([...el.children].map(b => [b.dataset.k, b]));
  list.forEach((t, i) => {
    const k = String(t.key); let b = have.get(k);
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.className = 'nchip'; b.dataset.k = k; b.innerHTML = '<span class="cn"></span><span class="cc c1"></span><span class="cc c2"></span><span class="cb"><i></i></span>'; }
    have.delete(k);
    const f = Math.pow(2, t.d.lf), x = midiOf(f), m = Math.round(x), cents = (x - m) * 100, info = nmInfo(m);
    b.children[0].innerHTML = info.base + '<b>' + info.oct + '</b>'; b.children[1].textContent = fmtC(cents) + ' cents'; b.children[2].textContent = f.toFixed(1) + ' Hz';
    b.children[3].firstChild.style.width = Math.round(t.d.conf * 100) + '%';
    b.setAttribute('aria-pressed', String(t.key === tn.selEff)); b.classList.toggle('fade', t.miss > 0);
    b.setAttribute('aria-label', info.name + ', ' + fmtC(cents) + ' cents, ' + f.toFixed(1) + ' hertz, confidence ' + Math.round(t.d.conf * 100) + ' percent. Show its overtones');
    if (el.children[i] !== b) el.insertBefore(b, el.children[i] || null);
  });
  have.forEach(b => b.remove());
  const nl = list.map(t => { const m = Math.round(midiOf(Math.pow(2, t.d.lf))), i = nmInfo(m); return { pc: i.pc, m, name: i.base }; });
  let nm = '--';
  if (nl.length === 1) nm = nmInfo(nl[0].m).name;
  else if (nl.length > 1) nm = chordName(nl).toUpperCase() || nl.map(n => n.name).join(' ');
  if ($('tc-name').textContent !== nm) $('tc-name').textContent = nm;
  $('tc-st').textContent = !tn.on ? 'Idle' : list.length ? list.length + (list.length === 1 ? ' note' : ' notes') : 'Listening';
}

// ---- PARTIALS ----
export function setPartsOn(on) { // called by the sheet: overtones are worked out and drawn only while they show
  if (tn.partsOn === on) return;
  tn.partsOn = on; if (on) { tn.ptLast = 0; renderParts(); }
}
function partsStep(now) {
  if (!tn.partsOn || now - tn.ptLast < 250) return;
  tn.ptLast = now;
  if (tn.mode === 'note') {
    if (tn.hold) return;
    const d = tn.disp;
    if (!d || tnAvail() < 16384) { tn.pt = null; renderParts(); return; }
    const sr = MIC.ctx.sampleRate, sp = spectrum(tnLatest(16384), sr, 32768), fit = fitPartials(sp.mag, sp.binHz, d.f, Math.min(0.45 * sr, 12000), 16, 6);
    tn.pt = fit.parts.length ? Object.assign(fit, { m: d.m }) : null;
  } else {
    const t = tn.tracks.get(tn.selEff);
    tn.pt = t && t.shown ? { f0: t.d.f0, B: t.d.B, parts: t.d.parts, m: Math.round(midiOf(t.d.f0)) } : null;
  }
  renderParts();
}
const PG_N = 10; // the graph and the table show up to the 10th harmonic
export function renderParts() {
  if (!tn.partsOn) return;
  const pt = tn.pt, body = $('tp-body'); let h = '';
  const row = (n, a, b, c, d) => '<tr><td>' + n + '</td><td' + (a === '--' ? ' class="dim"' : '') + '>' + a + '</td><td>' + b + '</td><td' + (c === '--' ? ' class="dim"' : '') + '>' + c + '</td><td' + (d === '--' ? ' class="dim"' : '') + '>' + d + '</td></tr>';
  if (!pt) {
    for (let n = 1; n <= PG_N; n++) h += row(n, '--', '--', '--', '--');
    body.innerHTML = h; $('tp-title').textContent = 'Overtones'; $('tp-sub').textContent = '';
    $('tp-b').textContent = tn.on ? (tn.mode === 'chord' ? 'Play a chord, then pick a note.' : 'Play a note to see its overtones.') : 'Play a sustained note for a clearer reading.';
    tn.pg = null; drawParts(); return;
  }
  const f0 = pt.f0, sh = pt.parts.filter(p => p.n <= PG_N), mx = Math.max(1e-12, ...sh.map(p => p.amp));
  tn.pg = { f0, parts: sh.map(p => ({ n: p.n, f: p.f, lv: 20 * Math.log10(p.amp / mx) })) };
  for (let n = 1; n <= PG_N; n++) {
    const p = tn.pg.parts.find(q => q.n === n), ideal = n * f0;
    if (!p) { h += row(n, '--', ideal.toFixed(1), '--', '--'); continue; }
    h += row(n, p.f.toFixed(1), ideal.toFixed(1), fmtC(1200 * Math.log2(p.f / ideal)), p.lv.toFixed(1));
  }
  body.innerHTML = h;
  $('tp-title').textContent = 'Overtones · ' + nmInfo(pt.m).name; $('tp-sub').textContent = f0.toFixed(2) + ' Hz';
  $('tp-b').textContent = pt.parts.length < 3 ? 'Needs 3 or more clear lines' : (pt.B < 0.00005 ? 'Lines sit on their marks' : pt.B < 0.0002 ? 'Slightly stretched' : 'Stretched, piano-like') + (tn.pnum ? ' · B ' + pt.B.toFixed(5) : '');
  drawParts();
}
// Frequency graph: x is linear in Hz from 0 to just past the 10th harmonic. Each partial is a vertical line whose height is its level against the strongest. Dashed marks sit where whole-number harmonics would be.
function drawParts() {
  if (!tn.partsOn || tab !== 'tuner') return;
  const c = $('tp-chart'), w = c.clientWidth; if (!w) return;
  const H = 176, g = fitCanvas(c, w, H), padL = 30, padR = 8, top = 36, base = H - 24, pw = w - padL - padR, pg = tn.pg, f0 = pg ? pg.f0 : 0;
  const xmax = f0 ? Math.min(10.5 * f0, 12000) : 1000, X = f => padL + pw * clamp(f / xmax, 0, 1), Y = lv => base - (base - top) * (clamp(lv, -60, 0) + 60) / 60;
  g.font = '400 10px ' + T.mono; g.lineWidth = 1; g.textBaseline = 'alphabetic';
  // level grid
  g.textAlign = 'left'; g.fillStyle = T.dim;
  for (const lv of [0, -20, -40, -60]) { const y = Math.round(Y(lv)) + .5; g.strokeStyle = T.line; g.beginPath(); g.moveTo(padL, y); g.lineTo(w - padR, y); g.stroke(); g.fillText(lv === 0 ? '0 dB' : String(lv), 0, y + 3); }
  // frequency grid in Hz, with a step that gives about five or six lines
  const raw = xmax / 6, mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].map(m => m * mag).find(v => v >= raw) || raw;
  g.textAlign = 'center';
  for (let f = step; f < xmax; f += step) {
    const x = Math.round(X(f)) + .5; g.strokeStyle = T.line; g.beginPath(); g.moveTo(x, top - 4); g.lineTo(x, base); g.stroke();
    g.fillStyle = T.dim; g.fillText(f >= 1000 ? +(f / 1000).toFixed(2) + 'k' : String(Math.round(f)), x, H - 8);
  }
  g.textAlign = 'right'; g.fillStyle = T.dim; g.fillText('Hz', w - padR, H - 8);
  g.strokeStyle = T.dim; g.beginPath(); g.moveTo(padL, base + .5); g.lineTo(w - padR, base + .5); g.stroke();
  tn.pgLines = [];
  if (!pg) { g.textAlign = 'center'; g.fillStyle = T.dim; g.fillText(tn.on ? 'Waiting for a note' : 'Not listening', padL + pw / 2, (top + base) / 2); return; }
  // dashed marks at the ideal harmonics
  g.save(); g.setLineDash([3, 3]); g.strokeStyle = T.dim; g.globalAlpha = .9;
  for (let n = 1; n <= PG_N && n * f0 <= xmax; n++) { const x = Math.round(X(n * f0)) + .5; g.beginPath(); g.moveTo(x, top - 4); g.lineTo(x, base); g.stroke(); }
  g.restore();
  for (let n = 1; n <= PG_N && n * f0 <= xmax; n++) { const x = X(n * f0); g.fillStyle = T.dim; g.beginPath(); g.moveTo(x - 3, base + 6); g.lineTo(x + 3, base + 6); g.lineTo(x, base + 1); g.closePath(); g.fill(); }
  // the measured lines; EXAGGERATE multiplies each one's drift from its ideal mark by 10
  const K = tn.pexag ? 10 : 1; let lastX = -99;
  for (const p of pg.parts) {
    const ideal = p.n * f0; if (ideal > xmax) continue;
    const x = Math.round(X(ideal + K * (p.f - ideal))) + .5, y = Y(p.lv), first = p.n === 1;
    g.strokeStyle = first ? T.accent : T.ink; g.fillStyle = g.strokeStyle; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, base); g.lineTo(x, y); g.stroke(); g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill();
    let label = '';
    if (first) label = 'Fundamental';
    else { const mi = midiOf(p.f), m = Math.round(mi); if (Math.abs(mi - m) * 100 <= 40) label = nmInfo(m).name; }
    if (label) {
      g.font = '500 10px ' + T.mono; g.fillStyle = first ? T.accent : T.ink; g.textAlign = first ? 'left' : 'center';
      if (first) g.fillText(label, clamp(x - 4, 2, w - 80), 14);
      else if (x - lastX >= 22) { g.fillText(label, x, Math.max(top - 2, y - 7)); lastX = x; }
    }
    tn.pgLines.push({ n: p.n, x, y, label });
  }
  if (tn.pexag) { g.font = '500 10px ' + T.mono; g.fillStyle = T.accent; g.textAlign = 'right'; g.fillText('Drift ×10', w - padR, 14); }
}

// ---- drawing ----
export function tunerDraw(dt) {
  if (tab !== 'tuner') return;
  if (tn.mode === 'note') drawNeedle(dt);
  if (!dt) drawParts();
}
function drawNeedle(dt) {
  const c = $('tn-needle'), w = c.clientWidth; if (!w) return;
  const H = 64, g = fitCanvas(c, w, H), d = tn.hold ? tn.frozen : tn.disp, pad = 14, X = v => pad + (v + 50) / 100 * (w - 2 * pad);
  const tgt = d ? clamp(d.cents, -50, 50) : null;
  if (tgt === null) tn.nc = null; else if (tn.nc === null || reduced.matches) tn.nc = tgt; else if (dt) tn.nc += (tgt - tn.nc) * (1 - Math.exp(-dt / 0.07));
  g.fillStyle = T.go; g.globalAlpha = 0.2; g.fillRect(X(-2), 6, X(2) - X(-2), 28); g.globalAlpha = 0.7;
  g.strokeStyle = T.go; g.lineWidth = 1; for (const v of [-2, 2]) { const x = Math.round(X(v)) + .5; g.beginPath(); g.moveTo(x, 6); g.lineTo(x, 34); g.stroke(); }
  g.globalAlpha = 1; g.strokeStyle = T.line; g.beginPath(); g.moveTo(pad, 34.5); g.lineTo(w - pad, 34.5); g.stroke();
  g.font = '500 12px ' + T.mono; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  for (let v = -50; v <= 50; v++) {
    const major = v % 10 === 0, mid = v % 5 === 0, x = Math.round(X(v)) + .5;
    g.strokeStyle = major ? T.ink : T.dim; g.globalAlpha = major ? 1 : mid ? 0.8 : 0.55;
    g.beginPath(); g.moveTo(x, 35); g.lineTo(x, 35 + (major ? 12 : mid ? 8 : 4)); g.stroke();
    if (major) { g.globalAlpha = 1; g.fillStyle = v === 0 ? T.ink : T.dim; g.fillText(v > 0 ? '+' + v : String(v), X(v), H - 4); }
  }
  g.globalAlpha = 1; g.fillStyle = T.dim; g.font = '500 14px ' + T.mono; g.textAlign = 'left'; g.fillText('♭', pad, 20); g.textAlign = 'right'; g.fillText('♯', w - pad, 20);
  const x0 = Math.round(X(0)) + .5;
  if (tn.nc === null) { g.globalAlpha = 0.35; g.strokeStyle = T.accent; g.beginPath(); g.moveTo(x0, 4); g.lineTo(x0, 47); g.stroke(); g.globalAlpha = 1; return; }
  const x = X(tn.nc);
  g.strokeStyle = T.accent; g.fillStyle = T.accent; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 6); g.lineTo(x, 47); g.stroke();
  g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 6, 0); g.lineTo(x, 8); g.closePath(); g.fill();
}
// ---- reference tone, through the generator output at the current master volume ----
function refFreq() {
  let m = null;
  if (tn.mode === 'chord') { const l = shownNotes(), t = l.find(q => q.key === tn.sel) || l[0]; if (t) m = Math.round(midiOf(Math.pow(2, t.d.lf))); }
  else if (INSTR[INS] && tn.pin >= 0) m = INSTR[INS][tn.pin];
  else { const d = (tn.hold ? tn.frozen : tn.disp) || tn.lastD; if (d) m = d.m; }
  return m === null ? A4 : a4f(m);
}
let refSeq = 0;
async function refStart() {
  const mine = ++refSeq, a = ensureAudio(); cancelSuspend();
  try { await a.ctx.resume(); } catch {}
  if (mine !== refSeq) return;
  const c = a.ctx, t = c.currentTime, osc = c.createOscillator(), g = c.createGain();
  osc.type = 'sine'; osc.frequency.value = refFreq();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25, t + 0.03);
  osc.connect(g); g.connect(a.mix); osc.start(t);
  setRefTone({ osc, g }); if (!playing) { rampMaster(volGain()); slSchedule(); }
  syncTunerUI();
}
export function refStop() {
  refSeq++; if (!refTone) { syncTunerUI(); return; }
  const v = refTone; setRefTone(null);
  if (A) { retire(v); if (!playing) { rampMaster(0); suspendAfter(() => { if (!playing && !refTone && A) A.ctx.suspend().catch(() => {}); }, 150); } }
  syncTunerUI();
}
function refUpdate() { if (refTone && A) { const t = A.ctx.currentTime; refTone.osc.frequency.cancelScheduledValues(t); refTone.osc.frequency.setTargetAtTime(refFreq(), t, 0.02); } }

// ---- settings and shell ----
function setA4(v) {
  A4 = clamp(Math.round(v * 10) / 10, 415, 466); save('a4', A4); CHG.key = ''; tn.tracks.clear(); tn.hist = [];
  syncTunerUI(); refreshNote(); refUpdate();
}
let a4Rul;
let syncTr;
let syncIn;
function setMode(v, persist) {
  if (v === 'chord' && tn.hold) { tn.hold = false; tn.frozen = null; }
  tn.mode = v; if (persist) save('tunerMode', v);
  tnResetNote(); tn.tracks.clear(); tn.hist = []; tn.cLast = 0; tn.ptLast = 0; tn.pt = null;
  renderNote(null); renderChord(); renderParts(); syncTunerUI(); refUpdate(); tunerDraw(0);
}
const syncMode = v => $('tmode').setAttribute('aria-checked', String(v === 'chord'));
export function syncTunerUI() {
  const note = tn.mode === 'note';
  $('tn-screen').hidden = !note; $('tc-screen').hidden = note; $('tc-note').hidden = note;
  $('tn-chips').classList.toggle('chord', !note); // strings and Hold belong to one note at a time
  $('tn-hold').disabled = !tn.on; $('tn-hold').setAttribute('aria-pressed', String(tn.hold));
  syncMode(tn.mode);
  const ref = 'A4 = ' + A4.toFixed(1) + ' Hz' + (TR !== 'C' ? ' · ' + TRL[TR] : '');
  $('tn-ref').textContent = ref; $('tc-ref').textContent = ref; $('a4v').textContent = A4.toFixed(1) + ' Hz';
  $('a4chips').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.v === A4)));
  syncTr(TR); syncIn(INS); a4Rul.sync();
  $('tn-pad').setAttribute('aria-pressed', String(tn.hold)); $('tn-holdt').textContent = tn.hold ? 'Held' : 'Tap to hold'; $('tn-holdcap').classList.toggle('on', tn.hold);
  $('tp-exag').setAttribute('aria-pressed', String(tn.pexag)); $('tp-num').setAttribute('aria-pressed', String(tn.pnum)); $('tp-tab').hidden = !tn.pnum;
  $('tn-refbtn').setAttribute('aria-pressed', String(!!refTone));
  $('tn-refbtn').setAttribute('aria-label', refTone ? 'Stop the reference tone' : 'Play the reference tone for the current note');
  $('tn-refbtn').textContent = refTone ? 'Stop the note' : 'Play this note';
  $('tn-strings').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(tn.pin === i)));
}

export function initTuner() {
  $('tn-pad').addEventListener('click', tnToggleHold);
  $('tn-hold').onclick = tnToggleHold;
  $('tn-pad').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tnToggleHold(); } });
  $('tn-strings').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i;
    tn.pin = tn.pin === i ? -1 : i; buildStrings(); refreshNote(); refUpdate();
  });
  $('tc-chips').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; tn.sel = +b.dataset.k; renderChord(); tn.ptLast = 0; if (tn.partsOn) partsStep(performance.now() + 1); });
  $('tn-refbtn').onclick = () => { if (refTone) refStop(); else refStart(); };
  a4Rul = makeRuler({
    cv: $('ra4'), mode: 'lin', min: 415, max: 466, span: 6, quant: 0.1, fine: 0.02, fast: 0.25, tick: { u: 0.1, maj: 10, mid: 5, lab: 10 },
    get: () => A4, commit: v => { if (Math.round(v * 10) / 10 !== A4) setA4(v); }, vtext: v => v.toFixed(1) + ' hertz',
    key: (e, v) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') return v + (e.shiftKey ? 1 : 0.1);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') return v - (e.shiftKey ? 1 : 0.1);
      if (e.key === 'PageUp') return v + 5; if (e.key === 'PageDown') return v - 5;
      if (e.key === 'Home') return 415; if (e.key === 'End') return 466; return null;
    }
  });
  $('a4chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setA4(+b.dataset.v); });
  syncTr = seg('trseg', TR, v => { TR = v; save('transpose', v); buildStrings(); syncTunerUI(); tn.nameKey = null; refreshNote(); });
  syncIn = seg(['inseg', 'inseg2'], INS, v => { INS = v; save('instrument', v); tn.pin = -1; buildStrings(); syncTunerUI(); refreshNote(); refUpdate(); });
  $('tmode').onclick = () => setMode(tn.mode === 'chord' ? 'note' : 'chord', true);
  $('tp-exag').onclick = () => { tn.pexag = !tn.pexag; syncTunerUI(); drawParts(); };
  $('tp-num').onclick = () => { tn.pnum = !tn.pnum; syncTunerUI(); renderParts(); };
  window.addEventListener('resize', () => tunerDraw(0));
  if (TEST) window.__tuner = { // test hook
    state: () => {
      const d = tn.disp;
      return {
        mode: tn.mode, on: tn.on, f: d && d.f, cents: d && d.cents, sd: d && d.sd, stable: d && d.stable, name: d ? nmInfo(d.m).name : null, idx: d ? d.idx : null, level: tn.level, a4: A4, sr: MIC.ctx && MIC.ctx.sampleRate,
        notes: shownNotes().map(t => ({ name: nmInfo(Math.round(midiOf(Math.pow(2, t.d.lf)))).name, f0: Math.pow(2, t.d.lf), cents: (midiOf(Math.pow(2, t.d.lf)) - Math.round(midiOf(Math.pow(2, t.d.lf)))) * 100, B: t.d.B, conf: t.d.conf })),
        chord: $('tc-name').textContent, pt: tn.pt && { f0: tn.pt.f0, B: tn.pt.B, n: tn.pt.parts.length }, worklet: !!tn.node,
        graph: { lines: (tn.pgLines || []).map(l => ({ n: l.n, x: Math.round(l.x), label: l.label })), exag: tn.pexag, numbers: tn.pnum, tableHidden: $('tp-tab').hidden }
      };
    }
  };
}
