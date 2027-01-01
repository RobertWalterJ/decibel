// The Sound screen: display, tones, noise colour and shape, frequency and note entry, presets.
import { $, FMAX, FMIN, GMAX, NF, NS, T, TEST, chordName, clamp, cstr, esc, fillRange, fitCanvas, fmtHz,
  fmtHz2, load, midiHz, noteInfo, reduced, save, setT, toast } from './util.js';
import { bindFader, closeSheets, disarm, discl, makeRuler, openSheet, setSheetOpener, syncRulers, twoTap } from './widgets.js';
import { showPanel, tab } from './shell.js';
import { A, COLORS, G, WAVES, ampNoise, applyNoise, applyTone, domColour, ensureNoiseVoices, glide,
  idleMaster, mkLayer, mkNoise, noiseName, plainLayers, play, playing, pureColour, rampMaster, refTone,
  respawnNoise, retire, saveGen, saveGenNow, slotsFrom, spawnTone, stopAll, tones, voices, volGain } from './generator.js';
import { ad, adActive, adCtl, adRescale, adStop } from './adaptive.js';
import { msSync, slSchedule } from './timer.js';

const WAVE_LABEL = { sine: 'Sine', square: 'Square', triangle: 'Triangle', sawtooth: 'Sawtooth' };
const WAVE_PATH = {
  sine: 'M1 7C5 0 9 0 14 7C19 14 23 14 27 7',
  square: 'M1 11V3H7.5V11H14V3H20.5V11H27',
  triangle: 'M1 12L7.5 2L14 12L20.5 2L27 12',
  sawtooth: 'M1 12L8 2V12L15 2V12L22 2V12',
  noise: 'M1 8L3 4L5 11L7 6L9 12L11 3L13 9L15 5L17 11L19 4L21 10L23 6L25 11L27 7',
  noise_white: 'M1 7L2 3L3 11L4 4L5 12L6 2L7 10L8 5L9 12L10 3L11 9L12 4L13 11L14 2L15 10L16 5L17 12L18 3L19 9L20 4L21 11L22 2L23 10L24 5L25 11L26 4L27 8',
  noise_pink: 'M1 8L2 6L3 9L5 3L6 5L7 4L9 11L10 9L11 12L13 7L14 8L15 5L17 2L18 4L19 3L21 9L22 7L23 10L25 12L26 10L27 11',
  noise_brown: 'M1 7C4 5 5 3 8 4C11 5 12 11 15 11C18 11 18 5 21 4C23 3 25 6 27 7'
};
const glyph = w => '<svg class="gl" viewBox="0 0 28 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="' + WAVE_PATH[w] + '"/></svg>';
// The tone being edited, and what the display and keys act on: a tone slot, or 'n' for noise.
let selTone, sel;
const curL = () => sel === 'n' ? null : G.slots[sel];
export const selectNoise = () => { sel = 'n'; };
// Noise or Tone: only one of them sounds at a time.
export function makeMode(m) {
  if (m === G.mode) return;
  if (adActive() && m !== 'noise') adStop('Adaptive stopped.');
  G.mode = m; G.noise.on = m === 'noise';
  if (m === 'noise') sel = 'n'; else { if (!G.slots[selTone]) selTone = G.slots.findIndex(Boolean); sel = selTone; }
  tones().forEach(L => applyTone(L, 'level'));
  respawnNoise(); if (A) glide(A.nGain.gain, ampNoise());
  changed();
}
export function makeSync() {
  const noise = G.mode === 'noise';
  $('mseg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === G.mode)));
  $('pane-noise').hidden = !noise; $('pane-tone').hidden = noise;
  $('view-make').dataset.mode = G.mode; setT($('adjust'), noise ? 'Adjust' : 'Tones');
}

// ---- master ----
export function syncVol() { $('gvolv').textContent = G.vol + '%'; $('gvol').value = G.vol; fillRange($('gvol')); if (G.mode === 'noise') syncDisplay(); }
const chordOfTones = () => {
  const ns = tones().filter(l => !l.mute).map(l => noteInfo(l.freq)).filter(i => i.inRange).sort((a, b) => a.m - b.m || a.cents - b.cents);
  return chordName(ns.filter(i => Math.abs(i.cents) <= 25));
};
export function syncDisplay() {
  const L = curL();
  if (!L) { // noise
    const n = G.noise, auto = adCtl();
    $('dlab').textContent = 'Noise'; $('dvoice').textContent = auto ? 'Adapting' : playing ? 'Playing' : 'Ready';
    $('dfv').textContent = pureColour() ? n.color[0].toUpperCase() + n.color.slice(1) : 'Blend'; $('dhz').textContent = ''; $('dfreq').disabled = true;
    $('dfreq').setAttribute('aria-label', noiseName());
    $('dnote').hidden = true;
    $('dtune').className = 'tune'; $('dtune').textContent = auto ? 'Adaptive noise' : '';
  } else {
    const i = noteInfo(L.freq), off = i.inRange && Math.abs(i.cents) > 5, ok = i.inRange && !off, ch = chordOfTones(), nT = tones().length;
    $('dlab').textContent = ch ? 'Tones · ' + ch : nT > 1 ? 'Tone ' + (G.slots.indexOf(L) + 1) + ' of ' + nT : 'Tone';
    $('dvoice').textContent = WAVE_LABEL[L.wave] + (L.mute ? ' · Muted' : '');
    $('dfv').textContent = fmtHz2(L.freq); $('dhz').textContent = 'Hz'; $('dfreq').disabled = false;
    $('dfreq').setAttribute('aria-label', 'Frequency ' + fmtHz2(L.freq) + ' hertz. Type a value');
    $('dnote').hidden = false;
    $('dnb').textContent = i.inRange ? i.name : '--'; $('dnb').className = 'bdg' + (ok ? ' tuned' : '');
    $('dtune').className = 'tune' + (ok ? ' ok' : '');
    $('dtune').textContent = !i.inRange ? 'Out of range' : ok ? 'In tune' : cstr(i.cents) + ' cents';
    $('dnote').setAttribute('aria-label', 'Note ' + (i.inRange ? i.name + (i.alt ? ' or ' + i.alt : '') : 'none') + ', ' + $('dtune').textContent + '. Pick a note');
  }
}

// ---- tones: up to four layers, shown as chips ----
const lchips = $('lchips');
const SV_SPK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 0 1 0 6"/></svg>';
const SV_MUTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
const SV_X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
export function syncLayers() {
  const idx = []; G.slots.forEach((L, i) => { if (L) idx.push(i); });
  const had = lchips.contains(document.activeElement) ? document.activeElement : null, kind = had && had.classList[0], at = had && had.dataset.i; // rebuilding drops keyboard focus: note it and put it back
  lchips.innerHTML = idx.map(i => {
    const L = G.slots[i], info = noteInfo(L.freq), nm = info.inRange ? info.name : Math.round(L.freq) + ' Hz', on = sel === i;
    return '<div class="lchip' + (on ? ' sel' : '') + (L.mute ? ' mute' : '') + '">' +
      '<button type="button" class="lc-sel" data-i="' + i + '" aria-pressed="' + on + '" aria-label="Tone ' + (idx.indexOf(i) + 1) + ', ' + nm + ', ' + L.wave + (L.mute ? ', muted' : '') + '. Edit this tone"><b>' + esc(nm) + '</b>' + glyph(L.wave) + '<span>' + WAVE_LABEL[L.wave] + '</span></button>' +
      '<button type="button" class="lc-m" data-i="' + i + '" aria-pressed="' + L.mute + '" aria-label="' + (L.mute ? 'Unmute' : 'Mute') + ' tone ' + (idx.indexOf(i) + 1) + '">' + (L.mute ? SV_MUTE : SV_SPK) + '</button>' +
      (idx.length > 1 ? '<button type="button" class="lc-x" data-i="' + i + '" aria-label="Remove tone ' + (idx.indexOf(i) + 1) + '">' + SV_X + '</button>' : '') + '</div>';
  }).join('');
  $('kadd').disabled = idx.length >= GMAX;
  if (had) { const el = lchips.querySelector('.' + kind + '[data-i="' + at + '"]') || lchips.querySelector('.lc-sel[aria-pressed="true"]') || lchips.querySelector('.lc-sel'); if (el) el.focus({ preventScroll: true }); }
}
function createVoice(i) {
  const prev = tones().pop();
  const L = mkLayer({ wave: 'sine', freq: prev ? clamp(+(prev.freq * Math.pow(2, 7 / 12)).toFixed(2), FMIN, FMAX) : 440, level: 50 });
  G.slots[i] = L; if (playing) spawnTone(L);
}
function toggleMute(k) { const L = G.slots[k]; if (!L) return; L.mute = !L.mute; applyTone(L, 'level'); changed(); }
function removeLayer(i) {
  if (tones().length < 2) return; const L = G.slots[i]; if (!L) return;
  const v = voices.get(L.id); if (v) { retire(v); voices.delete(L.id); }
  G.slots[i] = null; if (selTone === i) selTone = G.slots.findIndex(Boolean); if (G.mode === 'tone') sel = selTone;
  changed(); toast('Tone removed');
}
const ST = Math.pow(2, 1 / 12);
let fRul;

// ---- wave keys (tones) and colour keys (noise) ----
const wk = $('wkeys');
function syncWave() {
  const L = curL(), cur = L ? L.wave : null;
  if (!wk.dataset.built) { wk.dataset.built = '1'; wk.innerHTML = WAVES.map(v => '<button type="button" class="wv" data-v="' + v + '" aria-pressed="false">' + glyph(v) + '<span>' + WAVE_LABEL[v] + '</span></button>').join(''); }
  wk.querySelectorAll('button').forEach((b, i) => { const on = b.dataset.v === cur; b.setAttribute('aria-pressed', String(on)); b.tabIndex = on || (cur === null && i === 0) ? 0 : -1; });
}
function pickWave(v) {
  const L = curL();
  if (L && v !== L.wave) { L.wave = v; applyTone(L, 'wave'); }
  changed();
}
const NC_NOTE = { white: 'Bright and hissy, with equal power per hertz.', pink: 'Softer than white noise, like steady rain.', brown: 'Deep and soft, like a distant waterfall.' };
const ncs = $('ncseg');
const NB_FADERS = [['nbw', 'mix', 'white'], ['nbp', 'mix', 'pink'], ['nbb', 'mix', 'brown'], ['nsl', 'low'], ['nsh', 'high'], ['nsw', 'width'], ['nss', 'swell']];
const nget = (k, c) => c ? G.noise.mix[c] : G.noise[k];
const nfmt = (k, v) => k === 'low' || k === 'high' ? (v > 0 ? '+' + v : String(v)) + ' dB' : k === 'swell' && v === 0 ? 'Off' : k === 'width' && v === 0 ? 'Mono' : v + '%';
export function noiseSync() { // colour keys, blend and shape faders, and the one-line notes
  const pc = pureColour();
  ncs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === pc)));
  $('ncnote').textContent = pc ? NC_NOTE[pc] : 'A blend of colours. Tap a colour to go back to one.';
  NB_FADERS.forEach(([id, k, c]) => { const el = $(id), v = nget(k, c); if (+el.value !== v) el.value = v; fillRange(el); $(id + 'v').textContent = nfmt(k, v); });
  $('shapemark').hidden = NB_FADERS.every(([, k, c]) => c || G.noise[k] === NB_DEF[k]);
  $('nsnote').textContent = adActive() ? 'Swell is off while adaptive noise uses the microphone.' : 'Low and High tilt the sound. Width goes from mono to wide. Swell is a slow rise and fall, like waves.';
}
const syncColour = noiseSync;
function noiseEdited(rescale) { // after any blend or shape change
  G.noise.color = domColour(G.noise.mix); applyNoise(A); ensureNoiseVoices(); changed();
  if (rescale) adRescale();
}
function pickColour(v) {
  if (pureColour() === v && G.noise.mix[v] === 100) return;
  G.noise.mix = { white: 0, pink: 0, brown: 0 }; G.noise.mix[v] = 100; noiseEdited(true);
}
const NB_DEF = { white: 0, pink: 100, brown: 0, low: 0, high: 0, width: 100, swell: 0 };
export const syncCtl = () => { syncWave(); syncColour(); syncRulers(); };
const nudge = f => () => { const L = curL(); if (!L) return; L.freq = clamp(+f(L.freq).toFixed(2), FMIN, FMAX); applyTone(L, 'freq'); changed(); };
function snapSel() { const L = curL(); if (!L) return; const i = noteInfo(L.freq); L.freq = clamp(+i.hz.toFixed(2), FMIN, FMAX); applyTone(L, 'freq'); changed(); }

export function changed() { if (A) { const o = G.mode === 'noise' ? 'none' : '2x'; if (A.shaper.oversample !== o) A.shaper.oversample = o; } syncDisplay(); syncCtl(); syncLayers(); makeSync(); kickGen(); saveGen(); msSync(); }
function commitFreq() {
  const L = curL(), v = parseFloat($('fin').value);
  if (L && Number.isFinite(v)) { L.freq = clamp(+v.toFixed(2), FMIN, FMAX); applyTone(L, 'freq'); changed(); }
  closeSheets();
}

// ---- note picker ----
let pk = null; // { id, oct, opener }
export const forgetPick = () => { pk = null; };
const pickBtns = () => [...$('pgrid').querySelectorAll('button')];
const byId = id => G.slots.find(l => l && l.id === id);
function drawPick() {
  const L = byId(pk.id); if (!L) return closeSheets();
  const cur = noteInfo(L.freq), here = cur.inRange && cur.oct === pk.oct ? cur.pc : -1;
  $('poct').textContent = pk.oct; $('pocm').disabled = pk.oct <= 0; $('pocp').disabled = pk.oct >= 8;
  $('pgrid').innerHTML = NS.map((nm, pc) => {
    const f = midiHz(12 * (pk.oct + 1) + pc), bad = f < FMIN || f > FMAX;
    return '<button type="button" class="key" data-pc="' + pc + '" aria-pressed="' + (pc === here) + '"' + (bad ? ' disabled' : '') + ' aria-label="' + nm + pk.oct + (NS[pc] !== NF[pc] ? ' or ' + NF[pc] + pk.oct : '') + ', ' + f.toFixed(2) + ' hertz">' + nm + '</button>';
  }).join('');
  $('pinfo').textContent = 'Octave ' + pk.oct + ' · ' + midiHz(12 * (pk.oct + 1)).toFixed(2) + ' to ' + midiHz(12 * (pk.oct + 1) + 11).toFixed(2) + ' Hz';
  $('nsnap').disabled = !cur.inRange || Math.abs(cur.cents) <= 0.5; $('nsnap').textContent = 'Snap to ' + (cur.inRange ? cur.name : 'nearest note');
}
function openPicker(opener) {
  const L = curL(); if (!L) return; const i = noteInfo(L.freq);
  pk = { id: L.id, oct: i.inRange ? i.oct : 4 };
  drawPick(); $('pick').hidden = false; setSheetOpener(opener);
  (pickBtns().find(b => b.getAttribute('aria-pressed') === 'true') || pickBtns().find(b => !b.disabled) || $('pickx')).focus();
}

// ---- presets ----
const T3 = (w, f, l) => ({ wave: w, freq: f, level: l });
const PRESETS = [
  ['1 kHz reference', [T3('sine', 1000, 50)]],
  ['A4 at 440 Hz', [T3('sine', 440, 50)]],
  ['A major (A, C♯, E)', [T3('sine', 440, 40), T3('sine', 554.37, 40), T3('sine', 659.26, 40)]],
  ['Octaves at 110, 220 and 440 Hz', [T3('sine', 110, 50), T3('sine', 220, 40), T3('sine', 440, 30)]],
  ['Beats from 440 and 443 Hz', [T3('sine', 440, 50), T3('sine', 443, 50)]],
  ['Low hum at 50, 100 and 150 Hz', [T3('sine', 50, 50), T3('sine', 100, 35), T3('sine', 150, 25)]]
];
let U = load('presets', []);
U = (Array.isArray(U) ? U : []).filter(p => p && typeof p.name === 'string' && Array.isArray(p.layers)).slice(0, 6);
const saveU = () => save('presets', U);
export function renderPresets() {
  $('gpre').innerHTML = PRESETS.map((p, i) => '<button type="button" class="key" data-b="' + i + '">' + esc(p[0]) + '</button>').join('');
  $('gusr').innerHTML = U.map((p, i) => '<div class="prow"><button type="button" class="key" data-u="' + i + '">' + esc(p.name) + '</button>' +
    '<button type="button" class="key" data-d="' + i + '" aria-label="Delete preset ' + esc(p.name) + '">&times;</button></div>').join('');
  $('gsavedg').hidden = !U.length;
  $('gsave').disabled = U.length >= 6; $('gsave').textContent = U.length >= 6 ? 'Save current (6 of 6 used)' : 'Save current';
}
function setLayers(arr) {
  if (playing) { voices.forEach(retire); voices.clear(); }
  G.slots = slotsFrom(arr); if (!G.slots.some(Boolean)) G.slots[0] = mkLayer({ freq: 440 }); selTone = G.slots.findIndex(Boolean);
  if (adActive()) adStop('Adaptive stopped.');
  G.mode = 'tone'; G.noise.on = false; sel = selTone; respawnNoise();
  if (playing) tones().forEach(spawnTone);
  disarm(); changed();
}

// ---- drawing (scope on the top half of the display, spectrum strip below) ----
let graf = 0, lastG = 0, scopePk = 0.1;
export function drawGen() {
  const c = $('gdisp'), box = c.parentElement, w = box.clientWidth, H = box.clientHeight; if (!w || H < 24) return;
  // the scope takes what the face leaves; the spectrum strip goes under it when there is room for both
  const strip = H >= 96, SC = strip ? H - Math.min(64, Math.round(H * 0.38)) : H, SMID = Math.round(SC / 2), AMP = Math.max(8, Math.min(40, SMID - 4)), live = A && playing, g = fitCanvas(c, w, H);
  if (live) { A.an.getFloatTimeDomainData(A.tbuf); A.an.getByteFrequencyData(A.fbuf); }
  let rms = 0, pk = 0;
  if (live) { const b = A.tbuf; let s = 0; for (let i = 0; i < b.length; i++) { s += b[i] * b[i]; const a = Math.abs(b[i]); if (a > pk) pk = a; } rms = Math.sqrt(s / b.length); }
  if (TEST) window.__decibelGenRms = rms;
  // waveform band
  g.strokeStyle = T.line; g.lineWidth = 1; g.beginPath(); g.moveTo(0, SMID + .5); g.lineTo(w, SMID + .5); g.stroke();
  scopePk = Math.max(0.02, pk, scopePk * 0.96);
  g.strokeStyle = T.accent; g.lineWidth = 1.5; g.lineJoin = 'round'; g.beginPath();
  if (live) {
    const b = A.tbuf; let tr = 0; for (let i = 1; i < 700; i++) if (b[i - 1] < 0 && b[i] >= 0) { tr = i; break; }
    const N = 1024; for (let i = 0; i < N; i++) { const x = i / (N - 1) * w, y = SMID - (b[tr + i] / scopePk) * AMP; i ? g.lineTo(x, y) : g.moveTo(x, y); }
  } else { g.moveTo(0, SMID + .5); g.lineTo(w, SMID + .5); }
  g.stroke();
  g.font = '400 10px ' + T.mono;
  if (!strip) return;
  // spectrum band
  const top = SC + 4, base = H - 16;
  g.strokeStyle = T.line; g.beginPath(); g.moveTo(0, SC + .5); g.lineTo(w, SC + .5); g.stroke();
  g.fillStyle = T.dim; g.textBaseline = 'alphabetic';
  [[100, '100'], [1000, '1k'], [10000, '10k']].forEach(([f, t]) => {
    const x = Math.round(w * Math.log(f / FMIN) / Math.log(FMAX / FMIN));
    g.strokeStyle = T.line; g.beginPath(); g.moveTo(x + .5, top); g.lineTo(x + .5, base); g.stroke();
    g.textAlign = 'center'; g.fillText(t, x, base + 12);
  });
  g.strokeStyle = T.line; g.beginPath(); g.moveTo(0, base + .5); g.lineTo(w, base + .5); g.stroke();
  if (live) {
    const fb = A.fbuf, nb = fb.length, ny = A.ctx.sampleRate / 2;
    g.beginPath(); g.moveTo(0, base);
    for (let x = 0; x <= w; x += 2) {
      const f0 = FMIN * Math.pow(FMAX / FMIN, x / w), f1 = FMIN * Math.pow(FMAX / FMIN, (x + 2) / w);
      const b0 = Math.min(nb - 1, Math.floor(f0 / ny * nb)), b1 = Math.min(nb - 1, Math.max(b0, Math.ceil(f1 / ny * nb)));
      let m = 0; for (let k = b0; k <= b1; k++) if (fb[k] > m) m = fb[k];
      g.lineTo(x, base - m / 255 * (base - top));
    }
    g.lineTo(w, base); g.closePath(); g.globalAlpha = .22; g.fillStyle = T.ink; g.fill(); g.globalAlpha = 1;
    g.strokeStyle = T.ink; g.lineWidth = 1; g.stroke();
  }
  const L = curL();
  if (L) { // marker for the selected tone
    const x = Math.round(w * Math.log(L.freq / FMIN) / Math.log(FMAX / FMIN));
    g.fillStyle = T.accent; g.beginPath(); g.moveTo(x - 4, base + 1); g.lineTo(x + 4, base + 1); g.lineTo(x, base - 5); g.closePath(); g.fill();
  }
}
export const genActive = () => tab === 'gen' && !document.hidden;
function genLoop(now) {
  graf = 0; if (!genActive()) return;
  if (now - lastG >= (reduced.matches ? 250 : 48)) { lastG = now; drawGen(); }
  if (playing) graf = requestAnimationFrame(genLoop);
}
export function kickGen() { if (!genActive()) return; if (playing) { if (!graf) graf = requestAnimationFrame(genLoop); } else drawGen(); }

export function initMake() {
  discl('admorebtn', 'admore', 'disc_admore');
  selTone = G.slots.findIndex(Boolean); sel = G.mode === 'noise' ? 'n' : selTone;
  $('gplay').onclick = () => { if (playing) stopAll(); else play(); };
  $('adjust').onclick = () => showPanel($(G.mode === 'noise' ? 'pane-noise' : 'pane-tone').querySelector('.panel'));
  // switching Adaptive on brings its panel up: measuring asks for a quiet room, and the state is read there
  $('gadapt').addEventListener('click', () => setTimeout(() => { if (adActive()) showPanel($('adsec')); }, 0));
  if (window.ResizeObserver) new ResizeObserver(() => { if (genActive()) drawGen(); }).observe($('gdisp').parentElement);
  $('mseg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) makeMode(b.dataset.v); });
  $('gvol').addEventListener('input', e => { G.vol = +e.target.value; syncVol(); if (playing || refTone) { glide(A.master.gain, volGain()); slSchedule(); } if (A && ad.phase === 'fixed') glide(A.nGain.gain, ampNoise()); saveGen(); });
  lchips.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const i = +b.dataset.i;
    if (b.classList.contains('lc-sel')) { selTone = i; sel = i; changed(); }
    else if (b.classList.contains('lc-m')) toggleMute(i);
    else if (b.classList.contains('lc-x')) removeLayer(i);
  });
  $('kadd').onclick = () => {
    const i = G.slots.findIndex(l => !l); if (i < 0) { toast('Four tones at most'); return; }
    createVoice(i); selTone = i; sel = i; changed();
  };
  fRul = makeRuler({
    cv: $('rf'), mode: 'log', min: FMIN, max: FMAX, fine: 1 / 1200, fast: 1 / 120, zoom: true, offText: 'Noise contains many frequencies.',
    off: () => !curL(), get: () => { const L = curL(); return L ? L.freq : 440; },
    commit: v => { const L = curL(); if (!L) return; const f = clamp(+v.toFixed(2), FMIN, FMAX); if (f === L.freq) return; L.freq = f; applyTone(L, 'freq'); changed(); },
    vtext: f => { const i = noteInfo(f); return fmtHz(f) + ' hertz' + (i.inRange ? ', ' + i.name + (Math.abs(i.cents) >= 1 ? ' ' + cstr(i.cents) + ' cents' : '') : ''); },
    key: (e, f) => {
      const sh = e.shiftKey;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') return sh ? f * ST : f + (f >= 1000 ? 10 : 1);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') return sh ? f / ST : f - (f > 1000 ? 10 : 1);
      if (e.key === 'PageUp') return f * 2; if (e.key === 'PageDown') return f / 2;
      if (e.key === 'Home') return FMIN; if (e.key === 'End') return FMAX; return null;
    },
    onZoom: z => { $('kzoom').setAttribute('aria-pressed', String(!!z)); $('kzs').textContent = z ? 'Zoom: narrow' : 'Zoom: wide'; $('kzoom').setAttribute('aria-label', z ? 'Narrow zoom, one octave. Switch to a wider range' : 'Wide zoom. Switch to a narrower range'); }
  });
  $('kzoom').onclick = () => fRul.setZoom(fRul.zoom ? 0 : 1);
  wk.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pickWave(b.dataset.v); });
  wk.addEventListener('keydown', e => { // radio-group behaviour: arrows move the selection
    const bs = [...wk.querySelectorAll('button')], n = bs.length; let i = bs.indexOf(e.target.closest('button')); if (i < 0) return;
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (d) i = (i + d + n) % n; else if (e.key === 'Home') i = 0; else if (e.key === 'End') i = n - 1; else return;
    e.preventDefault(); pickWave(bs[i].dataset.v); wk.querySelectorAll('button')[i].focus();
  });
  ncs.innerHTML = COLORS.map(c => '<button type="button" class="wv" data-v="' + c + '" aria-pressed="false">' + glyph('noise_' + c) + '<span>' + c.charAt(0).toUpperCase() + c.slice(1) + '</span></button>').join('');
  ncs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pickColour(b.dataset.v); });
  NB_FADERS.forEach(([id, k, c]) => {
    $(id).addEventListener('input', e => {
      const v = +e.target.value; if (c) G.noise.mix[c] = v; else G.noise[k] = v;
      fillRange(e.target); $(id + 'v').textContent = nfmt(k, v); noiseEdited(k !== 'swell');
    });
  });
  bindFader($('gvol'), 30);
  [['nbw', 0], ['nbp', 100], ['nbb', 0], ['nsl', 0], ['nsh', 0], ['nsw', 100], ['nss', 0]].forEach(([id, d]) => bindFader($(id), d));
  $('khalf').onclick = nudge(x => x / 2); $('kdbl').onclick = nudge(x => x * 2);
  // Tapping the note opens the note picker.
  $('dnote').onclick = () => { if (curL()) openPicker($('dnote')); };
  $('nsnap').onclick = () => { snapSel(); closeSheets(); };

  // ---- frequency entry ----
  $('dfreq').onclick = e => { const L = curL(); if (!L) return; $('fin').value = fmtHz(L.freq); openSheet('fsheet', e.currentTarget, $('fin')); $('fin').select(); };
  $('fset').onclick = commitFreq;
  $('fin').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commitFreq(); } });
  $('pgrid').addEventListener('click', e => {
    const b = e.target.closest('button[data-pc]'); if (!b || !pk) return;
    const L = byId(pk.id);
    if (L) { L.freq = clamp(+midiHz(12 * (pk.oct + 1) + +b.dataset.pc).toFixed(2), FMIN, FMAX); applyTone(L, 'freq'); changed(); }
    closeSheets();
  });
  $('pocm').onclick = () => { if (pk && pk.oct > 0) { pk.oct--; drawPick(); } };
  $('pocp').onclick = () => { if (pk && pk.oct < 8) { pk.oct++; drawPick(); } };
  $('grst').onclick = () => twoTap($('grst'), 'Reset sound', 'Tap again to reset sound', () => {
    closeSheets(false);
    if (playing) stopAll(); else if (A) rampMaster(idleMaster());
    voices.forEach(retire); voices.clear();
    G.slots = slotsFrom([{ wave: 'sine', freq: 440, level: 50 }]); G.noise = mkNoise({ on: false, color: 'white' }); G.vol = 30; G.mode = 'tone'; selTone = 0; sel = 0;
    if (A) { glide(A.nGain.gain, ampNoise()); applyNoise(A); }
    syncVol(); changed(); saveGenNow(); toast('Sound reset');
  }, 'reset the generator');
  document.querySelectorAll('.presetlink').forEach(b => { b.onclick = () => openSheet('psheet', b); });
  $('gpre').addEventListener('click', e => { const b = e.target.closest('[data-b]'); if (b) { setLayers(PRESETS[+b.dataset.b][1]); closeSheets(); } });
  $('gusr').addEventListener('click', e => {
    const d = e.target.closest('[data-d]'), u = e.target.closest('[data-u]');
    if (d) { U.splice(+d.dataset.d, 1); saveU(); renderPresets(); $('gsave').focus(); }
    else if (u) {
      const p = U[+u.dataset.u]; setLayers(p.layers);
      if (p.noise) { const c = mkNoise(p.noise); Object.assign(G.noise, { color: c.color, level: c.level, mix: c.mix, low: c.low, high: c.high, width: c.width, swell: c.swell }); if (A) { glide(A.nGain.gain, ampNoise()); applyNoise(A); } changed(); }
      closeSheets();
    }
  });
  $('gsave').onclick = () => {
    if (U.length >= 6) return;
    let i = 1; while (U.some(p => p.name === 'My sound ' + i)) i++;
    U.push({ name: 'My sound ' + i, layers: plainLayers(), noise: JSON.parse(JSON.stringify({ color: G.noise.color, mix: G.noise.mix, low: G.noise.low, high: G.noise.high, width: G.noise.width, swell: G.noise.swell })) }); saveU(); renderPresets();
  };
  if (TEST) window.__decibelGenRms = 0;
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(graf); graf = 0; } else kickGen(); });
  window.addEventListener('resize', () => { if (genActive()) drawGen(); });
}
