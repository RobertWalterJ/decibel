// The Log: snapshots of a reading, kept on this phone only, with a note, delete and undo, and CSV export.
import { $, K, esc, offKey, p2, toast } from './util.js';
import { closeSheets, openSheet, twoTap } from './widgets.js';
import { setTab, tab } from './shell.js';
import { levelSnap } from './meter.js';
import { pfSnap } from './find.js';
import { tunerSnap } from './tuner.js';

const KEY = K + 'log', CAP = 200, NOTE_MAX = 200;
const KINDS = { level: 'Level', find: 'Pitch, Find', tune: 'Pitch, Tune' };
const NOT_READ = 'The saved log could not be read, so nothing was changed.';
let unseen = false;

const valid = e => !!e && typeof e === 'object' && typeof e.id === 'string' && Number.isFinite(e.t) && !isNaN(new Date(e.t)) &&
  Object.prototype.hasOwnProperty.call(KINDS, e.kind) && typeof e.value === 'string';
// Read fresh every time. Entries that make no sense are kept aside and written back untouched; a value that cannot be read at all is never overwritten.
function read() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { return { items: [], bad: [], broken: true }; }
  if (raw === null) return { items: [], bad: [] };
  try {
    const o = JSON.parse(raw); if (o.v !== 1 || !Array.isArray(o.items)) throw new Error('shape');
    return { items: o.items.filter(valid).sort((a, b) => b.t - a.t), bad: o.items.filter(e => !valid(e)) };
  } catch { return { items: [], bad: [], broken: true }; }
}
function write(log) { // its own try and catch: a full store must be reported, not swallowed
  try { localStorage.setItem(KEY, JSON.stringify({ v: 1, items: [...log.items, ...log.bad] })); return true; } catch { return false; }
}

// ---- words ----
const when = t => {
  const d = new Date(t);
  return new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
};
const name = e => e.value + ', ' + when(e.t);

// ---- taking a snapshot ----
const faceText = () => $('tune-hero').hidden ? $('pf-num').textContent : $($('tc-screen').hidden ? 'tn-l' : 'tc-name').textContent;
function buttonsSync() { // off while the face shows no reading
  $('snap-level').disabled = $('num').textContent === '--';
  $('snap-pitch').disabled = faceText() === '--';
}
function snapshot(kind) {
  const s = kind === 'level' ? levelSnap() : tab === 'tuner' ? tunerSnap() : pfSnap();
  if (!s) { toast('No reading to save yet'); return; }
  const log = read();
  if (log.broken) { toast(NOT_READ); return; }
  if (log.items.length >= CAP) { openSheet('logfull', $(kind === 'level' ? 'snap-level' : 'snap-pitch')); return; } // never drop an old one to make room
  const t = Date.now(), mic = s.mic || offKey;
  log.items.unshift({ id: t.toString(36) + '-' + Math.random().toString(36).slice(2, 7), t, kind: s.kind || kind, value: s.value, sub: s.sub, note: '',
    mic: mic === 'default' ? 'Phone default' : mic, spark: s.spark, mark: s.mark });
  if (!write(log)) { toast('Not saved. This phone’s storage is full.'); return; }
  unseen = true; badge();
  toast('Saved to Log', { label: 'View', run: () => { setTab('log', true); document.querySelector('.tab[data-tab="log"]').focus({ preventScroll: true }); } }, 'Saved to Log: ' + s.value);
}
function badge() {
  const on = unseen && tab !== 'log';
  $('logbadge').hidden = !on; $('lognew').hidden = !on;
}

// ---- the list ----
// A thumbnail is 48 numbers from 0 to 255, drawn as one line, so it follows the theme without being redrawn.
function spark(e) {
  const v = Array.isArray(e.spark) ? e.spark.slice(0, 48).map(n => Math.max(0, Math.min(255, Number(n) || 0))) : [];
  if (v.length < 2) return '';
  const x = i => +(i / (v.length - 1) * 100).toFixed(2), y = n => +(46 - n / 255 * 44).toFixed(2);
  const m = Number.isInteger(e.mark) && e.mark >= 0 && e.mark < v.length ? '<path class="mk" d="M' + x(e.mark) + ' 46V' + y(v[e.mark]) + '"/>' : '';
  return '<svg class="spark" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">' + m + '<polyline points="' + v.map((n, i) => x(i) + ',' + y(n)).join(' ') + '"/></svg>';
}
const TRASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>';
function render() {
  const log = read(), n = log.items.length;
  $('logcount').textContent = n >= CAP ? n + ' of ' + CAP + ', full' : n + (n === 1 ? ' snapshot' : ' snapshots');
  $('logbroken').hidden = !log.broken;
  $('logempty').hidden = n > 0 || !!log.broken;
  $('loglist').hidden = !n;
  $('logcsv').disabled = !n; $('logclear').disabled = !n && !log.broken;
  $('loglist').innerHTML = log.items.map(e => '<li data-id="' + esc(e.id) + '">' +
    '<div class="logm"><span class="lab">' + KINDS[e.kind] + ' · ' + esc(when(e.t)) + '</span><button class="iconbtn logdel" type="button" aria-label="Delete snapshot, ' + esc(name(e)) + '">' + TRASH + '</button></div>' +
    '<div class="logr"><div class="logt"><p class="logv">' + esc(e.value) + '</p><p class="logs">' + esc(e.sub || '') + '</p>' +
    (e.mic && e.mic !== 'Phone default' ? '<p class="logs lab">' + esc(e.mic) + '</p>' : '') + '</div>' + spark(e) + '</div>' +
    '<textarea class="logn" rows="1" maxlength="' + NOTE_MAX + '" autocomplete="off" placeholder="Add a note" aria-label="Note for ' + esc(name(e)) + '">' + esc(e.note || '') + '</textarea></li>').join('');
}
export function logShow() { unseen = false; badge(); render(); }

function setNote(id, text) {
  const log = read(), e = log.items.find(x => x.id === id); if (!e) return;
  e.note = text.slice(0, NOTE_MAX);
  if (!write(log)) toast('The note was not saved. This phone’s storage is full.');
}
function remove(id, byKey) {
  const log = read(), i = log.items.findIndex(x => x.id === id); if (i < 0) return;
  const [gone] = log.items.splice(i, 1);
  if (!write(log)) return;
  render();
  toast('Snapshot deleted', { label: 'Undo', run: () => restore(gone) });
  const next = $('loglist').querySelectorAll('.logdel');
  // from the keyboard, Undo is the next thing to offer; otherwise stay in the list
  const to = byKey ? $('toast').querySelector('button') : next[Math.min(i, next.length - 1)] || document.querySelector('.tab[data-tab="log"]');
  to.focus({ preventScroll: true });
}
function restore(e) {
  const log = read(); if (log.broken || log.items.some(x => x.id === e.id)) return;
  log.items.push(e); log.items.sort((a, b) => b.t - a.t);
  if (!write(log)) { toast('Not restored. This phone’s storage is full.'); return; }
  render();
  const li = [...$('loglist').children].find(x => x.dataset.id === e.id);
  if (li && tab === 'log') li.querySelector('.logdel').focus({ preventScroll: true });
}
function clearAll() { // only ever by a second tap
  try { localStorage.removeItem(KEY); } catch {}
  render(); toast('Log cleared');
}

// ---- export ----
// Every field is quoted, and one that a spreadsheet would read as a formula gets a leading apostrophe.
const field = v => { let s = String(v === undefined || v === null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = '\'' + s; return '"' + s.replace(/"/g, '""') + '"'; };
function exportCsv() {
  const log = read();
  if (!log.items.length) { toast('Nothing to export yet'); return; }
  const d = new Date(), file = 'decibel-log-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.csv';
  const rows = [['time', 'kind', 'value', 'detail', 'note', 'microphone'], ...log.items.map(e => [new Date(e.t).toISOString(), e.kind, e.value, e.sub, e.note, e.mic])];
  // the byte order mark lets spreadsheets read the sharps and dots
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map(r => r.map(field).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000); toast('Saved ' + file);
}

export function initLog() {
  $('snap-level').onclick = () => snapshot('level');
  $('snap-pitch').onclick = () => snapshot('pitch');
  const watch = new MutationObserver(buttonsSync);
  ['num', 'pf-num', 'tn-l', 'tc-name'].forEach(id => watch.observe($(id), { childList: true, characterData: true, subtree: true }));
  ['tune-hero', 'tc-screen'].forEach(id => watch.observe($(id), { attributes: true, attributeFilter: ['hidden'] }));
  buttonsSync();
  $('loglist').addEventListener('input', e => { const li = e.target.closest('li'); if (li) setNote(li.dataset.id, e.target.value); });
  // a note is one line of thought that may wrap; Enter finishes it
  $('loglist').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.logn')) { e.preventDefault(); e.target.blur(); } });
  $('loglist').addEventListener('click', e => { const b = e.target.closest('.logdel'); if (b) remove(b.closest('li').dataset.id, e.detail === 0); });
  $('logcsv').onclick = $('lfcsv').onclick = exportCsv;
  $('logclear').onclick = () => twoTap($('logclear'), 'Delete all', 'Tap again to delete all', clearAll, 'delete every snapshot');
  $('lfclear').onclick = () => twoTap($('lfclear'), 'Delete all snapshots', 'Tap again to delete all', () => { closeSheets(); clearAll(); }, 'delete every snapshot');
  $('lfview').onclick = () => { closeSheets(); setTab('log', true); };
  // another window of the app may have changed the log
  window.addEventListener('storage', e => { if (e.key === KEY && tab === 'log') render(); });
}
