// Shared basics with no imports: saved settings, DOM and canvas helpers, note names, calibration.

export const K = 'decibel:';
export const load = (k, d) => { try { const v = localStorage.getItem(K + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
export const save = (k, v) => { try { localStorage.setItem(K + k, JSON.stringify(v)); } catch {} };

// Full-scale sine ~ this many dB SPL on a typical phone mic. Tuned by the user's offset.
export const BASE = 94;
// Calibration offset in dB, set in Settings, one for each microphone: the key is 'default' for the phone default, otherwise the device label.
let offsets = load('offsets', null);
if (!offsets || typeof offsets !== 'object') { // older versions had a single offset: it becomes the phone default's
  offsets = {}; const old = load('offset', 0); if (Number.isFinite(old) && old) { offsets.default = old; save('offsets', offsets); }
}
try { localStorage.removeItem(K + 'offset'); } catch {}
export const offsetFor = key => Object.prototype.hasOwnProperty.call(offsets, key) && Number.isFinite(offsets[key]) ? offsets[key] : 0;
export let offKey = (load('mic', null) || {}).label || 'default';
export let offset = offsetFor(offKey);
export const useOffset = key => { offKey = key; offset = offsetFor(key); };
export const setOffset = v => { offset = v; offsets[offKey] = v; save('offsets', offsets); };

export const $ = id => document.getElementById(id);
export const TEST = new URLSearchParams(location.search).has('test'); // test hooks exist only when the address has ?test
export const setT = (el, v) => { if (el.textContent !== v) el.textContent = v; }; // write only on change, so live regions stay quiet
export const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// Design tokens for canvas drawing, read again whenever theme or night mode changes.
export let T = {};
export const readTokens = () => {
  const s = getComputedStyle(document.documentElement), g = n => s.getPropertyValue(n).trim();
  T = { bg: g('--screen'), ink: g('--screen-ink'), dim: g('--screen-dim'), line: g('--screen-line'), accent: g('--screen-accent'), stop: g('--screen-stop'), go: g('--go'), mono: g('--f-mono') };
};
export const colorFor = db => db >= 85 ? T.stop : db >= 70 ? T.accent : T.ink;
export const cl = (v, a, b) => Math.min(b, Math.max(a, v));

export function fitCanvas(c, w, h) {
  const dpr = window.devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  c.style.height = h + 'px';
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
  return g;
}
export const p2 = n => String(n).padStart(2, '0');

// ---- generator limits, notes and chords ----
export const GMAX = 4, FMIN = 20, FMAX = 20000; // up to four tones at once
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const NS = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const NF = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
export const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);
const NOTE_LO = 16.35, NOTE_HI = 7902.13;
export function noteInfo(f) {
  const x = 69 + 12 * Math.log2(f / 440), m = Math.round(x), pc = ((m % 12) + 12) % 12, oct = Math.floor(m / 12) - 1;
  const inRange = f >= NOTE_LO && f <= NOTE_HI, cents = (x - m) * 100;
  return { m, pc, oct, cents, inRange, hz: midiHz(m), name: NS[pc] + oct, alt: NS[pc] !== NF[pc] ? NF[pc] + oct : '' };
}
const CHORDS = [
  [[0, 4, 7], 'major'], [[0, 3, 7], 'minor'], [[0, 3, 6], 'diminished'], [[0, 4, 8], 'augmented'],
  [[0, 2, 7], 'sus2'], [[0, 5, 7], 'sus4'], [[0, 4, 7, 10], 'dominant 7'], [[0, 4, 7, 11], 'major 7'],
  [[0, 3, 7, 10], 'minor 7'], [[0, 7], 'power chord']
];
export function chordName(notes) { // notes: noteInfo list, sorted by pitch
  const pcs = [...new Set(notes.map(n => n.pc))];
  if (notes.length < 2) return '';
  if (pcs.length === 1) return NS[pcs[0]] + (new Set(notes.map(n => n.m)).size === 1 ? ' unison' : ' octave');
  const key = a => a.join(',');
  for (const r of pcs) { // lowest note tried first as the root
    const iv = pcs.map(p => (p - r + 12) % 12).sort((x, y) => x - y);
    const hit = CHORDS.find(c => key(c[0]) === key(iv));
    if (hit) return NS[r] + ' ' + hit[1];
  }
  return '';
}
export const fmtHz = f => String(+f.toFixed(2));
export const fmtHz2 = f => f.toFixed(2);
export const fillRange = el => el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%');
export const NBOOST = Math.pow(10, 6.5 / 20); // noise-only boost (+6.5 dB, which puts full Volume at about -8 dBFS RMS after the limiter) between the adaptive gain and the mix. Tones do not get it.
export const FIXCAP = 0.25 / NBOOST; // when adaptive falls back to a fixed level, the noise gain before the boost (after master) never goes above this, the same loudness as before the boost

export const two = n => String(n).padStart(2, '0');
export const cstr = c => (c >= 0 ? '+' : '-') + Math.abs(Math.round(c));

// ---- toast ----
let toastT = 0, toastArm = null, toastHeld = false; // toastArm restarts the clock of a toast with an action; toastHeld: focus listeners are on
// Toasts sit in the header, over the wordmark and short of the first control there, so they never cover one.
function placeToast(el) {
  const left = ($('setbtn').closest('header').getBoundingClientRect().left || 0) + 8;
  const stops = [$('status'), ...document.querySelectorAll('.keyrow .pill')].map(b => b.getBoundingClientRect()).filter(r => r.width && r.top < 56 && r.left > left);
  el.style.left = left + 'px';
  el.style.width = Math.max(120, Math.min(360, Math.min(innerWidth, ...stops.map(r => r.left)) - left - 8)) + 'px';
}
// A toast may carry one action (View, Undo). That one stays 5 s, and waits while its button has the focus.
export function toast(t, action, spoken) {
  const el = $('toast'), ms = action ? 5000 : Math.min(2200, Math.max(1300, t.length * 60));
  const hide = () => { clearTimeout(toastT); el.hidden = true; };
  const arm = () => { clearTimeout(toastT); toastT = setTimeout(hide, ms); };
  el.textContent = t; el.classList.toggle('act', !!action); toastArm = null;
  if (!toastHeld) { toastHeld = true; el.addEventListener('focusin', () => { if (toastArm) clearTimeout(toastT); }); el.addEventListener('focusout', () => { if (toastArm) toastArm(); }); }
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { hide(); action.run(); };
    el.append(b); toastArm = arm;
  }
  el.hidden = false; placeToast(el); arm();
  const sr = $('toastsr'); sr.textContent = ''; setTimeout(() => { sr.textContent = spoken || t; }, 50); // emptied first, so the same words are said again
}

// Adaptive noise cuts narrow holes in the noise at these pitches (see adaptive.js).
export const AD_NOTCH = [1200, 2500, 4500];
export const fmtPitch = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + ' kHz' : Math.round(f) + ' Hz';
export const BLK = 0.3046; // mean square of the Blackman window the analyser applies
export const bandDb = P => 10 * Math.log10(P + 1e-14) + BASE + offset;
export const pctl = (arr, p) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1) + 0.5)))]; };
export const median = a => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
