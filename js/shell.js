// The app frame: tabs, the single listening state, header mic status, banners, announcements, theme and night vision.
import { $, colorFor, load, readTokens, reduced, save, setT } from './util.js';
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
import { drawerScreen, openPanel } from './sheet.js';
import { logShow } from './log.js';

// One shared listening state: a single Listen pill controls the one microphone for Level, Pitch and Direction.
export let listening = false, listenBusy = false;
const ERR_MIC = 'Allow microphone access for this site in your browser settings, then start listening again.';
const showMsg = msg => { $('errtext').textContent = msg; $('err').hidden = false; };
export const showErr = () => showMsg(ERR_MIC);
// The header chip always reports the microphone. While it is on, the chip is also the button that stops it, on every screen.
function chip(text) {
  const el = $('status');
  setT($('statl'), text);
  el.classList.toggle('on', listening || playing);
  el.setAttribute('aria-disabled', String(!listening)); el.tabIndex = listening ? 0 : -1;
  if (listening) el.setAttribute('aria-label', 'Stop listening'); else el.removeAttribute('aria-label');
}
export function syncStatus() {
  const text = listening ? (playing ? 'Listening, playing' : 'Listening') : playing ? 'Playing' : 'Off';
  chip(text); setT($('statsr'), text);
}
// The docked pill: LISTEN on Level, Pitch and Direction. One microphone and one state for all three.
export function syncListen() {
  document.querySelectorAll('.listen').forEach(b => { b.classList.toggle('on', listening); b.disabled = listenBusy; });
  $('lv-hold').disabled = !listening;
  keySync(); hintsSync();
}
// Direction has one main key: LISTEN, then SCAN once listening, with a round Stop beside it.
export function keySync() {
  const split = tab === 'find' && listening, go = $('go');
  $('keyrow').classList.toggle('where', split);
  go.classList.toggle('on', listening && !split);
  setT($('gol'), listenBusy ? 'Starting' : listening ? 'Listening' : 'Listen');
  if (listening) go.setAttribute('aria-label', 'Stop listening'); else go.removeAttribute('aria-label');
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
    showMsg('Could not start listening. Try again.' + (e && e.message ? ' (' + e.message + ')' : '')); return;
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
export const redraw = () => { readTokens(); drawDial(); drawTrace(); drawView(); if (genActive()) drawGen(); if (lastDb !== null) $('num').style.color = colorFor(lastDb); drawRulers(); tunerDraw(0); findDraw(); pfDraw(); };
export function setNight(on, persist) {
  document.documentElement.classList.toggle('night', on);
  $('nightset').setAttribute('aria-checked', on);
  syncMeta();
  if (persist) save('night', on);
  redraw();
}

// ===================== Tabs =====================
// The tab bar has Level, Pitch, Direction, Sound and Log. Inside, `tab` keeps the page names the drawing code uses:
// meter = Level, freq and tuner = Pitch (FIND and TUNE), find = Direction, gen = Sound, log = Log.
// Saved state keeps its older form: tab is 'listen', 'make' or 'log', lsub is which of the three listening screens.
const subTab = sub => sub === 'loud' ? 'meter' : sub === 'where' ? 'find' : pmode === 'tune' ? 'tuner' : 'freq';
const SUBS = ['loud', 'note', 'where'], TAB_SUB = { meter: 'loud', freq: 'note', tuner: 'note', find: 'where' };
const NAV_SUB = { level: 'loud', pitch: 'note', dir: 'where' };
const NAV_ORDER = ['level', 'pitch', 'dir', 'sound', 'log'];
const navOf = t => t === 'gen' ? 'sound' : t === 'log' ? 'log' : Object.keys(NAV_SUB).find(k => NAV_SUB[k] === TAB_SUB[t]);
let lsub = 'loud', topTab = 'listen';
let pmode = load('pmode', 'find'); if (pmode !== 'tune') pmode = 'find'; // Pitch opens on FIND
{ // Older versions stored one of four tab names. Read it once and write the new two-level choice.
  const raw = load('tab', null), ls = load('lsub', null);
  const OLD = { meter: ['listen', 'loud'], measure: ['listen', 'loud'], tuner: ['listen', 'note'], tune: ['listen', 'note'], find: ['listen', 'where'], gen: ['make', null], sound: ['make', null] };
  if (raw === 'listen' || raw === 'make' || raw === 'log') { topTab = raw; if (SUBS.includes(ls)) lsub = ls; }
  else if (OLD[raw]) { topTab = OLD[raw][0]; if (OLD[raw][1]) lsub = OLD[raw][1]; }
}
export let tab = topTab === 'make' ? 'gen' : topTab === 'log' ? 'log' : subTab(lsub);
save('tab', topTab); save('lsub', lsub);
// One line under a display says what to do next. It goes once that has been done, so a "start listening" hint never shows while listening.
export function hintsSync() {
  $('h-loud').hidden = listening; $('h-make').hidden = playing; $('h-where').hidden = listening;
  $('h-note').hidden = tab === 'tuner' ? listening : !listening;
  bandForget(); bandUI();
}
// Polite announcements, at most one every 2.5 s, only when the text changed.
let annT = 0, annLast = '';
export function announce(txt) { const n = performance.now(); if (!txt || txt === annLast || n - annT < 2500) return; annT = n; annLast = txt; $('srlive').textContent = txt; }
export function updateChip(db) { // on Sound the chip shows the live level while listening
  if (db !== null && tab === 'gen' && ctx) chip(db.toFixed(0) + ' ' + $('unit').textContent);
  else if (db === null) syncStatus();
}
export function setTab(t, persist) {
  const was = navOf(tab);
  tab = t;
  const mk = t === 'gen', lg = t === 'log';
  $('view-listen').hidden = mk || lg; $('view-make').hidden = !mk; $('view-log').hidden = !lg;
  if (!mk && !lg) {
    lsub = TAB_SUB[t];
    SUBS.forEach(n => { $('hero-' + n).hidden = n !== lsub; $('more-' + n).hidden = n !== lsub; });
    if (lsub === 'note') {
      const tune = t === 'tuner';
      $('pf-screen').hidden = tune; $('tune-hero').hidden = !tune; $('find-more').hidden = tune; $('tune-more').hidden = !tune;
      $('pf-chips').hidden = tune; $('tn-chips').hidden = !tune;
      $('hero-note').classList.toggle('is-tune', tune); $('more-note').classList.toggle('is-tune', tune);
      setT($('h-note'), tune ? 'Play a sustained note for a clearer reading.' : 'Tap either graph to select a pitch.');
    }
  }
  // Banners sit between the title and the face of whichever screen is open.
  const hero = lg ? $('view-log').querySelector('.logpage') : mk ? $('view-make').querySelector('.hero') : $('hero-' + lsub);
  hero.querySelector('.slot').append($('banners'));
  document.body.dataset.screen = t;
  const nav = navOf(t);
  document.querySelectorAll('.tab').forEach(b => { if (b.dataset.tab === nav) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (persist) { save('tab', lg ? 'log' : mk ? 'make' : 'listen'); if (!mk && !lg) save('lsub', lsub); }
  // the new screen slides in from the side its tab is on; only transform and opacity move
  document.querySelectorAll('.enter').forEach(el => el.classList.remove('enter'));
  if (persist && nav !== was && !reduced.matches) {
    hero.style.setProperty('--from', (NAV_ORDER.indexOf(nav) > NAV_ORDER.indexOf(was) ? 24 : -24) + 'px');
    hero.classList.add('enter'); hero.addEventListener('animationend', () => hero.classList.remove('enter'), { once: true });
  }
  if (lg) logShow();
  syncStatus(); hintsSync(); window.scrollTo(0, 0); findKeys(); drawerScreen(); redraw(); kickGen(); tunerKick(); if (t === 'find') findEnter();
}
// Brings a detail panel into view, and moves focus to its tab for keyboard and screen reader users.
export const showPanel = el => openPanel(el);
// FIND or TUNE inside Pitch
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
  document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab === 'sound' ? 'gen' : b.dataset.tab === 'log' ? 'log' : subTab(NAV_SUB[b.dataset.tab]), true)));
  $('status').addEventListener('click', () => { if (listening) listenStop(); });
  $('errretry').onclick = () => { $('err').hidden = true; listenStart(); };
  $('errx').onclick = () => { $('err').hidden = true; };
  $('aboutbtn').onclick = e => openSheet('absheet', e.currentTarget);
  pmodeSync = seg('pseg', pmode, v => { pmode = v; save('pmode', v); setTab(v === 'tune' ? 'tuner' : 'freq', true); });
  $('pitch').onclick = () => { pmode = 'find'; save('pmode', pmode); pmodeSync(pmode); setTab('freq', true); };
}
