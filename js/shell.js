// The app frame: tabs, the single listening state, status line, announcements, theme and night vision.
import { $, colorFor, load, readTokens, save, setT } from './util.js';
import { discl, drawRulers, openSheet, seg } from './widgets.js';
import { MIC, micAcquire, micCheck, micMuteWatch, micRelease } from './mic.js';
import { ctx, drawDial, drawTrace, lastDb, start, stop } from './meter.js';
import { bandForget, bandUI, drawView } from './bands.js';
import { playing } from './generator.js';
import { drawGen, genActive, kickGen } from './make.js';
import { ad, adActive, adStop } from './adaptive.js';
import { tunerDraw, tunerKick, tunerStart, tunerStop } from './tuner.js';
import { fd, findDraw, findEnter, findKeys, findStart, findStop } from './direction.js';
import { pfDraw, pfStart, pfStop } from './find.js';

// One shared listening state: a single LISTEN key controls the one microphone for MEASURE, TUNE and FIND.
export let listening = false, listenBusy = false;
const ERR_MIC = 'Allow microphone access for this site in your browser settings, then start listening again.';
export const showErr = () => { $('err').textContent = ERR_MIC; $('err').hidden = false; };
export function syncStatus() {
  $('statl').textContent = listening ? 'LISTENING' : playing ? 'PLAYING' : 'OFF'; $('statl').style.color = '';
  $('status').classList.toggle('on', listening || playing);
}
export function syncListen() {
  document.querySelectorAll('.listen').forEach(b => { b.textContent = listenBusy ? 'Starting' : listening ? 'Stop listening' : 'Listen'; b.setAttribute('aria-pressed', String(listening)); b.disabled = listenBusy; });
  keySync(); hintsSync();
}
// Where from has one main key: LISTEN, then SCAN once listening, with a small Stop beside it.
export function keySync() {
  const split = tab === 'find' && listening, go = $('go');
  $('keyrow').classList.toggle('where', split);
  go.classList.toggle('primary', !split);
  if (split) { go.textContent = 'Stop'; go.setAttribute('aria-label', 'Stop listening'); } else { go.removeAttribute('aria-label'); if (listening) go.textContent = 'Stop listening'; else go.textContent = listenBusy ? 'Starting' : 'Listen'; }
}
export async function listenStart() {
  if (listening || listenBusy) return;
  listenBusy = true; $('err').hidden = true; syncListen();
  if (tab === 'find' && fd.needPerm && fd.motion === 'ask') $('c-allow').onclick(); // asked inside the tap, as iOS requires
  try { await micAcquire('listen'); } catch (e) { listenBusy = false; syncListen(); showErr(); return; }
  listening = true;
  try { await start(); await tunerStart(); findStart(); pfStart(); }
  catch (e) { // undo the half-started state and say what went wrong
    listening = false; try { pfStop(); findStop(); tunerStop(); stop(); } catch {} micRelease('listen'); listenBusy = false; syncListen(); syncStatus();
    $('err').textContent = 'Could not start listening. Try again.' + (e && e.message ? ' (' + e.message + ')' : ''); $('err').hidden = false; return;
  }
  listenBusy = false; syncListen(); syncStatus();
}
export function listenStop() {
  if (!listening || listenBusy) return;
  ad.ownsMic = false; // listening ends here, so stopping adaptive must not try to end it again
  if (adActive()) adStop('Adaptive stopped because the microphone is off.');
  listening = false; pfStop(); findStop(); tunerStop(); stop(); micRelease('listen'); syncListen(); syncStatus();
}

// Theme (Auto follows the phone), and night-vision mode
let theme = load('theme', 'auto'); if (!['auto', 'light', 'dark'].includes(theme)) theme = 'auto';
if (theme !== 'auto') document.documentElement.setAttribute('data-theme', theme);
const metas = [...document.querySelectorAll('meta[name="theme-color"]')], metaOrig = metas.map(m => m.content);
const META_COL = { light: '#F3F3F3', dark: '#0A0A0A', night: '#060302' };
function syncMeta() {
  const night = document.documentElement.classList.contains('night');
  if (night || theme !== 'auto') { const c = night ? META_COL.night : META_COL[theme]; metas.forEach(m => m.content = c); }
  else metas.forEach((m, i) => m.content = metaOrig[i]);
}
const redraw = () => { readTokens(); drawDial(); drawTrace(); drawView(); if (genActive()) drawGen(); if (lastDb !== null) $('num').style.color = colorFor(lastDb); drawRulers(); tunerDraw(0); findDraw(); pfDraw(); };
export function setNight(on, persist) {
  document.documentElement.classList.toggle('night', on);
  $('nightset').setAttribute('aria-checked', on);
  syncMeta();
  if (persist) save('night', on);
  redraw();
}

// ===================== Tabs =====================
// Two tabs: LISTEN (How loud, What pitch, Where from) and MAKE. Inside, `tab` keeps the page names the drawing code uses:
// meter = How loud, freq and tuner = What pitch (FIND and TUNE), find = Where from, gen = Make.
const subTab = sub => sub === 'loud' ? 'meter' : sub === 'where' ? 'find' : pmode === 'tune' ? 'tuner' : 'freq';
const SUBS = ['loud', 'note', 'where'], TAB_SUB = { meter: 'loud', freq: 'note', tuner: 'note', find: 'where' };
let lsub = 'loud', topTab = 'listen';
let pmode = load('pmode', 'find'); if (pmode !== 'tune') pmode = 'find'; // What pitch opens on FIND
{ // Older versions stored one of four tab names. Read it once and write the new two-level choice.
  const raw = load('tab', null), ls = load('lsub', null);
  const OLD = { meter: ['listen', 'loud'], measure: ['listen', 'loud'], tuner: ['listen', 'note'], tune: ['listen', 'note'], find: ['listen', 'where'], gen: ['make', null], sound: ['make', null] };
  if (raw === 'listen' || raw === 'make') { topTab = raw; if (SUBS.includes(ls)) lsub = ls; }
  else if (OLD[raw]) { topTab = OLD[raw][0]; if (OLD[raw][1]) lsub = OLD[raw][1]; }
}
export let tab = topTab === 'make' ? 'gen' : subTab(lsub);
save('tab', topTab); save('lsub', lsub);
// One line under a display says what to do next. It goes once that has been done, so "Tap LISTEN" never shows while listening.
export function hintsSync() {
  $('h-loud').hidden = listening; $('h-make').hidden = playing;
  $('h-note').hidden = tab === 'tuner' ? listening : !listening;
  bandForget(); bandUI();
}
// Polite announcements, at most one every 2.5 s, only when the text changed.
let annT = 0, annLast = '';
export function announce(txt) { const n = performance.now(); if (!txt || txt === annLast || n - annT < 2500) return; annT = n; annLast = txt; $('srlive').textContent = txt; }
function topbarSync() { syncStatus(); $('status').setAttribute('aria-live', tab === 'gen' ? 'off' : 'polite'); }
export function updateChip(db) { // on MAKE the status shows the live level while listening
  if (db !== null && tab === 'gen' && ctx) { $('statl').textContent = db.toFixed(0) + ' ' + $('unit').textContent; $('statl').style.color = ''; }
  else if (db === null) topbarSync();
}
export function setTab(t, persist) {
  const prev = tab; tab = t;
  const mk = t === 'gen';
  $('view-listen').hidden = mk; $('view-make').hidden = !mk;
  if (!mk) {
    lsub = TAB_SUB[t];
    SUBS.forEach(n => { $('hero-' + n).hidden = n !== lsub; $('more-' + n).hidden = n !== lsub; });
    if (lsub === 'note') {
      const tune = t === 'tuner';
      $('pf-screen').hidden = tune; $('find-more').hidden = tune; $('tune-hero').hidden = !tune; $('tune-more').hidden = !tune;
      setT($('h-note'), tune ? 'Play a sustained note for a clearer reading.' : 'Tap either graph to select a pitch.');
    }
    $('lseg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === lsub)));
  }
  document.querySelectorAll('.tab').forEach(b => { if (b.dataset.tab === (mk ? 'make' : 'listen')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (persist) { save('tab', mk ? 'make' : 'listen'); if (!mk) save('lsub', lsub); }
  topbarSync(); hintsSync(); window.scrollTo(0, 0); findKeys(); redraw(); kickGen(); tunerKick(); if (t === 'find') findEnter();
}
// FIND or TUNE inside What pitch
let pmodeSync;

export function initShell() {
  document.querySelectorAll('.listen').forEach(b => b.addEventListener('click', () => listening ? listenStop() : listenStart()));
  discl('advbtn', 'advbox', 'disc_adv');
  $('nightset').onclick = () => setNight(!document.documentElement.classList.contains('night'), true);
  seg('themeseg', theme, v => { theme = v; if (v === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', v); save('theme', v); syncMeta(); redraw(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && MIC.ctx && !MIC.wake) { try { MIC.wake = await navigator.wakeLock?.request('screen'); } catch {} }
    if (document.visibilityState === 'hidden') MIC.wake = null;
    else { micCheck(); if (MIC.muted) micMuteWatch(); }
  });
  window.addEventListener('resize', () => { drawDial(); drawTrace(); drawView(); pfDraw(); });
  $('setbtn').onclick = e => openSheet('setsheet', e.currentTarget);
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab === 'make' ? 'gen' : subTab(lsub), true)));
  $('lseg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTab(subTab(b.dataset.v), true); });
  pmodeSync = seg('pseg', pmode, v => { pmode = v; save('pmode', v); setTab(v === 'tune' ? 'tuner' : 'freq', true); });
  $('pitch').onclick = () => { pmode = 'find'; save('pmode', pmode); pmodeSync(pmode); setTab('freq', true); };
}
