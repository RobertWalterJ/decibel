// The detail sheets: one under each screen, with drag, spring, section tabs, focus handling and the side panel in landscape.
// Also the arrow keys for every tab list, the info popovers and the octave band keys. In code a sheet is a "drawer";
// "sheet" in the markup and in widgets.js means a dialog.
import { $, load, reduced, save } from './util.js';
import { redraw } from './shell.js';
import { setPartsOn } from './tuner.js';

const side = matchMedia('(orientation:landscape) and (max-height:500px)'); // the sheet is a fixed panel beside the face
const DIALOG = '.scrim:not([hidden])';
const drawers = [];
let openD = null, returnTo = null, memory = {}, pop = null;

const shown = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert]');
const heroes = () => document.querySelectorAll('.hero');
const keyOf = d => d.el.id === 'more-note' ? (d.el.classList.contains('is-tune') ? 'tune' : 'pitch') : d.key;
const drawerOf = el => drawers.find(d => d.el === el.closest('.drawer'));
// the drawer of the screen that is showing
const current = () => drawers.find(d => !d.el.closest('[hidden]'));

// ---- tabs ----
// Arrow keys, Home and End for a tab list: the chosen tab follows the focus.
function tabKeys(list, choose) {
  list.addEventListener('keydown', e => {
    const tabs = [...list.querySelectorAll('[role="tab"]')].filter(t => !t.hidden);
    let i = tabs.indexOf(e.target.closest('[role="tab"]'));
    if (i < 0) return;
    if (e.key === 'ArrowRight') i = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') i = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = tabs.length - 1;
    else return;
    e.preventDefault(); choose(tabs[i]); tabs[i].focus();
  });
}
const available = (d, p) => !p.parentElement.closest('.dscroll [hidden]') &&
  !(p.id === 'src-panel' && d.el.classList.contains('is-tune') && !d.el.classList.contains('alarm'));
function chosen(d) {
  const ok = d.panels.filter(p => available(d, p)), want = memory[keyOf(d)] || (keyOf(d) === 'tune' ? 'tp-wrap' : null);
  return ok.find(p => p.id === want) || ok[0];
}
// Which tabs exist, which is chosen, and what that switches on.
function sync(d) {
  const cur = chosen(d);
  d.panels.forEach((p, i) => {
    const t = d.tabs[i], on = p === cur;
    t.hidden = !available(d, p); t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
    p.classList.toggle('off', !on);
  });
  const mark = d.el.querySelector('#shapemark');
  if (mark) d.el.querySelector('#tab-p-shape .suf').textContent = mark.hidden ? '' : ' · ' + mark.textContent;
  partsSync();
}
// The overtones are worked out only while their panel can be seen.
function partsSync() {
  const d = drawers.find(x => x.el.id === 'more-note');
  setPartsOn(!d.el.hidden && d.el.classList.contains('is-tune') && (side.matches || openD === d) && chosen(d).id === 'tp-wrap');
}
function keepInView(d) {
  const t = d.tabs.find(x => x.getAttribute('aria-selected') === 'true'); if (!t) return;
  const l = d.list, left = t.offsetLeft - l.offsetLeft, right = left + t.offsetWidth;
  if (left < l.scrollLeft) l.scrollLeft = left; else if (right > l.scrollLeft + l.clientWidth) l.scrollLeft = right - l.clientWidth;
}
function select(d, panel) {
  if (chosen(d) !== panel) {
    memory[keyOf(d)] = panel.id; save('sheet', memory);
    sync(d); d.scroll.scrollTop = 0; closePop(); redraw();
  }
  keepInView(d);
}

// ---- open, close and the spring ----
const closedY = d => d.el.offsetHeight - d.head.offsetHeight - (d.el.closest('#view-make') ? 0 : $('keyrow').offsetHeight);
const yNow = d => new DOMMatrixReadOnly(getComputedStyle(d.el).transform).m42;
const place = (d, y) => {
  d.el.style.transform = 'translateY(' + y + 'px)';
  const c = closedY(d); $('drawerscrim').style.opacity = c > 0 ? Math.max(0, Math.min(1, 1 - y / c)) : 0;
};
function rest(d) {
  cancelAnimationFrame(d.raf); d.raf = 0; d.el.style.transform = '';
  d.el.classList.remove('moving');
  const on = d.el.classList.contains('open');
  $('drawerscrim').style.opacity = ''; $('drawerscrim').hidden = !openD;
  if (!on) d.scroll.scrollTop = 0;
}
// A damped spring from where the sheet is to where it belongs.
function spring(d, from) {
  cancelAnimationFrame(d.raf);
  if (reduced.matches) { rest(d); return; }
  const target = d.el.classList.contains('open') ? 0 : closedY(d);
  let y = from, v = 0;
  d.el.classList.add('moving'); place(d, y);
  const step = () => {
    v = (v + (target - y) * 0.09) * 0.72; y += v;
    if (Math.abs(v) > 0.4 || Math.abs(target - y) > 0.6) { place(d, y); d.raf = requestAnimationFrame(step); }
    else rest(d);
  };
  d.raf = requestAnimationFrame(step);
}
function setOpen(d, open, from) {
  openD = open ? d : openD === d ? null : openD;
  d.el.classList.toggle('open', open);
  d.grab.setAttribute('aria-expanded', String(open));
  d.grab.setAttribute('aria-label', (open ? 'Collapse ' : 'Expand ') + d.el.dataset.label.toLowerCase());
  heroes().forEach(h => { h.inert = !!openD; });
  if (open) $('drawerscrim').hidden = false;
  $('drawerscrim').style.pointerEvents = openD ? '' : 'none'; // a closing sheet never swallows the next tap
  $('playrow').hidden = !(openD && openD.el.closest('#view-make'));
  closePop(); partsSync();
  if (from === null) rest(d); else spring(d, from);
}
function open(d, { opener = null, focus = true } = {}) {
  if (side.matches) { if (focus) d.tabs.find(t => t.tabIndex === 0).focus(); return; }
  if (openD !== d) {
    if (openD) setOpen(openD, false, null);
    returnTo = opener;
    setOpen(d, true, yNow(d));
    redraw();
  }
  keepInView(d);
  if (focus) d.tabs.find(t => t.tabIndex === 0).focus({ preventScroll: true });
}
function close(d, { focus = true, animate = true, from } = {}) {
  const y = from === undefined ? yNow(d) : from, had = d.el.contains(document.activeElement);
  setOpen(d, false, animate ? y : null);
  const back = returnTo; returnTo = null;
  if (focus || had) (shown(back) ? back : d.grab).focus({ preventScroll: true });
}

// Brings a panel (or a screen's sheet, at its remembered tab) into view and moves focus to its tab.
export function openPanel(el) {
  const d = drawerOf(el) || drawers.find(x => x.el === el); if (!d) return;
  const from = document.activeElement;
  sync(d);
  const panel = d.panels.find(p => p === el);
  if (panel && available(d, panel)) select(d, panel);
  open(d, { opener: from && from !== document.body && !d.el.contains(from) ? from : null });
}
// Called when the screen changes: every sheet closes and shows the tabs that belong there.
export function drawerScreen() {
  if (!drawers.length) return;
  const inside = drawers.some(d => d.el.contains(document.activeElement));
  if (openD) { returnTo = null; setOpen(openD, false, null); }
  drawers.forEach(sync);
  if (inside) document.querySelector('.tab[aria-current="page"]').focus({ preventScroll: true });
}

function build(el) {
  const head = document.createElement('div'), grab = document.createElement('button'), list = document.createElement('div'), scroll = document.createElement('div');
  const key = { 'more-loud': 'level', 'more-note': 'pitch', 'more-where': 'dir', 'pane-noise': 'noise', 'pane-tone': 'tone' }[el.id];
  scroll.className = 'dscroll'; scroll.id = el.id + '-body';
  scroll.append(...el.childNodes);
  head.className = 'dhead'; list.className = 'dtabs'; list.setAttribute('role', 'tablist'); list.setAttribute('aria-label', el.dataset.label);
  grab.type = 'button'; grab.className = 'grab'; grab.setAttribute('aria-controls', scroll.id); grab.setAttribute('aria-expanded', 'false');
  grab.setAttribute('aria-label', 'Expand ' + el.dataset.label.toLowerCase());
  head.append(grab, list); el.append(head, scroll); el.classList.add('drawer'); el.setAttribute('role', 'region'); el.setAttribute('aria-label', el.dataset.label);
  const d = { el, key, head, grab, list, scroll, panels: [...scroll.querySelectorAll('[data-title]')], raf: 0 };
  d.tabs = d.panels.map(p => {
    const t = document.createElement('button');
    t.type = 'button'; t.id = 'tab-' + p.id; t.setAttribute('role', 'tab'); t.setAttribute('aria-controls', p.id);
    t.append(p.dataset.title);
    const suf = document.createElement('span'); suf.className = 'suf'; t.append(suf);
    p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', t.id); p.tabIndex = 0;
    list.append(t);
    return t;
  });

  let drag = null, dragged = false;
  grab.addEventListener('click', () => {
    if (dragged) return;
    if (openD === d) close(d); else { open(d, { opener: grab }); }
  });
  list.addEventListener('click', e => {
    const t = e.target.closest('[role="tab"]'); if (!t || dragged) return;
    select(d, d.panels[d.tabs.indexOf(t)]);
    if (openD !== d && !side.matches) { open(d, { focus: false }); t.focus({ preventScroll: true }); }
  });
  tabKeys(list, t => select(d, d.panels[d.tabs.indexOf(t)]));

  // drag from anywhere on the head; move and up are watched on the window, so a fast flick still counts
  head.addEventListener('pointerdown', e => {
    dragged = false;
    if (side.matches || e.button > 0) return;
    drag = { id: e.pointerId, y0: e.clientY, last: e.clientY, t: e.timeStamp, vel: 0, base: 0, y: 0 };
  });
  window.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if (!dragged) {
      if (Math.abs(dy) < 6) return;
      dragged = true; drag.base = yNow(d); cancelAnimationFrame(d.raf);
      d.el.classList.add('moving'); $('drawerscrim').hidden = false;
    }
    const c = closedY(d);
    let y = drag.base + dy; if (y < 0) y /= 4; if (y > c) y = c + (y - c) / 4;
    drag.vel = (e.clientY - drag.last) / Math.max(1, e.timeStamp - drag.t); drag.last = e.clientY; drag.t = e.timeStamp; drag.y = y;
    place(d, y);
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const g = drag; drag = null;
    if (!dragged) return;
    const up = e.type !== 'pointercancel' && e.timeStamp - g.t < 120 && Math.abs(g.vel) > 0.4 ? g.vel < 0 : g.y < closedY(d) / 2;
    if (up) {
      if (openD === d) spring(d, g.y); else { returnTo = null; setOpen(d, true, g.y); redraw(); d.tabs.find(t => t.tabIndex === 0).focus({ preventScroll: true }); }
    } else if (openD === d) close(d, { from: g.y });
    else { openD = null; setOpen(d, false, g.y); }
    setTimeout(() => { dragged = false; }, 0); // after the click that follows a drag
  };
  window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  drawers.push(d);
}

// ---- info popovers on the readings ----
function closePop(refocus) {
  if (!pop) return;
  const b = pop.btn; pop = null; $('pop').hidden = true;
  b.setAttribute('aria-expanded', 'false'); b.removeAttribute('aria-describedby');
  if (refocus) b.focus({ preventScroll: true });
}
function openPop(b) {
  closePop();
  const el = $('pop'); el.textContent = b.dataset.info; el.hidden = false;
  pop = { btn: b }; b.setAttribute('aria-expanded', 'true'); b.setAttribute('aria-describedby', 'pop');
  const r = b.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.right - w)) + 'px';
  el.style.top = (r.bottom + h + 8 > innerHeight - 64 ? r.top - h - 4 : r.bottom + 4) + 'px';
}
// One underline for each tab list, which slides to the chosen tab. The CSS draws it; this only says where.
function indicator(list, place) {
  const move = () => {
    const t = list.querySelector('[role="tab"][aria-selected="true"]'); if (!t || !t.offsetWidth) return;
    const [x, w] = place(t);
    list.style.setProperty('--ix', x + 'px'); list.style.setProperty('--is', w / 100);
    if (!list.classList.contains('slid')) requestAnimationFrame(() => list.classList.add('slid')); // no slide for the first placing
  };
  new MutationObserver(move).observe(list, { subtree: true, attributes: true, attributeFilter: ['aria-selected', 'hidden'] });
  if (window.ResizeObserver) { const ro = new ResizeObserver(move); [list, ...list.querySelectorAll('[role="tab"]')].forEach(el => ro.observe(el)); }
  move();
}

function buildInfo() {
  document.querySelectorAll('.cell[title]').forEach(cell => {
    const lab = cell.querySelector('.lab'), b = document.createElement('button'), head = document.createElement('div');
    b.type = 'button'; b.className = 'info'; b.dataset.info = cell.title; b.setAttribute('aria-label', 'About ' + lab.textContent); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/></svg>';
    cell.removeAttribute('title'); head.className = 'chead'; lab.replaceWith(head); head.append(lab, b);
    b.onclick = () => pop && pop.btn === b ? closePop() : openPop(b);
  });
  document.addEventListener('pointerdown', e => { if (pop && !e.target.closest('.info, #pop')) closePop(); }, true);
  document.addEventListener('scroll', () => closePop(), true);
}

export function initSheets() {
  const saved = load('sheet', {});
  memory = saved && typeof saved === 'object' ? saved : {};
  document.querySelectorAll('.more').forEach(build);
  buildInfo();
  drawers.forEach(sync);
  $('drawerscrim').onclick = () => { if (openD) close(openD); };

  // the title toggles (Find and Tune, Radar and Compare, Noise and Tone) are tab lists too
  ['pseg', 'fmode', 'mseg'].forEach(id => tabKeys($(id), t => t.click()));
  ['pseg', 'fmode', 'mseg'].forEach(id => indicator($(id), t => [t.offsetLeft + t.offsetWidth / 2 - 12, 24]));
  drawers.forEach(d => indicator(d.list, t => [t.offsetLeft + 12, t.offsetWidth - 24]));
  // the octave bars are narrow, so the arrow keys walk them
  $('bands').addEventListener('keydown', e => {
    const bars = [...$('bands').children], i = bars.indexOf(e.target), step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const next = e.key === 'Home' ? bars[0] : e.key === 'End' ? bars[bars.length - 1] : step ? bars[(i + step + bars.length) % bars.length] : null;
    if (i < 0 || !next) return;
    e.preventDefault(); next.focus(); next.click();
  });

  // Play, docked over an open Sound sheet, which covers the one on the face
  const play = $('gplay'), play2 = $('gplay2');
  const playSync = () => { const on = play.getAttribute('aria-pressed') === 'true'; play2.classList.toggle('on', on); $('gplay2l').textContent = on ? 'Stop sound' : 'Play'; $('gplay2g').setAttribute('d', $('gplayg').getAttribute('d')); };
  new MutationObserver(playSync).observe(play, { attributes: true, attributeFilter: ['aria-pressed'] });
  play2.onclick = () => play.click();
  playSync();

  // Find and Tune, an alarm, and the "Custom" mark change which tabs there are
  const watch = new MutationObserver(() => drawers.forEach(sync));
  ['more-note', 'find-more', 'tune-more', 'shapemark'].forEach(id => watch.observe($(id), { attributes: true, attributeFilter: ['class', 'hidden'] }));

  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || document.querySelector(DIALOG)) return; // a dialog looks after itself
    if (pop && e.key === 'Escape') { e.preventDefault(); closePop(true); return; }
    if (!openD) return;
    if (e.key === 'Escape') { e.preventDefault(); close(openD); return; }
    if (e.key !== 'Tab') return;
    // focus stays in the sheet and the docked key under it
    const row = openD.el.closest('#view-make') ? $('playrow') : $('keyrow');
    const f = [openD.el, row].flatMap(box => [...box.querySelectorAll('button:not(:disabled),input,select,[tabindex="0"]')]).filter(x => x.tabIndex >= 0 && shown(x));
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    e.preventDefault();
    f[i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  });

  side.addEventListener('change', () => { drawerScreen(); redraw(); });
  window.addEventListener('resize', () => { closePop(); if (openD) redraw(); });
}
