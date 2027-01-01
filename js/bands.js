// Level, "What's in this sound": octave bands, the strongest pitch and a plain description.
import { $, BLK, T, bandDb, cl, fitCanvas, fmtPitch, noteInfo, pctl, setT } from './util.js';
import { listening, tab } from './shell.js';
import { S, anZ, ctx, elapsed, fbuf, held } from './meter.js';
import { drawEcho } from './echo.js';
import { findPeak } from './dsp.js';
import { findFeed } from './direction.js';

// ===================== Meter: what is in this sound =====================
export function drawView() { if (tab !== 'meter') return; drawSpec(); drawEcho(); }

// ---- spectrum: octave bands from an unweighted 8192-point FFT tap ----
const FC = [62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000], BL = ['63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
let NBAND = FC.length, peakHi = 20000; // the 16 kHz band needs a sample rate of 40 kHz or more
let pitchSeen = 0, pitchAt = 0;
export function pitchClear() { pitchSeen = 0; $('pitch').hidden = true; }
function pitchStep(now, pk) { // shown once a peak has held for 0.3 s, and kept for 1.5 s after it goes
  if (held) return;
  if (pk && pk.db > 25) {
    if (!pitchSeen) pitchSeen = now; pitchAt = now;
    if (now - pitchSeen >= 300) { setT($('pitch'), 'Strongest pitch: ' + fmtPitch(pk.hz) + '. What is it?'); $('pitch').hidden = false; }
  } else if (now - pitchAt > 1500) pitchClear();
}
export let bandP = null, sp = null, kLo = [], kHi = [], binHz = 1, lastSpec = 0, lastSnap = 0, bandHist = [], dom = null, humScore = 0, tonalScore = 0;
export const bandsForget = () => { bandHist = []; humScore = 0; tonalScore = 0; };
export function specInit() {
  const sr = ctx.sampleRate; binHz = sr / anZ.fftSize;
  NBAND = sr / 2 >= 20000 ? FC.length : FC.length - 1; peakHi = Math.min(20000, sr / 2 - 500); buildBands();
  kLo = FC.slice(0, NBAND).map(f => Math.ceil(f / Math.SQRT2 / binHz)); kHi = FC.slice(0, NBAND).map(f => Math.min(anZ.frequencyBinCount, Math.ceil(f * Math.SQRT2 / binHz)));
  bandP = null; sp = new Float32Array(anZ.frequencyBinCount); lastSpec = 0; dom = null;
}
export function specStep(now) {
  if (now - lastSpec < 66) return;
  const dts = lastSpec ? Math.min(0.5, (now - lastSpec) / 1000) : 0.066; lastSpec = now;
  anZ.getFloatFrequencyData(fbuf);
  const top = Math.min(fbuf.length, Math.max(kHi[NBAND - 1], Math.ceil(peakHi / binHz)) + 4), a2 = 1 - Math.exp(-dts / 0.4), a1 = 1 - Math.exp(-dts);
  for (let k = 1; k < top; k++) { const v = fbuf[k], pw = v > -200 ? Math.pow(10, v / 10) : 0; sp[k] += (pw - sp[k]) * a2; }
  const inst = kLo.map((_, b) => { let t = 0; for (let k = kLo[b]; k < kHi[b]; k++) { const v = fbuf[k]; if (v > -200) t += Math.pow(10, v / 10); } return 2 * t / BLK; });
  if (!bandP) bandP = inst.slice(); else for (let b = 0; b < NBAND; b++) bandP[b] += (inst[b] - bandP[b]) * a1;
  if (now - lastSnap >= 500) { lastSnap = now; bandHist.push({ t: elapsed, P: bandP.slice() }); while (bandHist.length && bandHist[0].t < elapsed - 30) bandHist.shift(); }
  // the strongest clear pitch above 40 Hz, up to the top of hearing
  const pk = findPeak(sp, binHz, 40, peakHi);
  const tot = bandDb(bandP.reduce((x, y) => x + y, 0)), tonal = !!pk && pk.db >= tot - 10; // tonal: the peak carries a real share of the sound
  let hum = 0; if (tonal) for (const h of [60, 120, 180]) if (Math.abs(pk.hz - h) <= 2) hum = 60;
  dom = tot > 30 ? { f: pk ? pk.hz : 0, tonal, hum } : null;
  pitchStep(now, pk);
  humScore += ((hum ? 1 : 0) - humScore) * (1 - Math.exp(-dts / 3)); tonalScore += (((dom && tonal) ? 1 : 0) - tonalScore) * (1 - Math.exp(-dts / 3));
  findFeed();
  if (!held && tab === 'meter') drawSpec();
}
const BN = ['Rumble', 'Hum', 'Bass', 'Voice', 'Speech', 'Clarity', 'Presence', 'Hiss', 'Whine'];
const BS = ['Deep', 'Hum', 'Bass', 'Voice', 'Talk', 'Crisp', 'Sharp', 'Hiss', 'Whine']; // under the bars: five letters at most, so the type stays at 10 px
const BHZ = ['63 Hz', '125 Hz', '250 Hz', '500 Hz', '1 kHz', '2 kHz', '4 kHz', '8 kHz', '16 kHz'];
const BD = [
  'Traffic, fans, footsteps and subwoofers can produce a low rumble. A 60 Hz mains hum falls in this band. Some phones understate these low frequencies.',
  'Listen for a low buzz from fridges, pumps or transformers. A 120 Hz hum falls in this band.',
  'Engine and motor tone, low male voices, and room boom. Walls and windows let this through more easily than higher sounds.',
  'Voices and appliances can both be strong here. A changing level alone cannot identify the source.',
  'Speech, TV and radio often stand out here. Many everyday sounds include this range.',
  'Consonants that make speech understandable, plus beeps, keyboards and dishes. Noise here makes conversation tiring.',
  'Alarms, whistles and squealing brakes can stand out here. Hearing is particularly sensitive in this range.',
  'Air and water: vents, sprinklers, steam, rain, cymbals and S sounds. Also electronic whine. High-frequency hearing fades with age.',
  'The top of hearing. High electronic whine from chargers, power supplies, LED drivers and pest repellers. Many adults hear little of it, and phone microphones vary a lot up here.'
];
let selBand = null, shownBand = -2;
export const bandForget = () => { shownBand = -2; };
const loudest = () => { if (!bandP) return null; let m = 0; for (let b = 1; b < bandP.length; b++) if (bandP[b] > bandP[m]) m = b; return m; };
const curBand = () => selBand !== null ? selBand : loudest();
function buildBands() {
  const el = $('bands'); if (el.children.length === NBAND) return;
  el.style.gridTemplateColumns = 'repeat(' + NBAND + ',minmax(0,1fr))';
  el.innerHTML = BL.slice(0, NBAND).map((l, b) => '<button type="button" class="bandb" data-b="' + b + '" aria-pressed="false" aria-label="' + BHZ[b] + ', ' + BN[b].toLowerCase() + '"><span class="bf">' + l + '</span><span class="bn">' + BS[b] + '</span></button>').join('');
  $('spec').setAttribute('aria-label', 'Octave band levels from 63 hertz to ' + BHZ[NBAND - 1].replace('kHz', 'kilohertz')); if (selBand !== null && selBand >= NBAND) selBand = null; shownBand = -2;
}
export function bandUI() {
  const c = curBand(); if (c === shownBand) return; shownBand = c;
  $('bands').querySelectorAll('button').forEach((bt, i) => bt.setAttribute('aria-pressed', String(i === c)));
  if (c === null) { $('bdt').textContent = 'Pick a band'; $('bdp').textContent = listening ? 'Tap a bar for examples of sounds in that range.' : 'Tap a bar for examples, even when the microphone is off.'; }
  else { $('bdt').textContent = BHZ[c] + ' · ' + BN[c]; $('bdp').textContent = BD[c]; }
}
export function drawSpec() {
  if (tab !== 'meter') return;
  const c = $('spec'), w = $('bandwrap').clientWidth, h = 200; if (w <= 0) return;
  const g = fitCanvas(c, w, h), lo = 20, hi = 100, top = 16, base = h - 30;
  g.font = '400 10px ' + T.mono; g.textBaseline = 'bottom'; g.lineWidth = 1;
  for (const v of [20, 40, 60, 80, 100]) { const y = Math.round(base - (base - top) * (v - lo) / (hi - lo)) + .5; g.strokeStyle = v === 80 ? T.stop : T.line; g.setLineDash(v === 80 ? [4, 4] : []); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  g.setLineDash([]); g.textBaseline = 'middle';
  const slot = w / NBAND;
  for (let b = 0; b < NBAND; b++) {
    const x = b * slot, v = bandP ? bandDb(bandP[b]) : null;
    if (v === null) continue;
    const hh = (base - top) * (cl(v, lo, hi) - lo) / (hi - lo), bw = slot * 0.62, bx = x + (slot - bw) / 2;
    g.fillStyle = v >= 85 ? T.stop : T.ink; g.fillRect(bx, base - hh, bw, hh);
    g.fillStyle = T.ink; g.textAlign = 'center'; g.fillText(v.toFixed(0), x + slot / 2, Math.max(8, base - hh - 8));
  }
  bandNames();
  bandUI(); shapeUI();
}

// each bar's accessible name carries its level, refreshed no faster than every 2 s so it does not chatter
let namedAt = 0;
function bandNames() {
  const now = performance.now(); if (!bandP || now - namedAt < 2000) return; namedAt = now;
  $('bands').querySelectorAll('button').forEach((bt, i) => bt.setAttribute('aria-label', BHZ[i] + ', ' + BN[i].toLowerCase() + ', ' + bandDb(bandP[i]).toFixed(0) + ' decibels'));
}

// ---- analyze: what the shape means ----
const SHAPES = [
  { k: 'slope', n: 'a downward slope', d: 'traffic, ventilation and distant city noise', h: [18, 15, 12, 10, 8, 6, 5, 4] },
  { k: 'spike', n: 'a single tall peak', d: 'motors, fans, alarms and electrical hum', h: [4, 4, 5, 5, 19, 5, 4, 4] },
  { k: 'flat', n: 'a flat pattern', d: 'rain, running water and vents', h: [11, 11, 11, 11, 11, 11, 11, 11] },
  { k: 'hump', n: 'a broad peak in the middle', d: 'voices, TV and radio', h: [4, 6, 10, 16, 18, 15, 7, 4] },
  { k: 'rise', n: 'an upward slope', d: 'steam, air leaks and sprays', h: [4, 5, 7, 9, 12, 14, 17, 19] }
];
function matchShape() {
  if (!bandP || !dom) return undefined; // undefined: nothing to judge yet
  const D = bandP.map(bandDb), mx = Math.max(...D), N = D.map(v => v - mx);
  const mean = (ix) => ix.reduce((a, i) => a + N[i], 0) / ix.length;
  // 16 kHz counts toward the overall shape only when it stands above 8 kHz: phone microphones fall away up there, which would skew every shape.
  const nine = N.length > 8, high = nine && N[8] > N[7], n = high ? 9 : 8;
  let sx = 0, sy = 0, sxy = 0, sxx = 0; N.slice(0, n).forEach((v, i) => { sx += i; sy += v; sxy += i * v; sxx += i * i; });
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  let spike = dom.tonal || (nine && N[8] - N[7] >= 10); for (let i = 1; i < N.length - 1 && !spike; i++) if (N[i] - N[i - 1] >= 10 && N[i] - N[i + 1] >= 10) spike = true;
  const mid = mean([3, 4, 5]), hump = mid - mean([0, 1]) >= 6 && mid - mean(high ? [6, 7, 8] : [6, 7]) >= 6;
  const sub = N.slice(1, 7), flat = Math.max(...sub) - Math.min(...sub) <= 8;
  if (spike) return 'spike'; if (hump) return 'hump'; if (slope > 2) return 'rise'; if (flat) return 'flat'; if (slope < -3) return 'slope';
  return null;
}
let shownShape = -2;
export const shapeForget = () => { shownShape = -2; };
function shapeUI() {
  const m = matchShape(); if (m === shownShape) return; shownShape = m;
  const sh = SHAPES.find(x => x.k === m);
  $('shmsg').textContent = m === undefined ? '' : m === null ? 'The shape is mixed, with no single pattern.' : 'The graph shows ' + sh.n + '. Possible sources include ' + sh.d + '.';
}

// ---- room: noise character ----
let roomT = 0, rc = { temporal: '--', spectral: '--' };
export function roomReset() { rc = { temporal: '--', spectral: '--' }; roomT = 0; roomRender(); }
export function roomStep(now) {
  if (now - roomT < 2000) return; roomT = now;
  if (!held && tab === 'meter') roomUpdate();
}
function roomUpdate() {
  const cut = elapsed - 30, W = S.filter(x => x.t >= cut), B = bandHist.filter(x => x.t >= cut);
  if (W.length < 16 || B.length < 4) { rc = { temporal: '--', spectral: '--' }; roomRender(); return; }
  const f = W.map(x => x.f), l10 = pctl(f, 0.9), l90 = pctl(f, 0.1), spread = l10 - l90;
  const leq = 10 * Math.log10(f.reduce((a, v) => a + Math.pow(10, v / 10), 0) / f.length), pkMax = Math.max(...W.map(x => x.p));
  let ev = 0, last = -9; for (let i = 2; i < f.length; i++) { if (f[i] - Math.min(f[i - 1], f[i - 2]) > 10 && i - last > 4) { ev++; last = i; } }
  const impulsive = ev > 3 || pkMax - leq > 20;
  const temporal = impulsive ? 'Impulsive' : spread < 3 ? 'Steady' : spread <= 10 ? 'Fluctuating' : 'Highly variable';
  const P = B[0].P.map((_, b) => B.reduce((a, x) => a + x.P[b], 0) / B.length), D = P.map(bandDb), sum = ix => ix.reduce((a, i) => a + P[i], 0);
  const top = P.length > 8 ? [8] : [], lowE = bandDb(sum([0, 1])), hiE = bandDb(sum([4, 5, 6, ...top]));
  let spectral = 'Mixed';
  if (humScore > 0.5) spectral = 'Mains hum';
  else if (tonalScore > 0.5) spectral = 'Tonal';
  else if (lowE - hiE >= 6) spectral = 'Low rumble';
  else if ((temporal === 'Fluctuating' || temporal === 'Highly variable') && bandDb(sum([3, 4, 5])) - bandDb(sum([0, 1, 2, 6, 7, ...top])) >= 3) spectral = 'Voices / speech';
  else if (D[6] >= D[4] - 6 && D[7] >= D[4] - 6 && Math.max(...D.slice(3, D[8] > D[7] ? 9 : 8)) - Math.min(...D.slice(3, D[8] > D[7] ? 9 : 8)) <= 10) spectral = 'Broadband hiss';
  rc = { temporal, spectral, dom: dom ? dom.f : null };
  roomRender();
}
const TYPICAL = {
  'Low rumble': ['a low rumble', 'typical of ventilation or traffic'], 'Mains hum': ['a hum', 'often from electrical equipment or lighting'],
  'Voices / speech': ['speech', 'with most energy in the range of human voices'], 'Broadband hiss': ['a broad hiss', 'typical of fans, air handling or running water'],
  'Tonal': ['a tone', 'typical of a whistle, alarm or motor'], 'Mixed': ['broadband noise', 'with no single frequency standing out']
};
function roomRender() {
  if (rc.temporal === '--') { $('sent').textContent = ctx ? 'Listening for a pattern…' : 'A sound description takes about 10 seconds of listening.'; return; }
  const [noun, why] = TYPICAL[rc.spectral];
  let nm = noun; if (rc.spectral === 'Tonal' && rc.dom) { const n = noteInfo(rc.dom); nm = 'a tone near ' + Math.round(rc.dom) + ' Hz' + (n.inRange ? ' (' + n.name + ')' : ''); }
  $('sent').textContent = rc.temporal === 'Impulsive' ? 'Sharp bursts over ' + nm + ', ' + why + '.' : rc.temporal + ' level. The sound resembles ' + nm + ', ' + why + '.';
}

export function initBands() {
  buildBands();
  $('bands').addEventListener('click', e => { const bt = e.target.closest('button'); if (!bt) return; selBand = +bt.dataset.b; bandUI(); });
}
