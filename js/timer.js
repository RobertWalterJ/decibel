// "Stop after" timer and the phone's lock screen controls.
import { $, fmtHz, load, save, setT, toast, two } from './util.js';
import { closeSheets, openSheet } from './widgets.js';
import { A, G, noiseName, play, playing, refTone, stopAll, tones, volGain } from './generator.js';
import { adActive, gstatSync } from './adaptive.js';
import { refStop } from './tuner.js';

export const sl = { on: false, end: 0, fade: 60, fading: false, timer: 0 };
let slLast = load('sleep', null); slLast = slLast && typeof slLast === 'object' ? slLast : {};

// ---- sleep timer ----
const slFadeFor = remS => Math.min(60, 0.2 * remS); // last 60 s, or the last 20% of a short timer
const fmtMS = ms => { const t = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return h ? h + ':' + two(m) + ':' + two(s) : m + ':' + two(s); };
// The fade is scheduled on the audio clock (a linear ramp on the master gain), so it is smooth and keeps going if the page is throttled.
export function slSchedule() {
  if (!sl.on || !A) return;
  const lvl = playing || refTone ? volGain() : 0, rem = (sl.end - Date.now()) / 1000; if (lvl <= 0 || rem < 0.3) return;
  const t = A.ctx.currentTime, p = A.master.gain, fl = Math.min(sl.fade, rem), cur = p.value;
  p.cancelScheduledValues(t); p.setValueAtTime(cur, t);
  p.linearRampToValueAtTime(rem > fl ? lvl : lvl * rem / fl, t + 0.15);
  if (rem > fl + 0.2) p.setValueAtTime(lvl, t + rem - fl);
  p.linearRampToValueAtTime(0, t + rem);
}
function slTick() {
  const rem = sl.end - Date.now();
  if (rem <= 0) { slDone(); return; }
  if (!sl.fading && rem / 1000 <= sl.fade + 2) { sl.fading = true; slSchedule(); } // backup in case the earlier schedule was lost
  slRender();
}
export function slRender() {
  const rem = sl.on ? sl.end - Date.now() : 0;
  $('gslt').innerHTML = 'Stops in <b>' + fmtMS(rem) + '</b>';
  setT($('timerst'), sl.on ? 'on' : 'off'); $('timerchip').setAttribute('aria-label', sl.on ? 'Timer: on' : 'Timer: off');
  $('slnow').textContent = sl.on ? 'The sound fades out and stops in ' + fmtMS(rem) + '.' : 'The sound fades out, then stops. Timer is off.';
  $('slseg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(sl.on ? (sl.src === 'preset' ? b.dataset.m === String(sl.min) : b.dataset.m === 'more') : b.dataset.m === '0')));
  gstatSync();
}
export function slStart(ms, src, min) {
  sl.on = true; sl.src = src || 'other'; sl.min = min; sl.end = Date.now() + ms; sl.fade = slFadeFor(ms / 1000); sl.fading = false;
  clearInterval(sl.timer); sl.timer = setInterval(slTick, 500); slSchedule(); slRender(); msSync();
}
function slStop() { // cancel: the sound comes back to the master volume
  sl.on = false; clearInterval(sl.timer); sl.timer = 0;
  if (A && (playing || refTone)) { const t = A.ctx.currentTime, p = A.master.gain; p.cancelScheduledValues(t); p.setValueAtTime(p.value, t); p.linearRampToValueAtTime(volGain(), t + 0.3); }
  slRender();
}
function slDone() {
  sl.on = false; clearInterval(sl.timer); sl.timer = 0; sl.fading = false;
  refStop(); if (playing) stopAll();
  else if (A) { const t = A.ctx.currentTime; A.master.gain.cancelScheduledValues(t); A.master.gain.setValueAtTime(0, t); }
  slRender(); toast('Timer finished');
}
function slSheetSync() {
  $('slcust').value = slLast.min && ![15, 30, 60, 90].includes(slLast.min) ? slLast.min : '';
  $('sluntil').value = slLast.until || '23:00'; slRender();
}
function slBegin(min, extra, src) {
  slLast = Object.assign({}, slLast, extra || {}, { min: extra && extra.min !== undefined ? extra.min : slLast.min }); save('sleep', slLast);
  slStart(min * 60000, src, min); closeSheets(); toast('Stopping in ' + (min >= 60 ? Math.floor(min / 60) + ' h ' + Math.round(min % 60) + ' min' : Math.round(min) + ' min'));
}

// ---- lock screen controls ----
function soundName() {
  const ts = G.mode === 'tone' ? tones().filter(l => !l.mute) : [], nm = noiseName(), c = nm[0].toUpperCase() + nm.slice(1);
  if (G.noise.on && !ts.length) return adActive() ? 'Adaptive ' + nm : c;
  if (!G.noise.on && ts.length === 1) return fmtHz(ts[0].freq) + ' Hz tone';
  if (!G.noise.on && ts.length) return 'Tones';
  return G.noise.on ? 'Tones and ' + nm : 'Sound';
}
export function msSync() {
  if (!('mediaSession' in navigator)) return;
  try {
    if (playing && typeof MediaMetadata === 'function') navigator.mediaSession.metadata = new MediaMetadata({ title: 'Decibel', artist: soundName(), album: 'Sound', artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  } catch {}
}
// Chrome on Android only shows lock screen controls for media elements, so a silent looping clip plays alongside the Web Audio output.
let msEl = null;
export function msSilence(on) {
  if (!('mediaSession' in navigator)) return;
  try {
    if (on) {
      if (!msEl) {
        const n = 8000 * 8, b = new Uint8Array(44 + n), v = new DataView(b.buffer), w = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
        w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
        msEl = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))); msEl.loop = true;
      }
      const pr = msEl.play(); if (pr && pr.catch) pr.catch(() => {});
    } else if (msEl) msEl.pause();
  } catch {}
}

export function initTimer() {
  $('timerchip').onclick = e => { slSheetSync(); openSheet('slsheet', e.currentTarget); };
  $('slseg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const m = b.dataset.m;
    if (m === '0') { if (sl.on) slStop(); closeSheets(); toast('Timer off'); slRender(); return; }
    slBegin(+m, { min: +m }, 'preset');
  });
  $('slcset').onclick = () => { const v = Math.round(+$('slcust').value); if (!(v >= 1 && v <= 720)) { toast('Enter 1 to 720 minutes'); return; } slBegin(v, { min: v }, 'other'); };
  $('sluset').onclick = () => {
    const m = /^(\d{1,2}):(\d{2})$/.exec($('sluntil').value); if (!m) { toast('Pick a time'); return; }
    const d = new Date(); d.setHours(+m[1], +m[2], 0, 0); if (d.getTime() <= Date.now() + 1000) d.setDate(d.getDate() + 1); // past times roll to tomorrow
    slBegin((d.getTime() - Date.now()) / 60000, { until: $('sluntil').value }, 'other');
  };
  $('sloff').onclick = () => { if (sl.on) slStop(); closeSheets(); toast('Timer off'); };
  $('gsl15').onclick = () => { if (!sl.on) return; sl.end += 15 * 60000; sl.fade = slFadeFor((sl.end - Date.now()) / 1000); sl.fading = false; slSchedule(); slRender(); toast('Added 15 min'); };
  $('gslc').onclick = () => { slStop(); toast('Timer off'); };
  // Timers are throttled in a background tab, so work out the remaining time from the clock again when the page comes back.
  document.addEventListener('visibilitychange', () => { if (sl.on) { slTick(); if (sl.on) slSchedule(); } });
  if ('mediaSession' in navigator) {
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
    h('play', () => { if (!playing) play(); });
    h('pause', () => { if (playing) stopAll(); });
    h('stop', () => { if (playing) stopAll(); });
  }
}
