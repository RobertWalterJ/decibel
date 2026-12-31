// The one microphone stream and AudioContext shared by every Listen screen, and what happens when the system takes it away.
import { $ } from './util.js';
import { listenBusy, listenStop, listening } from './shell.js';

// One microphone stream and one AudioContext, shared by the meter and the tuner (echo cancellation, noise suppression and AGC off).
export const MIC = { ctx: null, stream: null, src: null, raw: null, chs: null, chan: 0, users: new Set(), pending: null, wake: null, muted: false, lossT: 0, stateT: 0 };
// Both microphone taps (echo test and tuner) use this one worklet file.
export const CAPTURE_WORKLET = new URL('./capture-worklet.js', import.meta.url);
export async function micAcquire(who) {
  if (!MIC.ctx) {
    if (!MIC.pending) MIC.pending = (async () => {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } } });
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
  MIC.ctx = null; MIC.src = null; MIC.stream = null; MIC.raw = null; MIC.chs = null; MIC.chan = 0;
  try { MIC.wake?.release?.(); } catch {} MIC.wake = null;
}
// The system can take the microphone away (a call, another app, a suspended audio engine). Stop cleanly and say so.
const ERR_LOST = 'Microphone disconnected. Start listening again.';
function micLost() {
  if (!MIC.ctx) return;
  if (listenBusy) { setTimeout(micLost, 100); return; }
  if (!listening) return;
  listenStop(); $('err').textContent = ERR_LOST; $('err').hidden = false;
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
