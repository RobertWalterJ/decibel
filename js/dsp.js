// Signal analysis: FFT, McLeod pitch method, partials and chords, and spectral peak finding.
import { BLK, bandDb, cl, clamp, median } from './util.js';
import { A4, a4f } from './tuner.js';

// ---- FFT (radix 2), Hann window, scratch buffers ----
const FFTT = new Map(), SCR = new Map(), HANN = new Map();
function fftTab(n) {
  let t = FFTT.get(n); if (t) return t;
  const cs = new Float64Array(n >> 1), sn = new Float64Array(n >> 1), rev = new Uint32Array(n), bits = Math.round(Math.log2(n));
  for (let i = 0; i < n >> 1; i++) { const a = -2 * Math.PI * i / n; cs[i] = Math.cos(a); sn[i] = Math.sin(a); }
  for (let i = 0; i < n; i++) { let r = 0, x = i; for (let b = 0; b < bits; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
  t = { cs, sn, rev }; FFTT.set(n, t); return t;
}
export function fft(re, im) {
  const n = re.length, { cs, sn, rev } = fftTab(n);
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let i = 0; i < n; i += size) {
      for (let j = i, k = 0; j < i + half; j++, k += step) {
        const l = j + half, tr = re[l] * cs[k] - im[l] * sn[k], ti = re[l] * sn[k] + im[l] * cs[k];
        re[l] = re[j] - tr; im[l] = im[j] - ti; re[j] += tr; im[j] += ti;
      }
    }
  }
}
const scratch = n => { let s = SCR.get(n); if (!s) { s = { re: new Float64Array(n), im: new Float64Array(n) }; SCR.set(n, s); } return s; };
export const hann = n => { let w = HANN.get(n); if (!w) { w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); HANN.set(n, w); } return w; };
export function spectrum(x, sr, pad) {
  const N = x.length, S = pad || N, { re, im } = scratch(S), w = hann(N);
  re.fill(0); im.fill(0);
  for (let i = 0; i < N; i++) re[i] = x[i] * w[i];
  fft(re, im);
  const K = S >> 1, mag = new Float64Array(K);
  for (let k = 0; k < K; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
  return { mag, binHz: sr / S };
}

// ---- McLeod pitch method: NSDF by FFT autocorrelation ----
export function mpm(x, sr) {
  const N = x.length, S = N * 2, { re, im } = scratch(S);
  re.fill(0); im.fill(0); for (let i = 0; i < N; i++) re[i] = x[i];
  fft(re, im);
  for (let i = 0; i < S; i++) { re[i] = re[i] * re[i] + im[i] * im[i]; im[i] = 0; }
  fft(re, im); // power spectrum is real and even, so a forward transform gives the autocorrelation (times S)
  const tauMax = Math.min(N - 2, Math.floor(sr / 27.5) + 2), cs = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) cs[i + 1] = cs[i] + x[i] * x[i];
  const nsdf = new Float64Array(tauMax + 1);
  for (let t = 0; t <= tauMax; t++) { const m = cs[N - t] + cs[N] - cs[t]; nsdf[t] = m > 1e-12 ? 2 * (re[t] / S) / m : 0; }
  let pos = 0;
  while (pos < tauMax - 1 && nsdf[pos] > 0) pos++;
  while (pos < tauMax - 1 && nsdf[pos] <= 0) pos++;
  if (pos < 1) pos = 1;
  const maxima = []; let cur = 0;
  while (pos < tauMax - 1) {
    if (nsdf[pos] > nsdf[pos - 1] && nsdf[pos] >= nsdf[pos + 1] && (cur === 0 || nsdf[pos] > nsdf[cur])) cur = pos;
    pos++;
    if (pos < tauMax - 1 && nsdf[pos] <= 0) { if (cur > 0) { maxima.push(cur); cur = 0; } while (pos < tauMax - 1 && nsdf[pos] <= 0) pos++; }
  }
  if (cur > 0) maxima.push(cur);
  if (!maxima.length) return null;
  let nmax = 0; for (const t of maxima) if (nsdf[t] > nmax) nmax = nsdf[t];
  const t0 = maxima.find(t => nsdf[t] >= 0.9 * nmax); if (t0 === undefined || t0 < 2) return null;
  const a = nsdf[t0 - 1], b = nsdf[t0], c = nsdf[t0 + 1], den = a - 2 * b + c;
  const del = den < 0 ? clamp(0.5 * (a - c) / den, -1, 1) : 0, tau = t0 + del, clarity = b - 0.25 * (a - c) * del;
  return { f: sr / tau, clarity };
}

// ---- partial peaks and the inharmonicity fit: f_n = n f0 sqrt(1 + B n^2) ----
const mtmp = new Float64Array(81);
function locMed(mag, k) {
  let n = 0; for (let j = Math.max(1, k - 40), e = Math.min(mag.length - 1, k + 40); j <= e; j++) mtmp[n++] = mag[j];
  return mtmp.subarray(0, n).sort()[n >> 1];
}
function lsFit(parts) {
  if (parts.length < 3) { let sw = 0, sf = 0; parts.forEach(q => { const w = q.n; sw += w; sf += w * q.f / q.n; }); return { f0: sf / sw, B: 0 }; }
  let Sw = 0, Sx = 0, Sy = 0, Sxx = 0, Sxy = 0;
  parts.forEach(q => { const x = q.n * q.n, w = q.n, y = (q.f / q.n) * (q.f / q.n); Sw += w; Sx += w * x; Sy += w * y; Sxx += w * x * x; Sxy += w * x * y; });
  const den = Sw * Sxx - Sx * Sx; let a = Sy / Sw, B = 0;
  if (den > 0) { const b = (Sw * Sxy - Sx * Sy) / den; a = (Sy - b * Sx) / Sw; B = a > 0 ? b / a : 0; }
  if (!(B > 0)) { B = 0; a = Sy / Sw; }
  else if (B > 0.002) {
    B = 0.002; let num = 0, dn = 0;
    parts.forEach(q => { const w = q.n, g = 1 + B * q.n * q.n, y = (q.f / q.n) * (q.f / q.n); num += w * y * g; dn += w * g * g; });
    a = num / dn;
  }
  return { f0: Math.sqrt(a), B };
}
function peakIn(mag, binHz, lo, hi, snr) {
  const k0 = Math.max(2, Math.floor(lo / binHz)), k1 = Math.min(mag.length - 2, Math.ceil(hi / binHz));
  if (k1 < k0) return null;
  let km = k0; for (let k = k0; k <= k1; k++) if (mag[k] > mag[km]) km = k;
  if (mag[km] < mag[km - 1] || mag[km] < mag[km + 1] || mag[km] < snr * locMed(mag, km)) return null;
  const la = Math.log(mag[km - 1] + 1e-12), lb = Math.log(mag[km] + 1e-12), lc = Math.log(mag[km + 1] + 1e-12), den = la - 2 * lb + lc;
  const del = den < 0 ? clamp(0.5 * (la - lc) / den, -0.5, 0.5) : 0;
  return { f: (km + del) * binHz, amp: Math.exp(lb - 0.25 * (la - lc) * del) };
}
// Track partials upward from a rough f0. With fewer than three partials the stretch B is unknown, so the search window opens up to B = 0.002.
export function fitPartials(mag, binHz, f0g, fmax, maxN, snr) {
  let f0 = f0g, B = 0, parts = [];
  for (let pass = 0; pass < 2; pass++) {
    parts = [];
    for (let n = 1; n <= maxN; n++) {
      let lo, hi;
      if (pass === 0 && parts.length < 3) { const p0 = n * f0, mg = parts.length ? 25 : 50; lo = p0 * Math.pow(2, -mg / 1200); hi = p0 * Math.sqrt(1 + 0.002 * n * n) * Math.pow(2, mg / 1200); }
      else { const p = n * f0 * Math.sqrt(1 + B * n * n), tol = (pass === 0 ? 9 + 0.5 * n : 6 + 0.3 * n) / 1200; lo = p * Math.pow(2, -tol); hi = p * Math.pow(2, tol); }
      if (lo > fmax) break;
      const q = peakIn(mag, binHz, lo, Math.min(hi, fmax), snr); if (!q) continue;
      parts.push({ n, f: q.f, amp: q.amp });
      const r = lsFit(parts); f0 = r.f0; B = r.B;
    }
    if (!parts.length) break;
    for (let rep = 0; rep < 4 && parts.length >= 4; rep++) { // leave-one-out: drop the partial that the others disagree with most
      let wi = -1, we = 0;
      parts.forEach((q, i) => {
        const r = lsFit(parts.filter((_, j) => j !== i)), e = Math.abs(1200 * Math.log2(q.f / (q.n * r.f0 * Math.sqrt(1 + r.B * q.n * q.n))));
        if (e > we) { we = e; wi = i; }
      });
      if (we <= 8) break;
      parts.splice(wi, 1);
    }
    { const r = lsFit(parts); f0 = r.f0; B = r.B; }
  }
  return { f0, B, parts };
}

// ---- chord mode: whitened spectrum, salience, iterative estimation and cancellation ----
export const CHG = { key: '', c: [] };
function chordGrid(binHz, K) {
  const key = A4 + '|' + binHz.toFixed(4) + '|' + K; if (CHG.key === key) return CHG.c;
  const c = [];
  for (let i = 0; i <= 68 * 3; i++) {
    const f0 = a4f(28 + i / 3), lo = [], hi = [], w = [];
    for (let h = 1; h <= 20; h++) { const l = Math.ceil(h * f0 * 0.97 / binHz), u = Math.floor(h * f0 * 1.03 / binHz); if (u > K) break; lo.push(l); hi.push(u); w.push((f0 + 52) / (h * f0 + 320)); }
    if (lo.length) c.push({ f0, lo, hi, w });
  }
  CHG.key = key; CHG.c = c; return c;
}
function salience(R, c) {
  let s = 0;
  for (let j = 0; j < c.lo.length; j++) { let mx = 0; for (let k = c.lo[j], e = c.hi[j]; k <= e; k++) if (R[k] > mx) mx = R[k]; s += c.w[j] * mx; }
  return s;
}
function cancelPartials(R, binHz, K, f0, B) {
  for (let n = 1; n <= 20; n++) {
    const p = n * f0 * Math.sqrt(1 + B * n * n), kc = Math.round(p / binHz); if (kc > K) break;
    const d = n <= 4 ? 0.9 : Math.max(0.3, 0.9 - 0.08 * (n - 4)), hw = Math.max(3, Math.ceil(0.006 * p / binHz));
    for (let k = Math.max(1, kc - hw), e = Math.min(K, kc + hw); k <= e; k++) R[k] *= 1 - d;
  }
}
export function chordAnalyze(x, sr) {
  const { mag, binHz } = spectrum(x, sr), K = Math.min(mag.length - 3, Math.floor(Math.min(0.45 * sr, 8000) / binHz)), kHz = K * binHz;
  const ps = new Float64Array(K + 2); for (let k = 0; k <= K; k++) ps[k + 1] = ps[k] + mag[k];
  const xw = new Float64Array(K + 2), R = new Float64Array(K + 2);
  for (let k = 1; k <= K; k++) { // divide by a one-third-octave moving average, then compress
    const lo = Math.max(1, Math.min(k - 3, Math.floor(k / 1.1225))), hi = Math.min(K, Math.max(k + 3, Math.ceil(k * 1.1225)));
    xw[k] = Math.pow(mag[k] / ((ps[hi + 1] - ps[lo]) / (hi - lo + 1) + 1e-9), 0.33);
  }
  const samp = []; for (let k = Math.ceil(60 / binHz); k <= K; k += 2) samp.push(xw[k]);
  const thr = median(samp) + 0.3; // noise floor, so empty bins count as zero
  for (let k = 1; k <= K; k++) R[k] = Math.max(0, xw[k] - thr);
  const cand = chordGrid(binHz, K), notes = []; let s1 = 0, guard = 0;
  while (notes.length < 6 && guard < 10) {
    guard++;
    let best = null, bs = 0; for (const c of cand) { const s = salience(R, c); if (s > bs) { bs = s; best = c; } }
    if (!best) break;
    { // octave guard: when the octave below explains almost as much, the note is really the lower one
      let lw = null, ls = 0; for (const c of cand) if (Math.abs(1200 * Math.log2(c.f0 * 2 / best.f0)) < 20) { const q = salience(R, c); if (q > ls) { ls = q; lw = c; } }
      if (lw && ls >= 0.9 * bs) { best = lw; bs = ls; }
    }
    if (guard === 1) { s1 = bs; if (bs < 1.0) break; } else if (bs < 0.35 * s1) break;
    const fit = fitPartials(mag, binHz, best.f0, kHz, 20, 6), ok = fit.parts.length > 0;
    cancelPartials(R, binHz, K, ok ? fit.f0 : best.f0, ok ? fit.B : 0);
    if (!ok || (notes.length && fit.parts.length < 2)) continue;
    const maxAmp = Math.max(...fit.parts.map(p => p.amp));
    let rej = false;
    for (const o of notes) { // an exact octave, twelfth or double octave of a found note needs its own strong fundamental
      const r = fit.f0 / o.f0;
      for (const mm of [2, 3, 4]) if (Math.abs(1200 * Math.log2(r / mm)) < 30) { const p1 = fit.parts.find(p => p.n === 1); if (!p1 || p1.amp < 0.25 * o.maxAmp) rej = true; }
    }
    if (rej || notes.some(o => Math.abs(1200 * Math.log2(fit.f0 / o.f0)) < 40)) continue;
    let exp = 0; for (let n = 1; n <= 8; n++) if (n * fit.f0 <= kHz) exp++;
    const found = fit.parts.filter(p => p.n <= 8).length;
    notes.push({ f0: fit.f0, B: fit.B, parts: fit.parts, s: bs, maxAmp, found, conf: clamp(found / Math.max(1, exp), 0, 1) * (0.5 + 0.5 * Math.min(1, bs / s1)) });
  }
  // a note whose fundamental carries no more energy than the lower note's own partial at that spot is that partial, not a new note
  const keep = notes.filter(x => !notes.some(y => {
    if (y === x || x.f0 <= y.f0) return false;
    const r = x.f0 / y.f0;
    for (const mm of [2, 3, 4]) if (Math.abs(1200 * Math.log2(r / mm)) < 30) { const py = y.parts.find(p => p.n === mm), px = x.parts.find(p => p.n === 1); if (py && (!px || px.amp < 1.5 * py.amp)) return true; }
    return false;
  }));
  return { notes: keep, mag, binHz, s1 };
}
// ===================== Spectral peaks =====================
// Answers "what pitch is that, and what might be making it". Everything here reads the raw, unweighted microphone tap.
// The thresholds are starting points chosen on test signals, not measurements of real devices.
export const PF_FFT = 8192, PF_FFT_LOW = 32768, PF_FFT_CAD = 2048; // main view; precise pitch below PF_LOW_HZ; pulses and beeps

// ---- detection ----
const selBuf = new Float32Array(PF_FFT_LOW / 2);
export function selectNth(a, n, k) { // quickselect in place: the k-th smallest of the first n values
  let l = 0, r = n - 1;
  while (l < r) {
    const p = a[(l + r) >> 1]; let i = l, j = r;
    while (i <= j) { while (a[i] < p) i++; while (a[j] > p) j--; if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; } }
    if (k <= j) r = j; else if (k >= i) l = i; else break;
  }
  return a[k];
}
// Local floor: the median of the bins within 1/6 octave each side (at least 300 Hz each side), leaving out 4 bins around the candidate.
export const FLOOR_MIN_HZ = 300, FLOOR_DOWN = 1 - Math.pow(2, -1 / 6), FLOOR_UP = Math.pow(2, 1 / 6) - 1, FLOOR_SKIP = 4;
export function localFloor(pow, k, binHz) {
  const f = k * binHz, lo = Math.max(1, Math.round((f - Math.max(f * FLOOR_DOWN, FLOOR_MIN_HZ)) / binHz)), hi = Math.min(pow.length - 1, Math.round((f + Math.max(f * FLOOR_UP, FLOOR_MIN_HZ)) / binHz));
  let n = 0; for (let j = lo; j <= hi && n < selBuf.length; j++) if (j < k - FLOOR_SKIP || j > k + FLOOR_SKIP) selBuf[n++] = pow[j];
  return n ? selectNth(selBuf, n, n >> 1) || 1e-30 : 1e-30;
}
// A tone is narrow: it also stands above the bins just beside it (5 to 12 bins away), on each side. The edge of a noise band does not.
const SHOULDER = 3.2; // about 5 dB
function narrow(pow, k) {
  let l = 0, ln = 0, r = 0, rn = 0;
  for (let d = 5; d <= 12; d++) { if (k - d >= 1) { l += pow[k - d]; ln++; } if (k + d < pow.length) { r += pow[k + d]; rn++; } }
  return pow[k] * ln > SHOULDER * l && pow[k] * rn > SHOULDER * r;
}
export function refine(pow, k) { // parabola through the dB values of the three bins around the peak
  const a = Math.log(pow[k - 1] + 1e-30), b = Math.log(pow[k] + 1e-30), c = Math.log(pow[k + 1] + 1e-30), den = a - 2 * b + c;
  return k + (den < 0 ? cl(0.5 * (a - c) / den, -1, 1) : 0);
}
export const levelAt = (pow, k) => { let s = 0; for (let j = Math.max(1, k - 3); j <= k + 3 && j < pow.length; j++) s += pow[j]; return bandDb(2 * s / BLK); };
export const peakSlots = Array.from({ length: 12 }, () => ({ pow: 0, k: 0, hz: 0, db: 0, prom: 0 }));
// Up to 12 narrow peaks between two frequencies standing at least minProm dB above the local floor. Returns how many are in peakSlots, strongest first.
export function findPeaks(pow, binHz, loHz, hiHz, minProm) {
  const k0 = Math.max(2, Math.ceil(loHz / binHz)), k1 = Math.min(pow.length - 4, Math.floor(hiHz / binHz)), need = Math.pow(10, minProm / 10);
  let n = 0;
  for (let k = k0; k <= k1; k++) {
    const v = pow[k]; if (v < pow[k - 1] || v <= pow[k + 1] || v <= 1e-20 || !narrow(pow, k)) continue;
    if (n === peakSlots.length && v <= peakSlots[n - 1].pow) continue;
    const floor = localFloor(pow, k, binHz); if (v < floor * need) continue;
    let i = n < peakSlots.length ? n++ : n - 1; const s = peakSlots[i];
    s.pow = v; s.k = k; s.prom = 10 * Math.log10(v / floor);
    while (i > 0 && peakSlots[i - 1].pow < v) { const t = peakSlots[i - 1]; peakSlots[i - 1] = peakSlots[i]; peakSlots[i] = t; i--; }
  }
  for (let i = 0; i < n; i++) { const s = peakSlots[i]; s.hz = refine(pow, s.k) * binHz; s.db = levelAt(pow, s.k); }
  return n;
}
// The strongest of them, as { hz, db, prominence } or null.
export function findPeak(pow, binHz, loHz, hiHz, minProm = 12) {
  if (!findPeaks(pow, binHz, loHz, hiHz, minProm)) return null;
  const s = peakSlots[0]; return { hz: s.hz, db: s.db, prominence: s.prom };
}
