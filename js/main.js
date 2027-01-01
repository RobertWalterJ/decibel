// Entry point: starts each module in order, then the first screen, the install prompt and the service worker.
import { $, FIXCAP, K, NBOOST, TEST, bandDb, load, readTokens, save } from './util.js';
import { initWidgets } from './widgets.js';
import { MIC } from './mic.js';
import { initSheets } from './sheet.js';
import { initShell, listening, setNight, setTab, syncListen, tab } from './shell.js';
import { initMeter, aChain, drawDial, drawTrace, syncHold } from './meter.js';
import { initBands, bandP, drawView } from './bands.js';
import { initEcho, E, analyzeRT60, echoUI } from './echo.js';
import { initGenerator, A, COLORS, G, applyNoise, buildGraph, limiterCurve, noiseBuffer, noiseBufs, nvoice, playing,
  syncPlayKey, warmNoise } from './generator.js';
import { initMake, drawGen, genActive, makeSync, noiseSync, renderPresets, syncCtl, syncDisplay, syncLayers, syncVol } from './make.js';
import { initAdaptive, AD_CAL_GAIN, ad, adUi } from './adaptive.js';
import { initTimer, sl, slRender, slStart } from './timer.js';
import { findPeak } from './dsp.js';
import { initTuner, buildStrings, renderChord, renderNote, renderParts, syncTunerUI } from './tuner.js';
import { initDirection, findInit } from './direction.js';
import { initFind, pfUi } from './find.js';
import { initMicPick } from './micpick.js';
import { initLog } from './log.js';

// Each module binds its own controls, in this order.
initWidgets(); initSheets(); initShell(); initMeter(); initBands(); initEcho(); initGenerator(); initMake(); initAdaptive(); initTimer(); initTuner(); initDirection(); initFind(); initMicPick(); initLog();

if (TEST) window.__decibel = { analyzeRT60, bands: () => bandP && bandP.map(bandDb), showEcho: (x, sr) => { E.res = analyzeRT60(x, sr); E.state = 'done'; echoUI(); } }; // test hook

if (TEST) Object.assign(window.__decibel, { // test hooks for adaptive noise and the sleep timer
  adState: () => ({ genP: ad.genP, probes: ad.probes, probing: !!ad.probe, phase: ad.phase, msg: ad.msg, k: ad.k, lam: ad.lam, rho: ad.rho, bg: ad.bg, sA: ad.sA, sB: ad.sB, out: ad.out, Lout: ad.Lout, want: ad.want, v: ad.v, cant: ad.cant, night: ad.night, mode: ad.mode, off: ad.off, userOff: ad.userOff, before: ad.before, gain: A ? A.master.gain.value * A.adg.gain.value * A.nGain.gain.value : 0, target: ad.target, ceil: ad.ceil,
    adg: A ? A.adg.gain.value : null, master: A ? A.master.gain.value : null, wet: A ? A.wet.gain.value : null, dry: A ? A.dry.gain.value : null, nGain: A ? A.nGain.gain.value : null }),
  adTest: (kv, bg, leaky) => { ad.test = { kv, bg: bg || 0, leaky: !!leaky }; }, adBg: v => { if (ad.test) ad.test.bg = v; }, adTimeScale: n => { ad.ts = n; },
  sleepStart: ms => slStart(ms), adKv: v => { if (ad.test) ad.test.kv = v; }, findPeak,
  mic: () => ({ open: !!MIC.ctx, users: [...MIC.users], wake: !!MIC.wake, listening, probes: ad.probes, track: MIC.stream ? MIC.stream.getAudioTracks()[0] : null }),
  aResponse: freqs => { const c = new OfflineAudioContext(1, 1, 48000), hz = Float32Array.from(freqs), db = freqs.map(() => 0); aChain(c).forEach(n => { if (!n.getFrequencyResponse) { db.forEach((_, i) => db[i] += 20 * Math.log10(n.gain.value)); return; } const m = new Float32Array(hz.length), p = new Float32Array(hz.length); n.getFrequencyResponse(hz, m, p); m.forEach((v, i) => db[i] += 20 * Math.log10(v)); }); return db; },
  noiseState: () => ({ noise: JSON.parse(JSON.stringify(G.noise)), gains: A ? Object.fromEntries(COLORS.map(c => [c, A.bw[c].gain.value])) : null, voices: nvoice ? Object.keys(nvoice.src) : null, ctxLatency: A ? A.ctx.baseLatency : null, bufs: Object.keys(noiseBufs), sr: A ? A.ctx.sampleRate : null, nb: NBOOST, calGain: AD_CAL_GAIN, fixcap: FIXCAP }),
  limiterCurve,
  renderNoise: async (secs, o) => { // offline render of the real noise graph at the given master and level: RMS and peak of the output, and how many samples hit full scale
    o = o || {}; const sr = 48000, oc = new OfflineAudioContext(2, sr * secs, sr), O = buildGraph(oc, oc.destination);
    O.master.gain.value = o.vol === undefined ? 1 : o.vol; O.nGain.gain.value = o.level === undefined ? 1 : o.level; O.adg.gain.value = o.adg === undefined ? 1 : o.adg; applyNoise(O, true);
    COLORS.forEach(col => { if (G.noise.mix[col] > 0) { const s = oc.createBufferSource(); s.buffer = noiseBuffer(col); s.loop = true; s.connect(O.bw[col]); s.start(0, 1); } });
    const r = await oc.startRendering(); let sum = 0, pk = 0, full = 0, n = 0, skip = sr; // skip the first second
    for (let ch = 0; ch < 2; ch++) { const d = r.getChannelData(ch); for (let i = skip; i < d.length; i++) { const v = d[i]; sum += v * v; n++; const a = Math.abs(v); if (a > pk) pk = a; if (a >= 0.9999) full++; } }
    return { rmsDb: +(10 * Math.log10(sum / n)).toFixed(2), peak: +pk.toFixed(4), fullScale: full };
  },
  state: () => ({ playing, master: A ? A.master.gain.value : null, ctx: A ? A.ctx.state : null, sleepOn: sl.on, sleepRemMs: sl.on ? sl.end - Date.now() : 0, fade: sl.fade, nightClass: document.documentElement.classList.contains('night') })
});

buildStrings(); syncTunerUI(); renderNote(null); renderChord(); renderParts();
pfUi();

renderPresets(); syncVol(); syncPlayKey(); readTokens(); syncDisplay(); syncCtl(); syncLayers(); makeSync();
adUi(); slRender(); noiseSync(); warmNoise();
syncHold(); findInit();

['aimOn', 'target', 'welcomed', 'hints'].forEach(k => { try { localStorage.removeItem(K + k); } catch {} }); // from removed features

// Install prompt
let deferred = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const dismissedRecently = () => { const t = load('installDismissed', 0); return typeof t === 'number' && Date.now() - t < 14 * 864e5; };
const showInstall = () => { $('install').hidden = !(deferred && !standalone() && !dismissedRecently()); drawDial(); drawTrace(); };
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; showInstall(); });
window.addEventListener('appinstalled', () => { deferred = null; showInstall(); });
$('installbtn').onclick = async () => {
  if (!deferred) return;
  try { deferred.prompt(); await deferred.userChoice; } catch {}
  deferred = null; showInstall();
};
$('installx').onclick = () => { save('installDismissed', Date.now()); $('install').hidden = true; };

setTab(tab, false);
setNight(load('night', false) === true, false);
syncListen();
// Updates: the new service worker takes over at once (skipWaiting, clients.claim). If this page was already
// controlled by an older one, offer a reload rather than reloading mid-measurement. An app left open in the
// background asks for updates when it comes back to the front, at most every 30 minutes.
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) $('upd').hidden = false; });
  $('updbtn').onclick = () => location.reload();
  navigator.serviceWorker.register('sw.js', { scope: './' }).then(reg => {
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 30 * 60e3) return;
      lastCheck = Date.now(); reg.update().catch(() => {});
    });
  }).catch(() => {});
}
if (document.fonts?.ready) document.fonts.ready.then(() => { drawDial(); drawTrace(); drawView(); if (genActive()) drawGen(); });
