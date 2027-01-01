// The one microphone stream and AudioContext shared by every Listen screen, which input device it opens, and what happens when the system takes it away.
import { $, load, save, useOffset } from './util.js';
import { listenBusy, listenStop, listening } from './shell.js';

// One microphone stream and one AudioContext, shared by the meter and the tuner (echo cancellation, noise suppression and AGC off).
export const MIC = { ctx: null, stream: null, src: null, raw: null, chs: null, chan: 0, users: new Set(), pending: null, wake: null, muted: false, lossT: 0, stateT: 0, asked: '', label: '', rate: 0, missing: '' };
// Both microphone taps (echo test and tuner) use this one worklet file.
export const CAPTURE_WORKLET = new URL('./capture-worklet.js', import.meta.url);

// ---- which input ----
// The saved choice is { id, label }, or nothing for the phone default. Ids can change, so the label is the fallback match.
export const micPick = () => { const p = load('mic', null); return p && typeof p.label === 'string' && p.label ? p : null; };
export const setMicPick = p => save('mic', p);
// 'default' and 'communications' are aliases some browsers list, already covered by "Phone default". Labels are blank until permission is granted.
export const micInputs = list => list.filter(d => d.kind === 'audioinput' && d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
export const findMic = (list, p) => list.find(d => d.deviceId === p.id) || list.find(d => d.label === p.label);
export const cleanLabel = l => String(l || '').replace(/^default\s*-\s*/i, '');
const external = l => /bluetooth|hands-?free|airpods|headset|wired|usb/i.test(l) && !/earpiece/i.test(l); // "Headset earpiece" is the phone's own microphone
// The calibration key for the input in use. A headset that the phone default switches to must not inherit the phone's own offset.
function calKey() {
  const p = micPick(); if (p && !MIC.missing) return p.label;
  const l = cleanLabel(MIC.label); return external(l) ? l : 'default';
}
// The sample rate of the sound that really arrives: the track's if the browser says, never more than the AudioContext's.
export const micRate = () => Math.min(MIC.rate || MIC.ctx.sampleRate, MIC.ctx.sampleRate);
let micChanged = () => {};
export const onMic = f => { micChanged = f; };

async function openStream() {
  const md = navigator.mediaDevices, p = micPick();
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };
  MIC.asked = p ? p.label : ''; MIC.missing = '';
  if (p) {
    let id = p.id;
    try { const list = micInputs(await md.enumerateDevices()); if (list.length) { const d = findMic(list, p); id = d && d.deviceId; } } catch {}
    if (id) {
      try {
        const st = await md.getUserMedia({ audio: { ...audio, deviceId: { exact: id } } });
        if (id !== p.id) setMicPick({ id, label: p.label });
        return st;
      } catch (e) { if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e; }
    }
    MIC.missing = p.label; // gone or busy: keep the choice for next time and use the default now
  }
  return md.getUserMedia({ audio });
}

export async function micAcquire(who) {
  if (!MIC.ctx) {
    if (!MIC.pending) MIC.pending = (async () => {
      const st = await openStream();
      const c = new (window.AudioContext || window.webkitAudioContext)();
      MIC.stream = st; MIC.ctx = c;
      // The meter and tuner read one channel only, so their accuracy does not depend on whether the phone gives stereo.
      MIC.raw = c.createMediaStreamSource(st); MIC.chs = c.createChannelSplitter(2); MIC.raw.connect(MIC.chs);
      MIC.src = c.createGain(); MIC.chs.connect(MIC.src, 0, 0);
      try { const tr = st.getAudioTracks()[0]; MIC.chan = (tr && tr.getSettings && tr.getSettings().channelCount) || 0; } catch { MIC.chan = 0; }
      try { if (c.state === 'suspended') c.resume(); } catch {}
      const tr = st.getAudioTracks && st.getAudioTracks()[0];
      if (tr) {
        tr.onended = () => micLost();
        tr.onmute = () => { MIC.muted = true; micMuteWatch(); };
        tr.onunmute = () => { MIC.muted = false; clearTimeout(MIC.lossT); };
      }
      c.onstatechange = micCheck;
      const set = (tr && tr.getSettings && tr.getSettings()) || {};
      MIC.label = (tr && tr.label) || ''; MIC.rate = set.sampleRate || 0;
      useOffset(calKey()); micChanged();
    })();
    try { await MIC.pending; } finally { MIC.pending = null; }
  }
  MIC.users.add(who);
  if (!MIC.wake) { try { MIC.wake = await navigator.wakeLock?.request('screen'); } catch {} }
  return MIC;
}
export function micRelease(who) {
  MIC.users.delete(who);
  if (MIC.users.size || !MIC.ctx) return;
  clearTimeout(MIC.lossT); clearTimeout(MIC.stateT); MIC.muted = false; MIC.ctx.onstatechange = null;
  MIC.stream.getTracks().forEach(t => { t.onended = t.onmute = t.onunmute = null; t.stop(); });
  try { MIC.ctx.close(); } catch {}
  MIC.ctx = null; MIC.src = null; MIC.stream = null; MIC.raw = null; MIC.chs = null; MIC.chan = 0; MIC.label = ''; MIC.rate = 0; MIC.missing = '';
  try { MIC.wake?.release?.(); } catch {} MIC.wake = null;
  micChanged();
}
// The system can take the microphone away (a call, another app, a suspended audio engine). Stop cleanly and say so.
const ERR_LOST = 'Microphone disconnected. Start listening again.';
function micLost() {
  if (!MIC.ctx) return;
  if (listenBusy) { setTimeout(micLost, 100); return; }
  if (!listening) return;
  listenStop(); $('errtext').textContent = ERR_LOST; $('err').hidden = false;
}
export function micMuteWatch() { // a short mute is only skipped; a long one, with the screen on, ends listening
  clearTimeout(MIC.lossT);
  MIC.lossT = setTimeout(() => { if (MIC.muted && !document.hidden) micLost(); }, 5000);
}
export function micCheck() {
  const c = MIC.ctx; clearTimeout(MIC.stateT);
  if (!c || c.state === 'running' || document.hidden) return; // a hidden page may be suspended for a while: check again when it comes back
  try { c.resume().catch(() => {}); } catch {}
  MIC.stateT = setTimeout(() => { if (MIC.ctx === c && c.state !== 'running' && !document.hidden) micLost(); }, 2000);
}
