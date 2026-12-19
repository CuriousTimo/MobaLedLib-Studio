'use strict';

// MobaLedLib Studio frontend. Plain JS on purpose: no build step, no npm.
// All file handling, validation and code generation happens in Rust (see src-tauri/src/main.rs).

const invoke = window.__TAURI__.core.invoke;
const listen = window.__TAURI__.event.listen;
const dialog = window.__TAURI__.dialog;

/** Languages of the effect texts in the catalog (machine translated by the Excel tool, except de and en). */
const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['nl', 'Nederlands'], ['fr', 'Français'], ['it', 'Italiano'], ['es', 'Español'], ['da', 'Dansk']];

// ---------------------------------------------------------------- state

const state = {
  catalog: null,
  layout: null,
  path: null,          // where Save writes; null = ask
  dirty: false,
  sheet: 0,
  sel: -1,             // selected row index
  group: null,         // filter by "Filter" column value
  groupSel: new Map(), // group ("" = all) -> the row last selected in it
  ctxGroup: null,      // the group a right-click was on
  renaming: null,      // the group being renamed in the sidebar
  multi: new Set(),    // the rows (objects) selected together with Ctrl/Shift+click; empty or one = single selection (#56)
  query: '',
  analysis: null,
  view: 'table',       // main area: 'table' or 'chain' (the LED chain, read only; issue #18)
  modal: null,         // { type: 'picker' | 'upload' | 'header' | 'settings' | 'sheet', ... }
  lang: storedLang(),
};

/** Texts the Excel tool shows too, by id, in the chosen language (ui_texts, mll-core/src/ui_text.rs). */
let TX = {};
/** The module library (data/modules): { library, svgs: { file: svg } }; null if it could not be loaded. */
let MODULES = null;
function tx(id) { return TX[id] ?? id; }
async function loadTexts() {
  try { TX = await invoke('ui_texts', { lang: state.lang }); } catch { TX = {}; }
}

function storedLang() {
  let l = null;
  try { l = localStorage.getItem('mll.lang'); } catch { /* storage unavailable */ }
  return LANGS.some(([v]) => v === l) ? l : 'en';
}

const FQBN_PRESETS = [
  ['arduino:avr:nano', 'Arduino Nano'],
  ['arduino:avr:nano:cpu=atmega328old', 'Arduino Nano (old bootloader, most clones)'],
  ['arduino:avr:uno', 'Arduino Uno'],
  ['esp32:esp32:esp32', 'ESP32 Dev Module'],
  ['rp2040:rp2040:rpipico', 'Raspberry Pi Pico'],
];

const PROTOCOLS = [
  ['DCC', 'DCC', 'Digital command station (Roco, ESU, Lenz…). A second Arduino reads the track signal.'],
  ['Selectrix', 'Selectrix', 'Trix / Rautenhaus SX bus.'],
  ['CAN', 'can_bus', 'CS2 / CS3 via CAN bus. The central must be connected.'],
  ['LNet', 'LocoNet', 'Digitrax / Uhlenbrock LocoNet.'],
];

const PLATFORMS = [
  ['AM328', 'Arduino Nano', 'Classic main board · up to 256 RGB LEDs'],
  ['ESP32', 'ESP32', 'More memory, parallel outputs · up to 16,384 LEDs'],
  ['PICO', 'Raspberry Pi Pico', 'RP2040 · parallel outputs'],
];

/** Input types; the label is the text id of the Excel tool's input selection dialog (see tx). */
const INPUT_TYPES = [['on_off', 'on_off'], ['red', 'red'], ['green', 'green'], ['push', 'push']];

const ROOM_TYPES = ('ROOM_DARK ROOM_BRIGHT ROOM_WARM_W ROOM_RED ROOM_D_RED ROOM_COL0 ROOM_COL1 ROOM_COL2 ROOM_COL3 ' +
  'ROOM_COL4 ROOM_COL5 ROOM_COL345 ROOM_TV0 ROOM_TV1 ROOM_CHIMNEY ROOM_CHIMNEYD ROOM_CHIMNEYB ROOM_TV0_CHIMNEY ' +
  'ROOM_TV0_CHIMNEYD ROOM_TV0_CHIMNEYB ROOM_TV1_CHIMNEY ROOM_TV1_CHIMNEYD ROOM_TV1_CHIMNEYB NEON_LIGHT NEON_LIGHT1 ' +
  'NEON_LIGHT2 NEON_LIGHT3 NEON_LIGHTD NEON_LIGHT1D NEON_LIGHT2D NEON_LIGHT3D NEON_LIGHTM NEON_LIGHT1M NEON_LIGHT2M ' +
  'NEON_LIGHT3M NEON_LIGHTL NEON_LIGHT1L NEON_LIGHT2L NEON_LIGHT3L NEON_DEF_D NEON_DEF1D NEON_DEF2D NEON_DEF3D ' +
  'GAS_LIGHT GAS_LIGHT1 GAS_LIGHT2 GAS_LIGHT3 GAS_LIGHTD GAS_LIGHT1D GAS_LIGHT2D GAS_LIGHT3D FIRE FIRED FIREB ' +
  'CANDLE CANDLE1 CANDLE2 CANDLE3 SINGLE_LED1 SINGLE_LED2 SINGLE_LED3 SINGLE_LED1D SINGLE_LED2D SINGLE_LED3D SKIP_ROOM').split(' ');

const CX_VALUES = ['C1', 'C2', 'C3', 'C12', 'C23', 'C_ALL'];
// The colour of each single channel on a WS2812 module or WS2811 IC: C1 red, C2 green, C3 blue (#42, D#78)
const CX_COLOURS = ['red', 'green', 'blue'];

/** "C1" -> "red", "C23" -> "green + blue", "C_ALL" -> "red + green + blue", other values -> ''. */
function cxColour(v) {
  const t = String(v ?? '').trim().toUpperCase();
  if (t === 'C_ALL') return CX_COLOURS.join(' + ');
  const d = /^C([1-3]{1,3})$/.exec(t);
  return d ? [...d[1]].map((c) => CX_COLOURS[c - 1]).join(' + ') : '';
}

// ---------------------------------------------------------------- helpers

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sheet = () => state.layout?.sheets[state.sheet];
const rows = () => sheet()?.rows ?? [];

const ICON = {
  logo: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="5" cy="12" r="3" fill="#F5B83D"/><circle cx="12" cy="12" r="3" fill="#5BD48A"/><circle cx="19" cy="12" r="3" fill="#6CB6FF"/></svg>',
  upload: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M6 10l6-6 6 6M4 20h16"/></svg>',
  plus: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9BA4AF" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  gear: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>',
  servo: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8CC6FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="9" width="14" height="10" rx="2"/><circle cx="13" cy="9" r="2.5"/><path d="M13 9l7-5"/></svg>',
  sound: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C9A6FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/></svg>',
  logic: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7DE0A4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h6a5 5 0 0 1 0 10H4zM15 12h5"/></svg>',
};

/** `ok` marks a result worth seeing (an upload): green and shown longer (#34). */
function toast(msg, bad = false, ok = false) {
  const t = $('#toast');
  t.textContent = msg;
  const kind = bad ? ' bad' : ok ? ' ok' : '';
  t.className = 'toast show' + kind;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = 'toast' + kind), bad ? 6000 : ok ? 6000 : 2500);
}

function errText(e) {
  if (Array.isArray(e)) return e.map((d) => (d.row != null ? `Row ${d.row + 1}: ` : '') + d.message).join('\n');
  return String(e?.message ?? e);
}

// ---------------------------------------------------------------- catalog

const cat = { byName: new Map(), byFind: new Map(), params: new Map() };

function indexCatalog(c) {
  state.catalog = c;
  for (const m of c.macros) {
    if (!cat.byName.has(m.name)) cat.byName.set(m.name, m);
    if (m.find && !cat.byFind.has(m.find)) cat.byFind.set(m.find, m);
  }
  for (const p of c.params) cat.params.set(p.name, p);
}

function macroOf(text) {
  const name = (text || '').split('\n')[0].split('(')[0].trim();
  if (!name) return null;
  return cat.byFind.get(name + '(') || cat.byName.get(name) || null;
}

/** Texts in the chosen language. Each field falls back to English, then German, when it is empty. */
function localized(text) {
  const out = {};
  for (const l of [state.lang, 'en', 'de']) {
    for (const [k, v] of Object.entries(text?.[l] || {})) if (v && !out[k]) out[k] = v;
  }
  return out;
}

function mtext(m) {
  return localized(m.text);
}

function macroTitle(m) {
  return mtext(m).title || m.name;
}

function macroGroups(m) {
  return (mtext(m).group || '').split('|').map((s) => s.trim()).filter(Boolean);
}

function paramText(p) {
  return localized(p?.text);
}

/** Language independent category key of an effect (its first English group), so switching language keeps the filter. */
function groupKey(m) {
  return (m.text.en?.group || m.text.de?.group || '').split('|')[0].trim() || 'Other';
}

function langSelect() {
  return `<select class="select" id="lang" aria-label="${esc(tx('language'))}" style="width:auto">
    ${LANGS.map(([v, n]) => `<option value="${v}" ${v === state.lang ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
}

/** What a row drives: led | servo | sound | logic */
function outputKind(row, m) {
  const g = m ? ((m.text.de?.group || '') + ' ' + (m.text.en?.group || '') + ' ' + m.name).toLowerCase() : row.macro_text.toLowerCase();
  if (g.includes('servo')) return 'servo';
  if (g.includes('sound') || g.includes('mp3') || g.includes('jq6500')) return 'sound';
  if (!row.leds.trim()) return 'logic';
  return 'led';
}

function category(m) {
  const g = (m.text.en?.group || m.text.de?.group || '').split('|')[0].trim().toLowerCase();
  if (g.startsWith('light') || g.startsWith('licht')) return ['light', 'var(--light)'];
  if (g.includes('signal') || g.includes('traffic')) return ['signal', 'var(--signal)'];
  if (g.includes('servo') || g.includes('dynam') || g.includes('motion')) return ['motion', 'var(--motion)'];
  if (g.includes('sound')) return ['sound', 'var(--sound)'];
  return ['other', 'var(--logic)'];
}

// ---------------------------------------------------------------- persistence helpers

function recentList() {
  try { return JSON.parse(localStorage.getItem('mll.recent') || '[]'); } catch { return []; }
}

function addRecent(path, name) {
  if (!path) return;
  const list = recentList().filter((r) => r.path !== path);
  list.unshift({ path, name, at: Date.now() });
  try { localStorage.setItem('mll.recent', JSON.stringify(list.slice(0, 8))); } catch { /* storage unavailable */ }
  updateRecentMenu();
}

/** A recent layout's path: the folder is shortened with "…" so the file name stays visible (#79). */
function recentPath(path) {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1;
  return `<span class="p"><span class="dir">${esc(path.slice(0, cut))}</span><span class="file">${esc(path.slice(cut))}</span></span>`;
}

/** File › Open Recent shows the same list as the start screen (#39). */
function updateRecentMenu() {
  // Layouts with the same name get their folder added, else the menu shows the same line twice
  const list = recentList();
  const base = list.map((r) => r.name || r.path);
  const names = list.map((r, k) => {
    if (base.filter((b) => b === base[k]).length < 2) return base[k];
    const parts = r.path.split(/[\\/]/);
    const file = parts[parts.length - 1];
    const same = list.filter((x) => (x.name || x.path) === base[k] && x.path.split(/[\\/]/).pop() === file).length;
    return `${base[k]} — ${same > 1 && parts.length > 1 ? parts[parts.length - 2] + '/' : ''}${file}`;
  });
  invoke('set_recent_menu', { names }).catch(() => { /* no menu */ });
}

// ---------------------------------------------------------------- undo / redo (#94)

/** The layout as it was after each change, newest last; `undoNow` is the layout as it is now. Typing in one
 *  field is one step: the input handler names the field in `undoMerge`, and a change to the same field
 *  replaces the newest step's "now" instead of adding a step. */
const UNDO_MAX = 100;
const undo = { back: [], fwd: [], now: null, merge: null, nextMerge: null, saved: null };

function undoSnap() {
  return { json: JSON.stringify(state.layout), sheet: state.sheet, sel: state.sel };
}

function resetUndo() {
  undo.back = []; undo.fwd = []; undo.merge = null; undo.nextMerge = null;
  undo.now = state.layout ? undoSnap() : null;
}

/** Called after every change (from setDirty). */
function recordUndo() {
  const merge = undo.nextMerge;
  undo.nextMerge = null;
  if (!state.layout || !undo.now) return;
  const snap = undoSnap();
  if (snap.json === undo.now.json) return;
  if (!(merge && merge === undo.merge)) {
    undo.back.push(undo.now);
    if (undo.back.length > UNDO_MAX) undo.back.shift();
  }
  undo.merge = merge;
  undo.fwd = [];
  undo.now = snap;
}

function undoStep(from, to) {
  const target = from.pop();
  if (!target || !state.layout) return;
  to.push(undo.now);
  // the selection goes to where the change was: the newer of the two snapshots knows it
  const at = to === undo.fwd ? undo.now : target;
  state.layout = JSON.parse(target.json);
  undo.now = target;
  undo.merge = null;
  state.sheet = Math.min(at.sheet, state.layout.sheets.length - 1);
  state.sel = Math.min(at.sel, rows().length - 1);
  clearMulti();
  state.groupSel.clear();
  if (state.group !== null && !rows().some((r) => r.filter.trim() === state.group)) state.group = null;
  if (state.modal) closeModal();
  const dirty = target.json !== undo.saved;
  state.dirty = dirty;
  render();
  setDirty(dirty, false);
  analyze();
}

/** A text field that isn't part of the layout (search, dialogs) keeps its own undo. */
function ownUndoField(el = document.activeElement) {
  if (!el?.matches?.('input, textarea') || el.type === 'checkbox') return false;
  return !(el.dataset.bind || el.dataset.set || el.id === 'sel-group' || el.id === 'sheet-name' || el.id === 'group-rename');
}

// Such a field keeps its own short history: the menu's Undo is ours, so the browser's own is not reached.
// Typing within a second is one step. Kept by the field's id, as some fields are drawn anew on each key.
const fieldHist = new Map();
const fieldKey = (el) => el.id || el.dataset.pv || el.dataset.room || el.name || '';

document.addEventListener('beforeinput', (ev) => {
  const el = ev.target;
  if (!ownUndoField(el)) return;
  const k = fieldKey(el);
  if (!fieldHist.has(k)) fieldHist.set(k, { back: [], fwd: [], at: 0 });
  const h = fieldHist.get(k);
  const now = Date.now();
  if (now - h.at > 1000) h.back.push(el.value);
  h.at = now;
  h.fwd = [];
});

function fieldUndo(el, back) {
  const h = fieldHist.get(fieldKey(el));
  const from = back ? h?.back : h?.fwd;
  if (!from?.length) return;
  (back ? h.fwd : h.back).push(el.value);
  el.value = from.pop();
  h.at = 0;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function setDirty(d = true, record = true) {
  if (d && record) recordUndo();
  // the layout as saved, so undoing back to it shows no unsaved changes
  if (!d) undo.saved = state.layout ? JSON.stringify(state.layout) : null;
  state.dirty = d;
  document.title = state.layout ? `${state.layout.name}${d ? ' •' : ''} — MobaLedLib Studio` : 'MobaLedLib Studio';
  const chip = $('#dirty-chip');
  if (chip) chip.hidden = !d;
  invoke('set_dirty', { dirty: d }).catch(() => {});
}

function changed({ table = true, inspector = false } = {}) {
  setDirty(true);
  scheduleAnalyze();
  if (table) renderMain();
  if (inspector) renderInspector();
}

let analyzeTimer = null;
function scheduleAnalyze() {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(analyze, 120);
}

async function analyze() {
  if (!state.layout) return;
  try {
    state.analysis = await invoke('analyze', { layout: state.layout, sheet: state.sheet, lang: state.lang });
  } catch (e) {
    state.analysis = null;
    toast(errText(e), true);
  }
  renderMain();
  renderStatus();
  renderDiag();
}

function loadLayout(layout, path, imported = false) {
  if (state.modal) closeModal();
  state.layout = layout;
  state.path = path;
  state.sheet = 0;
  state.sel = layout.sheets[0]?.rows.length ? 0 : -1;
  state.group = null;
  state.groupSel.clear();
  state.query = '';
  state.analysis = null;
  setDirty(imported, false);
  resetUndo();
  if (path) addRecent(path, layout.name);
  render();
  analyze();
}

// ---------------------------------------------------------------- file actions

/** Native "Save / Don't Save / Cancel" question. Returns false if the user cancelled. */
async function guardUnsaved() {
  if (!state.dirty || !state.layout) return true;
  const answer = await dialog.message('Your changes will be lost if you don’t save them.', {
    title: `Save changes to “${state.layout.name}”?`,
    kind: 'warning',
    buttons: { yes: 'Save', no: 'Don’t Save', cancel: tx('cancel') },
  });
  if (answer === 'Save') return actSave(false);
  return answer === 'Don’t Save';
}

async function actNew() {
  if (!(await guardUnsaved())) return;
  if (state.modal) closeModal();
  state.layout = null;
  state.path = null;
  setDirty(false);
  resetUndo();
  render();
}

async function actOpen(importPgf = false) {
  if (!(await guardUnsaved())) return;
  try {
    const r = await invoke('open_layout', { import: importPgf });
    if (!r) return;
    loadLayout(r.layout, r.path, r.imported);
    if (r.imported) toast('Imported. Save it as a layout file to keep your changes.');
  } catch (e) {
    toast(errText(e), true);
  }
}

/** The example layouts built into the app (examples/), by name. */
let EXAMPLES = [];

/** Open an example: it has no path, so Save asks for a new file. */
async function actOpenExample(i) {
  if (!(await guardUnsaved())) return;
  try {
    const r = await invoke('open_example', { index: i });
    loadLayout(r.layout, null, false);
    toast('Example opened. Save it as your own layout file to keep your changes.');
  } catch (e) {
    toast(errText(e), true);
  }
}

async function actOpenPath(path) {
  if (!(await guardUnsaved())) return;
  try {
    const r = await invoke('open_layout_path', { path });
    loadLayout(r.layout, r.path, r.imported);
  } catch (e) {
    toast(errText(e), true);
  }
}

async function actSave(saveAs = false) {
  if (!state.layout) return false;
  try {
    const p = await invoke('save_layout', { layout: state.layout, path: saveAs ? null : state.path });
    if (!p) return false;
    state.path = p;
    addRecent(p, state.layout.name);
    setDirty(false);
    renderTopbar();
    toast('Saved');
    return true;
  } catch (e) {
    toast(errText(e), true);
    return false;
  }
}

async function actExport() {
  if (!state.layout) return;
  try {
    const p = await invoke('export_pgf', { layout: state.layout });
    if (p) toast('Exported ' + p.split(/[\\/]/).pop());
  } catch (e) {
    toast(errText(e), true);
  }
}

async function createLayout(name, protocol, platform) {
  const layout = await invoke('new_layout', { name: name || 'New layout', protocol, platform });
  loadLayout(layout, null, true);
}

// ---------------------------------------------------------------- row actions

function newRow(base = {}) {
  return {
    enabled: true, filter: '', address: '', bit_pos: '', input_type: null, start_value: '', description: '',
    distributor: '', plug: '', macro_text: '', leds: '', in_cnt: 0, loc_in_ch: 0, led_channel: 0, ...base,
  };
}

/** The groups of the sheet, in table order. */
function groupNames() {
  return [...new Set(rows().map((x) => x.filter.trim()).filter(Boolean))];
}

/** Move a row one place up or down among the rows shown: with a group selected it passes the rows of
 *  other groups in between, so it stays next to its own group (#40). */
function moveRow(i, d) {
  const r = rows();
  let j = i + d;
  while (j >= 0 && j < r.length && !rowVisible(r[j])) j += d;
  if (j < 0 || j >= r.length) return;
  const [row] = r.splice(i, 1);
  r.splice(j, 0, row);
  state.sel = j;
  changed({ inspector: true });
}

function deleteRow(i) {
  const r = rows();
  r.splice(i, 1);
  // select the next row shown, else the one before it (#40)
  let j = i;
  while (j < r.length && !rowVisible(r[j])) j++;
  if (j >= r.length) { j = Math.min(i, r.length) - 1; while (j >= 0 && !rowVisible(r[j])) j--; }
  state.sel = j;
  changed({ inspector: true });
}

// ---------------------------------------------------------------- selecting more than one row (#56)

/** True when more than one row is selected. */
function isMulti() {
  for (const r of state.multi) if (!rows().includes(r)) state.multi.delete(r);
  return state.multi.size > 1;
}

/** The indexes of the selected rows, in table order. */
function selIndexes() {
  if (!isMulti()) return rows()[state.sel] ? [state.sel] : [];
  return rows().map((r, i) => (state.multi.has(r) ? i : -1)).filter((i) => i >= 0);
}

function isSelected(r, i) {
  return isMulti() ? state.multi.has(r) : i === state.sel;
}

function clearMulti() { state.multi.clear(); }

/** Ctrl/Cmd+click adds or removes a row; Shift+click selects from the last clicked row to this one,
 *  only the rows shown (with a group selected: only its rows). */
function selectWith(i, add, range) {
  const r = rows();
  if (!isMulti()) { state.multi.clear(); if (r[state.sel]) state.multi.add(r[state.sel]); }
  if (range && r[state.sel]) {
    const [a, b] = state.sel < i ? [state.sel, i] : [i, state.sel];
    if (!add) state.multi.clear();
    for (let k = a; k <= b; k++) if (rowVisible(r[k])) state.multi.add(r[k]);
    // state.sel stays the anchor of the range
  } else if (state.multi.has(r[i]) && state.multi.size > 1) {
    state.multi.delete(r[i]);
    if (state.sel === i) state.sel = r.indexOf([...state.multi].at(-1));
  } else {
    state.multi.add(r[i]);
    state.sel = i;
  }
  if (state.multi.size <= 1) state.multi.clear();
  renderMain();
  renderInspector();
}

/** The rows shown, as indexes. */
function shownIndexes() {
  return rows().map((r, i) => (rowVisible(r) ? i : -1)).filter((i) => i >= 0);
}

/** A selection can only be moved as one block: no shown row between its rows (#56, as agreed with Jeroen). */
function selIsBlock() {
  const shown = shownIndexes();
  const pos = selIndexes().map((i) => shown.indexOf(i));
  return pos.every((p, k) => p >= 0 && (k === 0 || p === pos[k - 1] + 1));
}

/** Move the selected block one shown row up or down, keeping its order. */
function moveSel(d) {
  if (!isMulti()) { if (rows()[state.sel]) moveRow(state.sel, d); return; }
  if (!selIsBlock()) { toast('Only a continuous block of effects can be moved.', true); return; }
  const r = rows();
  const idx = selIndexes();
  let j = d < 0 ? idx[0] - 1 : idx[idx.length - 1] + 1;
  while (j >= 0 && j < r.length && !rowVisible(r[j])) j += d;
  if (j < 0 || j >= r.length) return;
  const neighbour = r[j];
  const block = idx.map((i) => r[i]);
  const anchor = r[state.sel];
  for (let k = idx.length - 1; k >= 0; k--) r.splice(idx[k], 1);
  const at = r.indexOf(neighbour) + (d > 0 ? 1 : 0);
  r.splice(at, 0, ...block);
  state.sel = r.indexOf(anchor);
  changed({ inspector: true });
}

/** Copies of the selected rows, without the gaps between them, placed after the last one. */
function duplicateSel() {
  if (!isMulti()) { if (rows()[state.sel]) duplicateRow(state.sel); return; }
  const r = rows();
  const idx = selIndexes();
  const copies = idx.map((i) => JSON.parse(JSON.stringify(r[i])));
  const at = idx[idx.length - 1] + 1;
  r.splice(at, 0, ...copies);
  state.multi = new Set(copies);
  state.sel = at;
  changed({ inspector: true });
}

function deleteSel() {
  const idx = selIndexes();
  if (idx.length <= 1) { if (idx.length) deleteRow(idx[0]); return; }
  const r = rows();
  for (let k = idx.length - 1; k >= 0; k--) r.splice(idx[k], 1);
  clearMulti();
  let j = idx[0];
  while (j < r.length && !rowVisible(r[j])) j++;
  if (j >= r.length) { j = Math.min(idx[0], r.length) - 1; while (j >= 0 && !rowVisible(r[j])) j--; }
  state.sel = j;
  changed({ inspector: true });
}

/** Gives every row of group `from` on this sheet the group `to` ('' takes the group off). */
function renameGroup(from, to) {
  state.renaming = null;
  if (to !== from) {
    for (const r of rows()) if (r.filter.trim() === from) r.filter = to;
    if (state.group === from) state.group = to || null;
    changed({ inspector: true });
  }
  renderSidebar();
}

function setSel(key, value) {
  for (const i of selIndexes()) rows()[i][key] = value;
  changed({ inspector: true });
  if (key === 'filter') renderSidebar();
}

/** A comment row: no effect, only a description. The Excel tool stores it as an ordinary inactive row,
 *  and the generator skips it (#58). */
function isComment(r) {
  return !r.macro_text.trim() && !!r.description.trim() && !r.address.trim() && !r.leds.trim() && !r.distributor.trim() && !r.plug.trim();
}

/** Insert a comment above row i (at the end when nothing is selected). */
function addComment(i) {
  const at = i >= 0 ? i : rows().length;
  const prev = rows()[i] ?? rows()[at - 1];
  rows().splice(at, 0, newRow({ enabled: false, description: 'Comment', filter: state.group ?? (prev?.filter || '') }));
  state.sel = at;
  changed({ inspector: true });
  renderSidebar();
  setTimeout(() => { const el = document.querySelector('#inspector [data-bind="description"]'); el?.focus(); el?.select(); }, 0);
}

function duplicateRow(i) {
  const copy = JSON.parse(JSON.stringify(rows()[i]));
  rows().splice(i + 1, 0, copy);
  state.sel = i + 1;
  changed({ inspector: true });
}

// ---------------------------------------------------------------- rendering: shell

function render() {
  const app = $('#app');
  if (!state.layout) {
    app.innerHTML = welcomeHtml();
  } else {
    app.innerHTML = `
      <header class="topbar" id="topbar"></header>
      <div class="body">
        <nav class="sidebar" id="sidebar" aria-label="Sheets"></nav>
        <main class="main" id="main"></main>
        <aside class="inspector" id="inspector" aria-label="Inspector"></aside>
      </div>
      <footer class="statusbar" id="statusbar"></footer>`;
    renderTopbar();
    renderSidebar();
    renderMain();
    renderInspector();
    renderStatus();
  }
  renderModal();
  setDirty(state.dirty, false);
}

function renderTopbar() {
  const el = $('#topbar');
  if (!el) return;
  const l = state.layout;
  el.innerHTML = `
    <div class="left">
      ${ICON.logo}
      <span class="brand">${esc(l.name)}</span>
      <span class="path" title="${esc(state.path || '')}">${esc(state.path || 'not saved yet')}</span>
      <span class="chip warn" id="dirty-chip" ${state.dirty ? '' : 'hidden'}><span class="dot" style="background:var(--accent)"></span>Unsaved changes</span>
    </div>
    <div class="right">
      <button class="btn primary" data-act="upload">${ICON.upload} Upload</button>
    </div>`;
}

function renderSidebar() {
  const el = $('#sidebar');
  if (!el) return;
  const groups = new Map();
  for (const r of rows()) {
    const g = r.filter.trim();
    if (g) groups.set(g, (groups.get(g) || 0) + 1);
  }
  el.innerHTML = `
    <div class="navgroup">
      <div class="label">Sheets</div>
      ${state.layout.sheets.map((s, i) => `
        <button class="navitem" data-act="sheet" data-i="${i}" aria-current="${i === state.sheet}">
          <span class="badge">${esc(s.protocol === 'Selectrix' ? 'SX' : s.protocol)}</span>
          <span class="grow">${esc(s.name)}</span><span class="count">${s.rows.length}</span>
        </button>`).join('')}
      <button class="navitem add" data-act="add-sheet">${ICON.plus} New sheet</button>
    </div>
    <div class="navgroup">
      <div class="label">Groups</div>
      <button class="navitem" data-act="group" data-g="" aria-current="${state.group === null}">
        <span class="dot" style="background:var(--muted)"></span><span class="grow">All effects</span><span class="count">${rows().length}</span>
      </button>
      ${[...groups].map(([g, n]) => state.renaming === g ? `
        <input class="input" id="group-rename" data-g="${esc(g)}" value="${esc(g)}" aria-label="New name of the group">` : `
        <button class="navitem" data-act="group" data-g="${esc(g)}" aria-current="${state.group === g}">
          <span class="dot" style="background:var(--light);border-radius:2px"></span><span class="grow">${esc(g)}</span><span class="count">${n}</span>
        </button>`).join('')}
      ${groups.size === 0 ? `<div class="hint" style="padding:0 8px">Fill in “Group” in the inspector to group effects.</div>` : ''}
    </div>`;
}

// ---------------------------------------------------------------- rendering: main table

function rowVisible(r) {
  if (state.group !== null && r.filter.trim() !== state.group) return false;
  const q = state.query.trim().toLowerCase();
  if (!q) return true;
  const m = macroOf(r.macro_text);
  return [r.description, r.address, r.filter, r.macro_text, m ? macroTitle(m) : ''].some((s) => (s || '').toLowerCase().includes(q));
}

// Keep the selection on a row the table shows: the row last selected in this group, else the
// first visible row, else none (an empty inspector). Issue #4.
function keepSelVisible() {
  const r = rows();
  if (r[state.sel] && rowVisible(r[state.sel])) return;
  const last = state.groupSel.get(state.group ?? '');
  const j = last ? r.indexOf(last) : -1;
  state.sel = j >= 0 && rowVisible(r[j]) ? j : r.findIndex((x) => rowVisible(x));
}

function rememberSel() {
  const r = rows()[state.sel];
  if (r && rowVisible(r)) state.groupSel.set(state.group ?? '', r);
}

function outputCell(r, m, i) {
  const kind = outputKind(r, m);
  const start = state.analysis?.led_numbers?.[i];
  const pos = start == null ? '' : ` · #${start}`;
  if (kind === 'servo') return `${ICON.servo}<span>Servo${pos}</span>`;
  if (kind === 'sound') return `${ICON.sound}<span>Sound module${pos}</span>`;
  if (kind === 'logic') return `${ICON.logic}<span class="muted">no output</span>`;
  const leds = r.leds.trim();
  if (/C/.test(leds)) {
    const ch = leds.replace('^', '').trim().replace(/^C/, 'ch ').replace('-', '–');
    // "C2-3" = channels 2 to 3: green and blue
    const [a, b = a] = (leds.replace('^', '').trim().match(/\d/g) || []).map(Number);
    const colour = a && b <= 3 ? CX_COLOURS.slice(a - 1, b).join(' + ') : '';
    return `<span class="leddots"><span></span></span><span>Single LED ${esc(ch)}${colour ? ` (${colour})` : ''}${pos}</span>`;
  }
  const n = parseInt(leds, 10) || 0;
  if (n < 0) {
    // Next_LED(-1) and the like: the LED pointer goes back, so the next row writes LEDs again
    const leds = start == null ? '' : `#${start + n}${n === -1 ? '' : `–${start - 1}`}`;
    const tip = `Goes back ${-n} LED${n === -1 ? '' : 's'}: the next row writes to ${leds ? `LED ${leds}` : 'LEDs'} again`;
    return `${ICON.logic}<span title="${esc(tip)}">Back ${-n}${leds ? ` · reuses ${leds}` : ''}</span>`;
  }
  const dots = '<span></span>'.repeat(Math.min(Math.max(n, 1), 5));
  return `<span class="leddots">${dots}</span><span>${n} LED${n === 1 ? '' : 's'}${pos}</span>`;
}

function triggerCell(r) {
  if (!r.address.trim()) return `<div class="a">—</div><div class="b">${r.in_cnt > 0 ? 'always on' : ''}</div>`;
  const prefix = sheet().protocol === 'Selectrix' ? 'SX ' : sheet().protocol + ' ';
  const addr = sheet().protocol === 'Selectrix' && r.bit_pos ? `${r.address}.${r.bit_pos}` : r.address;
  const t = tx(INPUT_TYPES.find(([k]) => k === r.input_type)?.[1] ?? '');
  return `<div class="a mono">${esc(prefix + addr)}</div><div class="b">${esc(t)}</div>`;
}

function renderMain() {
  const el = $('#main');
  if (!el) return;
  const s = sheet();
  const errorsByRow = new Map();
  for (const d of state.analysis?.errors ?? []) if (d.row != null) errorsByRow.set(d.row, d.message);

  const list = rows().map((r, i) => [r, i]).filter(([r]) => rowVisible(r));
  const body = list.map(([r, i]) => {
    if (isComment(r)) {
      return `
      <div class="trow comment" role="row" data-act="row" data-i="${i}" aria-selected="${isSelected(r, i)}">
        <div class="rownr" title="Row ${i + 1} of the sheet">${i + 1}</div>
        <div class="ctext">${esc(r.description)}</div>
      </div>`;
    }
    const m = macroOf(r.macro_text);
    const err = errorsByRow.get(i);
    return `
      <div class="trow ${r.enabled ? '' : 'off'}" role="row" data-act="row" data-i="${i}" aria-selected="${isSelected(r, i)}">
        <div class="rownr" title="Row ${i + 1} of the sheet">${i + 1}${err ? `<span class="rowerr" title="${esc(err)}">!</span>` : ''}</div>
        <button class="switch" role="switch" aria-checked="${r.enabled}" aria-label="Enable" data-act="toggle" data-i="${i}"><span></span></button>
        <div class="cell-2"><div class="a">${esc(r.description || (m ? macroTitle(m) : 'Untitled'))}</div><div class="b">${esc(r.filter)}</div></div>
        <div class="cell-2">${triggerCell(r)}</div>
        <div class="cell-2"><div class="a">${esc(m ? macroTitle(m) : (r.macro_text ? r.macro_text.split('(')[0] : '—'))}</div><div class="b mono">${esc(r.macro_text.split('\n')[0])}</div></div>
        <div class="output">${outputCell(r, m, i)}</div>
        <div class="mono muted" style="font-size:12px">${esc(r.distributor || r.plug ? `${r.distributor || '–'} · ${r.plug || '–'}` : '')}</div>
      </div>`;
  }).join('');

  const a = state.analysis;
  const ledCount = a ? a.total_leds : '…';
  el.innerHTML = `
    <div class="main-head">
      <div class="titles">
        <input class="sheet-title" id="sheet-name" value="${esc(s.name)}" aria-label="Sheet name">
        <div class="muted" style="margin-top:4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <select class="select" id="sheet-protocol" style="width:auto;height:26px;font-size:12px" aria-label="Command system">
            ${PROTOCOLS.map(([v, l]) => `<option value="${v}" ${v === s.protocol ? 'selected' : ''}>${esc(tx(l))}</option>`).join('')}
          </select>
          <span>${ledCount} LEDs · ${rows().length} effects${a ? ` · ${a.input_channels} input channels` : ''}</span>
        </div>
      </div>
      <label class="search">${ICON.search}<span class="sr-only">Filter</span>
        <input type="search" id="query" placeholder="Filter…" value="${esc(state.query)}"></label>
      <div class="seg" role="group" aria-label="View">
        <button aria-pressed="${state.view === 'table'}" data-act="view" data-v="table">Table</button>
        <button aria-pressed="${state.view === 'chain'}" data-act="view" data-v="chain">Chain</button>
      </div>
      <button class="btn solid" data-act="add">${ICON.plus} Add effect</button>
    </div>
    ${state.view === 'chain' ? chainHtml() : `<div class="table" role="grid">
      <div class="table-inner">
        <div class="trow thead" role="row"><span>#</span><span>${esc(tx('active'))}</span><span>${esc(tx('description'))}</span><span>${esc(tx(s.protocol === 'Selectrix' ? 'sx_channel' : 'address'))}</span><span>${esc(tx('effect'))}</span><span>Output</span><span>${esc(tx('distributor_plug'))}</span></div>
        <div class="tbody">${body || `<div class="empty">${rows().length ? 'No effect matches the filter.' : 'This sheet is empty.'}<br><button class="btn primary" data-act="add">${ICON.plus} Add the first effect</button></div>`}</div>
      </div>
    </div>
    ${busmapHtml()}`}`;
}

// ---------------------------------------------------------------- rendering: LED chain (issue #18)

// One distributor drawn as the MLL201 from the module library: outputs with rows on them are
// marked, unused outputs are dimmed and their DIP switch is outlined (the MLL201 bridges an
// unused output with its DIP switch). Plugs that are no MLL201 output are listed as a warning.
function splitterHtml(d, plugs) {
  const mod = MODULES?.library?.modules?.find((m) => m.id === 'mll201');
  const svg = mod && MODULES.svgs[mod.svg];
  const head = `<div class="chain-seg-head"><b>${esc(tx('distributor'))} ${esc(d)}</b><span class="muted">drawn as ${esc(mod ? mod.name : 'MLL201')}</span></div>`;
  if (!svg) return '';
  const outs = mod.ports.filter((p) => /^out\d+$/.test(p.id)).map((p) => +p.id.slice(3));
  const sel = rows()[state.sel];
  const bad = [];
  const onPlug = new Map();
  for (const [p, idx] of plugs) {
    const n = /^\d+$/.test(p) ? +p : NaN;
    if (outs.includes(n)) onPlug.set(n, idx);
    else bad.push([p, idx]);
  }
  const name = (i) => rows()[i].description || (macroOf(rows()[i].macro_text) ? macroTitle(macroOf(rows()[i].macro_text)) : 'Untitled');
  let out = svg.replace(/<svg ([^>]*?) width="[^"]*" height="[^"]*"/, '<svg $1');
  for (const n of outs) {
    const idx = onPlug.get(n);
    const tag = `<g class="port" data-port="out${n}">`;
    if (idx) {
      const isSel = sel && idx.some((i) => rows()[i] === sel);
      const title = `Out ${n}: ${idx.map(name).join(', ')}`;
      out = out.replace(tag, `<g class="port used${isSel ? ' sel' : ''}" data-port="out${n}" data-act="row" data-i="${idx[0]}"><title>${esc(title)}</title>`);
    } else {
      out = out.replace(tag, `<g class="port unused" data-port="out${n}"><title>Out ${n}: not used, bridge it with its DIP switch</title>`);
      out = out.replace(`<g class="dip" data-dip="${n}">`, `<g class="dip bridge" data-dip="${n}">`);
    }
  }
  const warn = bad.length
    ? `<div class="chain-warn-line">${bad.map(([p, idx]) => `${esc(tx('plug'))} “${esc(p || '–')}” (${esc(idx.map(name).join(', '))}) is not an output of the ${esc(mod.name)} (1–${outs.length}).`).join('<br>')}</div>`
    : '';
  return `<div class="chain-splitter">${head}<div class="mod-svg">${out}</div>${warn}</div><div class="chain-link" aria-hidden="true"></div>`;
}

// The signal of the module library whose drawing a workbook signal macro lights, with the drive
// that says which output lights each lamp (data/modules/modules.json, issue #19); null if none.
function signalOf(macroName) {
  for (const mod of MODULES?.library?.modules ?? []) {
    const drive = (mod.drives ?? []).find((d) => d.macros.includes(macroName));
    if (drive) return { mod, drive };
  }
  return null;
}

// Index in the simulator's byte array (r, g, b per LED) of a drive output, from the macro's LED:
// `Cn` the n-th single output (1-based), `Ln` the red byte of the n-th RGB LED after it.
function outputByte(base, out) {
  const n = +out.slice(1);
  return out[0] === 'C' ? 3 * base + n - 1 : 3 * (base + n);
}

// A signal drawn next to its row: each lamp says which LED and output light it. `base` is the
// macro's LED in the simulator's leds[] (channel start + start number), null when the row is off.
function signalHtml(sig, base, i) {
  const svg = MODULES.svgs[sig.mod.svg];
  if (!svg) return '';
  let out = svg.replace(/<svg ([^>]*?) width="[^"]*" height="[^"]*"/, '<svg $1');
  // optional lamps (Zusatzlicht, Sh 1 on a Ks signal) are shown when this effect lights them
  const options = new Set();
  for (const lamp of Object.keys(sig.drive.lamps)) {
    const opt = out.match(new RegExp(`data-port="${lamp}" data-option="([^"]*)"`));
    if (opt) options.add(opt[1]);
  }
  if (options.size) out = out.replace(/<svg ([^>]*?)class="([^"]*)"/, (_, pre, cls) => `<svg ${pre}class="${cls} ${[...options].join(' ')}"`);
  const where = (o) => {
    if (base == null) return o;
    const n = +o.slice(1);
    return o[0] === 'C' ? `LED ${base + Math.floor((n - 1) / 3)} output ${((n - 1) % 3) + 1} (${o})` : `LED ${base + n} (${o})`;
  };
  for (const p of sig.mod.ports) {
    const o = sig.drive.lamps[p.id];
    const text = o ? `${p.id}: ${where(o)}` : `${p.id}: not lit by this effect`;
    out = out.replace(new RegExp(`(<g class="port" data-port="${p.id}"[^>]*>)`), `$1<title>${esc(text)}</title>`);
  }
  const extra = sig.drive.not_drawn?.length ? ` Not drawn: ${sig.drive.not_drawn.join(', ')}.` : '';
  // drawn to one scale: the size of a signal follows its viewBox (a light shunting signal is small)
  const vb = svg.match(/viewBox="[\d.]+ [\d.]+ [\d.]+ ([\d.]+)"/);
  return `<div class="chain-signal" style="--vbh:${vb ? vb[1] : 100}" title="${esc(`${sig.mod.name}.${extra}`)}" ${base == null ? '' : `data-base="${base}"`} data-sig="${esc(sig.mod.id)}" data-i="${i}">${out}</div>`;
}

// The LED of row i in the simulator's leds[]: its channel's first LED plus its start number.
function signalBase(i) {
  const a = state.analysis;
  const start = a?.led_numbers[i];
  return start == null ? null : (a.channel_start?.[rows()[i].led_channel ?? 0] ?? 0) + start;
}

// The signals of the sheet, drawn for the simulator window.
// The signals of the sheet in the simulator: per row its drive, its first input channel and whether
// its macro reads the inputs as a binary number (`Bin`) or one input per aspect.
function simSignals(m) {
  const out = [];
  rows().forEach((r, i) => {
    const mac = macroOf(r.macro_text);
    const sig = mac && r.enabled && signalOf(mac.name);
    if (!sig || signalBase(i) == null) return;
    const first = m.rowInputs?.[i];
    out.push({ i, r, mac, sig, first, bin: mac.name.includes('Bin'), inCnt: r.in_cnt });
  });
  return out;
}

// Input channels a signal's aspect buttons stand for (left out of the plain input switches).
function signalChannels(m) {
  const set = new Set();
  for (const s of simSignals(m)) if (s.first != null) for (let k = 0; k < s.inCnt; k++) set.add(s.first + k);
  return set;
}

// The signals drawn in the simulator, each with a button per aspect.
function simSignalsHtml(m) {
  const items = simSignals(m).map((s) => {
    const cur = m.aspect?.[s.i] ?? 0;
    const buttons = s.first == null
      ? '<span class="muted">no address</span>'
      : s.sig.drive.aspects.map((name, k) => `<button class="btn ${k === cur ? 'primary' : ''}" data-act="sim-aspect" data-i="${s.i}" data-k="${k}">${esc(name)}</button>`).join('');
    return `<figure class="sim-signal"><div class="sim-signal-art">${signalHtml(s.sig, signalBase(s.i), s.i)}</div><figcaption>${esc(s.r.description || macroTitle(s.mac))}</figcaption><div class="sim-aspects">${buttons}</div></figure>`;
  }).join('');
  return items ? `<div class="sim-signals">${items}</div>` : '';
}

// Shows aspect k of the signal in row i: a short press on input InCh+k, as a DCC button sends it
// (the macro keeps the last pressed input); for a Bin macro the inputs carry k as a binary number.
async function simAspect(m, i, k) {
  const s = simSignals(m).find((x) => x.i === i);
  if (!s || s.first == null) return;
  m.aspect = { ...(m.aspect || {}), [i]: k };
  if (s.bin) {
    for (let b = 0; b < s.inCnt; b++) await invoke('sim_set_input', { channel: s.first + b, on: ((k >> b) & 1) === 1 });
  } else {
    await invoke('sim_set_input', { channel: s.first + k, on: true });
    setTimeout(() => invoke('sim_set_input', { channel: s.first + k, on: false }), 200);
  }
  renderModal();
}

// The LED (in the simulator's leds[]) of a drive output, from the macro's LED `base`.
function outputLed(base, out) {
  const n = +out.slice(1);
  return out[0] === 'C' ? base + Math.floor((n - 1) / 3) : base + n;
}

// The lit colour of a lamp in a signal drawing (the fill of its overlay).
function lampColor(mod, lamp) {
  const svg = MODULES?.svgs?.[mod.svg] || '';
  const g = svg.match(new RegExp(`data-port="${lamp}"[^>]*>[^]*?class="sf-lit"[^>]*fill="([^"]*)"`));
  return g ? g[1] : null;
}

// Hovering a drawn signal marks its LEDs in the simulator's strip (one lamp: that lamp's LED);
// hovering an LED marks the signal that uses it.
function simHover(target) {
  document.querySelectorAll('#sim-leds .led.hl, .sim-signal.hl, .sim-input.hl').forEach((e) => e.classList.remove('hl'));
  const m = state.modal;
  if (!document.getElementById('sim-leds') || m?.type !== 'simulate' || !m.rowLeds) return;
  const markLeds = (ks) => document.querySelectorAll('#sim-leds .led').forEach((d) => { if (ks.has(+d.dataset.k)) d.classList.add('hl'); });
  const rowsOfChannel = (ch) => rows().map((r, i) => i).filter((i) => {
    const f = m.rowInputs?.[i];
    return f != null && ch >= f && ch < f + Math.max(rows()[i].in_cnt, 1);
  });
  const led = target.closest?.('#sim-leds .led');
  if (led) {
    const k = +led.dataset.k;
    const owning = new Set([...m.rowLeds].filter(([, ks]) => ks.includes(k)).map(([i]) => i));
    document.querySelectorAll('.sim-signal .chain-signal[data-i]').forEach((el) => { if (owning.has(+el.dataset.i)) el.closest('.sim-signal').classList.add('hl'); });
    document.querySelectorAll('.sim-input').forEach((b) => { if (rowsOfChannel(+b.dataset.i).some((i) => owning.has(i))) b.classList.add('hl'); });
    return;
  }
  const btn = target.closest?.('.sim-input');
  if (btn) {
    markLeds(new Set(rowsOfChannel(+btn.dataset.i).flatMap((i) => m.rowLeds.get(i) || [])));
    return;
  }
  const el = target.closest?.('.sim-signal')?.querySelector('.chain-signal[data-base]');
  if (!el) return;
  const row = rows()[+el.dataset.i];
  const sig = row && signalOf(macroOf(row.macro_text)?.name);
  if (!sig) return;
  const lamp = target.closest('[data-port]')?.dataset.port;
  const outs = lamp && sig.drive.lamps[lamp] ? [sig.drive.lamps[lamp]] : Object.values(sig.drive.lamps);
  markLeds(new Set(outs.map((o) => outputLed(+el.dataset.base, o))));
}
document.addEventListener('mouseover', (ev) => simHover(ev.target));

// Lights the drawn signals from the simulator's LEDs (r, g, b bytes per LED in strip order).
function lightSignals(leds) {
  document.querySelectorAll('.chain-signal[data-base]').forEach((el) => {
    const base = +el.dataset.base;
    const row = rows()[+el.dataset.i];
    const sig = row && signalOf(macroOf(row.macro_text)?.name);
    if (!sig) return;
    for (const [lamp, o] of Object.entries(sig.drive.lamps)) {
      const b = outputByte(base, o);
      const v = o[0] === 'C' ? leds[b] || 0 : Math.max(leds[b] || 0, leds[b + 1] || 0, leds[b + 2] || 0);
      // the macros dim their LEDs (MaxBrightness 16..128); any lit output shows as a clearly lit lamp
      el.style.setProperty(`--${lamp}`, v ? Math.min(1, 0.55 + v / 64).toFixed(2) : '0');
    }
  });
}

// How many LED positions a row takes from its start number, as the bus map counts them.
function rowLedCount(r) {
  const leds = r.leds.trim();
  if (!leds) return 0;
  return /C/.test(leds) ? 1 : Math.max(parseInt(leds, 10) || 0, 0);
}

// The LED chain, read only: per LED channel the rows in chain order, grouped by the
// "Verteiler / Stecker" columns (documentation in the Excel tool). The table stays leading:
// this view never changes rows, their order or their checkboxes.
function chainHtml() {
  const a = state.analysis;
  if (!a) return '<div class="empty">…</div>';
  const channels = new Map();
  rows().forEach((r, i) => {
    const ch = r.led_channel ?? 0;
    if (!channels.has(ch)) channels.set(ch, []);
    channels.get(ch).push(i);
  });
  if (!channels.size) return `<div class="empty">This sheet is empty.</div>`;
  const splitters = (idx) => {
    // distributors in the order they first appear in this channel, with the rows on each plug
    const byDist = new Map();
    for (const i of idx) {
      const r = rows()[i];
      const d = r.distributor.trim();
      if (!d) continue;
      if (!byDist.has(d)) byDist.set(d, new Map());
      const plugs = byDist.get(d);
      const p = r.plug.trim();
      if (!plugs.has(p)) plugs.set(p, []);
      plugs.get(p).push(i);
    }
    return [...byDist].map(([d, plugs]) => splitterHtml(d, plugs)).join('');
  };
  const plugKey = (r) => `${r.distributor.trim()}\u0000${r.plug.trim()}`;
  const parts = [...channels].sort(([x], [y]) => x - y).map(([ch, idx]) => {
    // consecutive rows on the same distributor and plug form one segment of the chain
    const segs = [];
    for (const i of idx) {
      const k = plugKey(rows()[i]);
      if (!segs.length || segs[segs.length - 1].key !== k) segs.push({ key: k, rows: [] });
      segs[segs.length - 1].rows.push(i);
    }
    const seen = new Map();
    segs.forEach((g) => seen.set(g.key, (seen.get(g.key) || 0) + 1));
    const segHtml = segs.map((g) => {
      const r0 = rows()[g.rows[0]];
      const d = r0.distributor.trim(), p = r0.plug.trim();
      const title = d || p
        ? `<b>${esc(tx('distributor'))} ${esc(d || '–')}</b><span class="muted">·</span><b>${esc(tx('plug'))} ${esc(p || '–')}</b>`
        : `<span class="muted">No distributor or plug entered</span>`;
      const split = (d || p) && seen.get(g.key) > 1
        ? `<span class="chain-warn" title="The same distributor and plug appear again elsewhere in this channel, with other rows in between. The chain passes a plug once.">also elsewhere in the chain</span>` : '';
      const items = g.rows.map((i) => {
        const r = rows()[i];
        const m = macroOf(r.macro_text);
        const kind = outputKind(r, m);
        const start = a.led_numbers[i];
        const sig = m && signalOf(m.name);
        const n = rowLedCount(r);
        let pos;
        if (start == null) pos = '<span class="muted">off</span>';
        else if ((parseInt(r.leds, 10) || 0) < 0) pos = `<span class="muted">back to #${start + parseInt(r.leds, 10)}</span>`;
        else if (kind === 'logic' || n === 0) pos = '<span class="muted">no LED</span>';
        else if (/C/.test(r.leds)) pos = `#${start} <span class="muted">${esc(r.leds.replace('^', '').trim())}</span>`;
        else pos = n === 1 ? `#${start}` : `#${start}–${start + n - 1}`;
        return `
          <div class="chain-row ${r.enabled ? '' : 'off'} ${kind}" data-act="row" data-i="${i}" aria-selected="${i === state.sel}">
            <span class="mono pos">${pos}</span>
            <span class="grow">${esc(r.description || (m ? macroTitle(m) : 'Untitled'))}</span>
            <span class="muted">${esc(m ? macroTitle(m) : r.macro_text.split('(')[0])}</span>
            ${r.filter.trim() ? `<span class="chain-group">${esc(r.filter.trim())}</span>` : ''}
            ${sig ? signalHtml(sig, signalBase(i), i) : ''}
          </div>`;
      }).join('');
      return `<div class="chain-seg"><div class="chain-seg-head">${title}${split}</div>${items}</div>`;
    }).join('<div class="chain-link" aria-hidden="true"></div>');
    return `
      <section class="chain-channel" aria-label="LED channel ${ch}">
        <div class="chain-head"><b>LED channel ${ch}</b><span class="muted">${a.leds_per_channel[ch] ?? 0} LEDs · ${idx.length} rows</span></div>
        ${splitters(idx)}
        ${segHtml}
      </section>`;
  }).join('');
  return `<div class="chain">${parts}<div class="hint">The chain in the order of the table. Groups come from the columns “${esc(tx('distributor_plug'))}”. This view does not change the table.</div></div>`;
}

function busmapHtml() {
  const a = state.analysis;
  if (!a) return '';
  const owner = new Map();
  rows().forEach((r, i) => {
    const start = a.led_numbers[i];
    if (start == null || (r.led_channel ?? 0) !== 0) return;
    const m = macroOf(r.macro_text);
    const kind = outputKind(r, m);
    const leds = r.leds.trim();
    const n = /C/.test(leds) ? 1 : Math.max(parseInt(leds, 10) || 0, 0);
    // Rows can share an LED: the single channels C1/C2/C3 of one WS2811, or an LED reused with Next_LED(-1).
    // The first row decides how the cell is drawn; every row that uses it can highlight it (issue #83).
    const name = r.description || (m ? macroTitle(m) : '');
    for (let k = 0; k < n; k++) {
      const o = owner.get(start + k);
      if (o) { o.rows.push(i); if (name && !o.names.includes(name)) o.names.push(name); }
      else owner.set(start + k, { i, kind, rows: [i], names: name ? [name] : [] });
    }
  });
  const used = a.leds_per_channel[0];
  const shown = Math.min(Math.max(32, Math.ceil(used / 32) * 32), 256);
  let cells = '';
  for (let n = 0; n < shown; n++) {
    const o = owner.get(n);
    if (!o) { cells += `<div title="#${n} free"></div>`; continue; }
    const shownRow = rowVisible(rows()[o.i]);
    // with more than one row selected, every LED of the selection is marked (#56)
    const own = o.rows.includes(state.sel);
    const sel = own || (isMulti() && o.rows.some((k) => state.multi.has(rows()[k])));
    const cls = (o.kind === 'servo' ? 'servo' : o.kind === 'sound' ? 'sound' : 'led') + (sel ? ' sel' : '') + (shownRow ? '' : ' dim');
    const g = o.kind === 'servo' ? 'S' : o.kind === 'sound' ? '♪' : '';
    const title = `#${n} — ${o.names.join(', ')}`;
    // a click selects the cell's first row, or keeps the selection when it is already one of its rows
    cells += shownRow
      ? `<div class="${cls}" title="${esc(title)}" data-act="row" data-i="${own ? state.sel : o.i}">${g}</div>`
      : `<div class="${cls}" title="${esc(title)}">${g}</div>`;
  }
  return `
    <section class="busmap" aria-label="LED bus">
      <div class="legend">
        <b style="color:var(--text)">LED bus · channel 0</b>
        <span style="display:flex;align-items:center;gap:5px"><span class="dot" style="background:var(--light)"></span>LED</span>
        <span style="display:flex;align-items:center;gap:5px"><span class="dot" style="border:1.5px solid var(--motion);border-radius:2px"></span>Servo board</span>
        <span style="display:flex;align-items:center;gap:5px"><span class="dot" style="border:1.5px solid var(--sound);border-radius:2px"></span>Sound board</span>
        <span style="flex:1"></span>
        <span>${used} of ${a.total_leds} positions on channel 0</span>
      </div>
      <div class="cells">${cells}</div>
    </section>`;
}

// ---------------------------------------------------------------- rendering: inspector

function renderInspector() {
  const el = $('#inspector');
  if (!el) return;
  const r = rows()[state.sel];
  if (!r) {
    el.innerHTML = `<div class="label">Inspector</div><div class="muted">Select an effect to edit it.</div>`;
    return;
  }
  if (isMulti()) {
    const idx = selIndexes();
    const sel = idx.map((k) => rows()[k]);
    const groups = [...new Set(sel.map((x) => x.filter.trim()))];
    const block = selIsBlock();
    const notBlock = block ? '' : 'disabled title="Only a continuous block of effects can be moved"';
    el.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:4px">
        <span class="label">Selection</span>
        <div style="font-size:16px;font-weight:600">${idx.length} effects selected</div>
      </div>
      <div class="section">
        <div class="h">Arrange</div>
        <div class="grid2">
          <button class="btn" data-act="up" ${notBlock}>Move Up</button>
          <button class="btn" data-act="down" ${notBlock}>Move Down</button>
          <button class="btn" data-act="dup">Duplicate</button>
          <button class="btn" data-act="del">Delete…</button>
        </div>
        ${block ? '' : '<div class="hint">Moving works on a continuous block of effects.</div>'}
      </div>
      <div class="section">
        <div class="h">Active</div>
        <div class="grid2">
          <button class="btn" data-act="sel-enable">Enable all</button>
          <button class="btn" data-act="sel-disable">Disable all</button>
        </div>
      </div>
      <div class="section">
        <label class="field" title="${esc(`Stored in the column “${tx('filter')}”, as in the Excel tool`)}">Group
          <input class="input" id="sel-group" value="${groups.length === 1 ? esc(groups[0]) : ''}" list="group-names" placeholder="${groups.length > 1 ? 'Several groups · type one for all' : 'No group · pick one or type a new name'}"></label>
        <datalist id="group-names">${groupNames().map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
        <div class="hint">Sets the group of all ${idx.length} effects.</div>
      </div>
      <div class="hint">Ctrl+click (⌘+click on a Mac) adds or removes an effect, Shift+click selects a range. <button class="btn small" data-act="sel-one">Select one</button></div>`;
    return;
  }
  if (isComment(r)) {
    el.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:4px">
        <span class="label">Comment</span>
        <input class="input" data-bind="description" value="${esc(r.description)}" placeholder="Comment" style="font-size:16px;font-weight:600;height:38px">
        <label class="field" title="${esc(`Stored in the column “${tx('filter')}”, as in the Excel tool`)}">Group
          <input class="input" data-bind="filter" value="${esc(r.filter)}" list="group-names" placeholder="No group · pick one or type a new name"></label>
        <datalist id="group-names">${groupNames().map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
      </div>
      <div class="hint">A line of text between the effects. It doesn’t end up in the Arduino program; the Excel tool keeps it as an inactive row with only a ${esc(tx('description'))}.</div>`;
    return;
  }
  const m = macroOf(r.macro_text);
  const sx = sheet().protocol === 'Selectrix';
  const params = m ? paramRows(m, r.macro_text) : [];
  // No #InCh (InCnt 0): the effect can't be switched, the Excel tool reports an address as an error (#63).
  // A field that already has an address stays editable, so it can be removed.
  const noInput = !(Number(r.in_cnt) > 0);
  const lockInput = noInput && !r.address.trim() ? 'disabled title="This effect has no input (#InCh)"' : '';
  el.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:4px">
      <span class="label">${esc(m ? (macroGroups(m)[0] || 'Effect') : 'Effect')}</span>
      <input class="input" data-bind="description" value="${esc(r.description)}" placeholder="Name / description" style="font-size:16px;font-weight:600;height:38px">
      <label class="field" title="${esc(`Stored in the column “${tx('filter')}”, as in the Excel tool`)}">Group
        <input class="input" data-bind="filter" value="${esc(r.filter)}" list="group-names" placeholder="No group · pick one or type a new name"></label>
      <datalist id="group-names">${groupNames().map((g) => `<option value="${esc(g)}"></option>`).join('')}</datalist>
    </div>
    <div id="insp-diag"></div>

    <div class="section">
      <div class="h">Effect</div>
      <div class="effect-card">
        <div class="t"><b>${esc(m ? macroTitle(m) : 'Custom macro')}</b><button class="btn small" data-act="change">Change…</button></div>
        ${m ? `<div class="hint">${esc(mtext(m).short || '')}</div>` : ''}
      </div>
      ${params.map((p) => `<div style="display:flex;justify-content:space-between;gap:10px;font-size:12px"><span class="muted">${esc(p.label)}</span><span class="mono" style="text-align:right;overflow-wrap:anywhere">${esc(p.value)}</span></div>`).join('')}
    </div>

    <div class="section">
      <div class="h">Trigger</div>
      <div class="grid2">
        <label class="field">${esc(tx(sx ? 'sx_channel' : 'address'))}
          <input class="input mono" data-bind="address" value="${esc(r.address)}" placeholder="${noInput ? 'no input' : 'always on'}" ${lockInput}></label>
        ${sx ? `<label class="field">${esc(tx('bit_pos'))}<input class="input mono" data-bind="bit_pos" value="${esc(r.bit_pos)}" ${lockInput}></label>` : `
        <label class="field">${esc(tx('type'))}
          <select class="select" data-bind="input_type" ${lockInput}>
            <option value="">—</option>
            ${INPUT_TYPES.map(([v, l]) => `<option value="${v}" ${r.input_type === v ? 'selected' : ''}>${esc(tx(l))}</option>`).join('')}
          </select></label>`}
      </div>
      ${sx ? `<label class="field">${esc(tx('type'))}<select class="select" data-bind="input_type" ${lockInput}><option value="">—</option>${INPUT_TYPES.map(([v, l]) => `<option value="${v}" ${r.input_type === v ? 'selected' : ''}>${esc(tx(l))}</option>`).join('')}</select></label>` : ''}
      <div class="grid2">
        <label class="field">${esc(tx('start_value'))}<input class="input mono" data-bind="start_value" value="${esc(r.start_value)}" placeholder="0"></label>
      </div>
      <div class="hint">${noInput
        ? (r.address.trim()
          ? 'This effect has no input (#InCh), so it is always on and can’t be switched. Remove the address.'
          : 'This effect has no input (#InCh), so it is always on and can’t be switched.')
        : `Uses ${r.in_cnt} input channel${r.in_cnt === 1 ? '' : 's'}. An empty address keeps the effect always on.`}</div>
    </div>

    <div class="section">
      <div class="h">Wiring</div>
      <div class="grid3">
        <label class="field">${esc(tx('distributor'))}<input class="input mono" data-bind="distributor" value="${esc(r.distributor)}"></label>
        <label class="field">${esc(tx('plug'))}<input class="input mono" data-bind="plug" value="${esc(r.plug)}"></label>
        <label class="field">LED channel<input class="input mono" data-bind="led_channel" value="${r.led_channel ?? ''}" placeholder="0"></label>
      </div>
    </div>

    <details class="section">
      <summary class="muted" style="cursor:pointer;font-size:12px">For experts: macro and counts</summary>
      <label class="field" style="margin-top:10px">Macro (one per line)
        <textarea class="textarea" rows="3" data-bind="macro_text" spellcheck="false">${esc(r.macro_text)}</textarea></label>
      <div class="grid3">
        <label class="field">${esc(tx('leds'))}<input class="input mono" data-bind="leds" value="${esc(r.leds)}"></label>
        <label class="field">${esc(tx('in_cnt'))}<input class="input mono" data-bind="in_cnt" value="${r.in_cnt}"></label>
        <label class="field">${esc(tx('loc_in_ch'))}<input class="input mono" data-bind="loc_in_ch" value="${r.loc_in_ch}"></label>
      </div>
    </details>`;
  renderDiag();
}

function renderDiag() {
  const el = $('#insp-diag');
  if (!el) return;
  const msgs = (state.analysis?.errors ?? []).filter((d) => d.row === state.sel).map((d) => d.message);
  el.innerHTML = msgs.length ? `<div class="diag" style="white-space:pre-line">${msgs.map(esc).join('<br>')}</div>` : '';
}

/** A parameter's label in the chosen language. The workbook labels the LED channel (Cx) "=> Dialog",
 *  which only made sense in Excel's dialog: there the name is shown, also in the Inspector (#42). */
function paramLabel(n) {
  const l = paramText(cat.params.get(n)).label;
  return l && l !== '=> Dialog' ? l : n;
}

/** Parameter label/value pairs of a filled macro call, for display. */
function paramRows(m, text) {
  const names = protoParams(m.prototype);
  const args = callArgs(text.split('\n')[0]);
  const out = [];
  let ai = 0;
  for (const n of names) {
    if (n === '...') {
      const rest = args.slice(ai);
      if (rest.length) out.push({ label: m.dialog === 'House' ? (m.name === 'House' ? 'Rooms' : 'Lights') : paramText(cat.params.get('...')).label || '...', value: rest.join(', ') });
      break;
    }
    if (n === 'OutList') {
      // Counter's targets: all arguments from here on, not only the first
      const rest = args.slice(ai);
      if (rest.length) out.push({ label: paramLabel(n), value: rest.join(', ') });
      break;
    }
    const v = args[ai++];
    if (n === 'LED' || n === 'B_LED' || n === 'InCh' || v == null) continue;
    const colour = cat.params.get(n)?.type === 'CX' ? cxColour(v) : '';
    out.push({ label: paramLabel(n), value: colour ? `${v} · ${colour}` : v });
  }
  return out;
}

function protoParams(proto) {
  const i = proto.indexOf('(');
  if (i < 0) return [];
  const inner = proto.slice(i + 1).replace(/\)\s*$/, '');
  return inner.trim() ? inner.split(',').map((s) => s.trim()) : [];
}

function callArgs(call) {
  const i = call.indexOf('(');
  const j = call.lastIndexOf(')');
  if (i < 0 || j <= i) return [];
  const inner = call.slice(i + 1, j);
  if (!inner.trim()) return [];
  const out = [];
  let depth = 0, cur = '';
  for (const c of inner) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

// ---------------------------------------------------------------- rendering: status bar

function renderStatus() {
  const el = $('#statusbar');
  if (!el) return;
  const a = state.analysis;
  const errs = a?.errors ?? [];
  const warns = a?.warnings ?? [];
  const first = errs[0];
  el.innerHTML = `
    ${!a ? '<span>Checking…</span>' : errs.length
      ? `<button data-act="goto-error"><span class="dot" style="background:var(--err)"></span>${errs.length} problem${errs.length === 1 ? '' : 's'} — ${esc((first.row != null ? `row ${first.row + 1}: ` : '') + first.message)}</button>`
      : '<span style="display:flex;align-items:center;gap:6px"><span class="dot" style="background:var(--ok)"></span>Ready to upload</span>'}
    ${warns.map((w) => `<span style="display:flex;align-items:center;gap:6px"><span class="dot" style="background:var(--accent)"></span>${esc(w.message)}</span>`).join('')}
    <span class="grow"></span>
    <button data-act="settings">${ICON.gear} ${esc(state.layout.board.platform)} · ${esc(state.layout.board.fqbn)}</button>
    <span class="mono">MobaLedLib ${esc(state.catalog?.lib_version || '')}</span>`;
}

// ---------------------------------------------------------------- welcome

function welcomeHtml() {
  const recent = recentList();
  const w = state.welcome || (state.welcome = { protocol: 'DCC', platform: 'AM328', name: '' });
  return `
    <div class="welcome">
      <aside>
        <div style="display:flex;align-items:center;gap:10px">${ICON.logo}<b style="font-size:17px">MobaLedLib Studio</b></div>
        <div class="navgroup">
          <div class="label" style="padding:0 8px 6px">Recent</div>
          ${recent.length ? recent.map((r) => `<button class="recent" data-act="recent" data-path="${esc(r.path)}" title="${esc(r.path)}"><b>${esc(r.name)}</b>${recentPath(r.path)}</button>`).join('') : '<div class="hint" style="padding:0 8px">Layouts you open or save show up here. Open one with <i>File › Open…</i> or drop it onto this window.</div>'}
        </div>
        ${EXAMPLES.length ? `<div class="navgroup">
          <div class="label" style="padding:0 8px 6px">Examples</div>
          ${EXAMPLES.map((name, i) => `<button class="recent" data-act="example" data-i="${i}"><b>${esc(name)}</b></button>`).join('')}
        </div>` : ''}
        <div class="dropzone">
          <b>Coming from the Excel generator?</b>
          <span class="muted" style="line-height:1.5">In Excel, use <i>Save data to file</i>, then drop the <span class="mono">.MLL_pgf</span> file onto this window or choose <i>File › Import .MLL_pgf…</i> All sheets and effects come across.</span>
        </div>
        <span class="hint" style="margin-top:auto">MobaLedLib ${esc(state.catalog?.lib_version || '')} · ${state.catalog?.macros.length ?? 0} effects</span>
      </aside>
      <main>
        <div>
          <h1>Start a new layout</h1>
          <p class="muted" style="margin:8px 0 0;font-size:14px">Two questions, then you’re adding effects. You can change both later.</p>
        </div>
        <label class="field" style="max-width:420px">Name<input class="input" id="new-name" value="${esc(w.name)}" placeholder="e.g. Anlage Altstadt" style="height:38px;font-size:14px"></label>
        <section style="display:flex;flex-direction:column;gap:12px">
          <b>1 · How do you control your layout?</b>
          <div class="cards" role="radiogroup" aria-label="Command system">
            ${PROTOCOLS.map(([v, l, d]) => `<button class="card" role="radio" aria-checked="${w.protocol === v}" data-act="w-protocol" data-v="${v}"><b>${esc(tx(l))}</b><span>${esc(d)}</span></button>`).join('')}
          </div>
        </section>
        <section style="display:flex;flex-direction:column;gap:12px">
          <b>2 · Which controller drives the LEDs?</b>
          <div class="cards" role="radiogroup" aria-label="Controller">
            ${PLATFORMS.map(([v, l, d]) => `<button class="card" role="radio" aria-checked="${w.platform === v}" data-act="w-platform" data-v="${v}"><b>${esc(tx(l))}</b><span>${esc(d)}</span></button>`).join('')}
          </div>
        </section>
        <div><button class="btn primary" data-act="create" style="height:44px;padding:0 22px">Create layout</button></div>
      </main>
    </div>`;
}

// ---------------------------------------------------------------- modals

function closeModal() {
  if (state.modal?.unlisten) state.modal.unlisten();
  state.modal = null;
  renderModal();
}

function renderModal() {
  const root = $('#modal-root');
  const m = state.modal;
  // While a window is open the page behind it is inert: it can't be clicked or tabbed to, and
  // find (Ctrl+F) only searches the window, not the effect table as well (#62)
  $('#app').inert = !!m;
  if (!m) { root.innerHTML = ''; return; }
  const html = {
    picker: pickerHtml,
    upload: uploadHtml,
    header: headerHtml,
    settings: settingsHtml,
    sheet: newSheetHtml,
    simulate: simulateHtml,
  }[m.type]();
  const kept = m.type === 'picker' ? pickerScroll(m) : null;
  root.innerHTML = `<div class="backdrop" data-act="backdrop">${html}</div>`;
  if (kept) kept();
  if (m.type === 'picker' && m.reveal) {
    m.reveal = false;
    for (const el of document.querySelectorAll('.picker-cats [aria-current="true"], .picker-list [aria-selected="true"]')) {
      el.scrollIntoView({ block: 'center' });
    }
  }
  if (m.type === 'picker') $('#picker-q')?.focus();
  if (m.type === 'upload') { const lg = $('#log'); if (lg) lg.scrollTop = lg.scrollHeight; }
}

// ----- new sheet

function newSheetHtml() {
  const m = state.modal;
  return `
    <div class="modal narrow" role="dialog" aria-modal="true" aria-label="New sheet">
      <div class="modal-head"><h2>New sheet</h2></div>
      <div style="padding:16px;display:flex;flex-direction:column;gap:14px">
        <label class="field">Name<input class="input" id="sheet-new-name" value="${esc(m.name)}"></label>
        <div class="cards" role="radiogroup" aria-label="Command system">
          ${PROTOCOLS.map(([v, l, d]) => `<button class="card" role="radio" aria-checked="${m.protocol === v}" data-act="sheet-protocol" data-v="${v}"><b>${esc(tx(l))}</b><span>${esc(d)}</span></button>`).join('')}
        </div>
        <div class="hint">Each sheet is uploaded to its own LED Arduino.</div>
      </div>
      <div class="modal-foot">
        ${state.layout.sheets.length > 1 ? '' : ''}
        <span class="grow"></span>
        <button class="btn" data-act="close">${esc(tx('cancel'))}</button>
        <button class="btn primary" data-act="sheet-create">Create sheet</button>
      </div>
    </div>`;
}

// ----- effect picker

function openPicker(editIndex = -1) {
  const m = { type: 'picker', edit: editIndex, cat: 'All', q: '', sel: null, values: {}, extra: [], error: '' };
  if (editIndex >= 0) {
    const r = rows()[editIndex];
    const def = macroOf(r.macro_text);
    if (def) {
      selectMacro(m, def, r.macro_text);
      // Start in the effect's own group, with the list scrolled to the effect (#43)
      m.cat = groupKey(def);
      m.reveal = true;
    }
  }
  state.modal = m;
  renderModal();
}

function selectMacro(m, def, existing) {
  m.sel = def.name;
  m.error = '';
  m.values = {};
  m.extra = [];
  const names = protoParams(def.prototype);
  const args = existing ? callArgs(existing.split('\n')[0]) : null;
  let ai = 0;
  for (const n of names) {
    if (n === '...') {
      if (def.dialog !== 'House') {
        // Logic: the rest of the line is one expression, typed in a text field (#60)
        m.extra = [args ? args.slice(ai).join(', ') : (cat.params.get('...')?.default || '')];
        break;
      }
      m.extra = args ? args.slice(ai) : (def.name.startsWith('GasLight') ? ['GAS_LIGHT', 'GAS_LIGHT'] : ['ROOM_DARK', 'ROOM_BRIGHT', 'ROOM_WARM_W']);
      break;
    }
    // Counter's targets (OutList) are all arguments from here on, not only the first
    const v = args ? (n === 'OutList' ? (args.length > ai ? args.slice(ai).join(', ') : undefined) : args[ai]) : undefined;
    ai++;
    if (n === 'LED' || n === 'B_LED' || n === 'InCh' || n === '' || n.startsWith('#')) continue;
    const p = cat.params.get(n);
    m.values[n] = v ?? (p?.default || (p?.type === 'CX' ? 'C1' : ''));
  }
}

/** [key, label, count] per category; the label is in the chosen language. */
function pickerCategories() {
  const cats = new Map([['All', ['All', 'All effects', 0]]]);
  for (const def of state.catalog.macros) {
    const k = groupKey(def);
    if (!cats.has(k)) cats.set(k, [k, macroGroups(def)[0] || k, 0]);
    cats.get(k)[2]++;
    cats.get('All')[2]++;
  }
  return [...cats.values()];
}

function pickerList(m) {
  const q = m.q.trim().toLowerCase();
  return state.catalog.macros.filter((def) => {
    if (m.cat !== 'All' && groupKey(def) !== m.cat) return false;
    if (!q) return true;
    const t = mtext(def);
    return [def.name, t.title, t.short, t.group, def.text.en?.title, def.text.de?.title].some((s) => (s || '').toLowerCase().includes(q));
  });
}

// renderModal rebuilds the picker on every click, which would put its panes back at the top (#5).
// Before the rebuild, note where each pane is scrolled; the returned function puts back the panes that
// still show the same thing: the categories always, the effect list while search and category are the
// same, the detail pane while the same effect is selected.
function pickerScroll(m) {
  const panes = [
    ['.picker-cats', ''],
    ['.picker-list', `${m.q}\n${m.cat}`],
    ['.picker-detail', m.sel ?? ''],
  ].map(([sel, view]) => {
    const el = $(sel);
    return { sel, view, top: el && el.dataset.view === view ? el.scrollTop : 0 };
  });
  return () => {
    for (const p of panes) {
      const el = $(p.sel);
      if (!el) continue;
      el.dataset.view = p.view;
      el.scrollTop = p.top;
    }
  };
}

function pickerHtml() {
  const m = state.modal;
  const list = pickerList(m);
  const def = m.sel ? cat.byName.get(m.sel) : null;
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Choose an effect">
      <div class="modal-head">
        <h2>${m.edit >= 0 ? 'Change effect' : 'Add an effect'}</h2>
        <label class="search" style="flex:1 1 auto;max-width:520px">${ICON.search}<span class="sr-only">Search effects</span>
          <input id="picker-q" type="search" placeholder="Search: house, signal, servo, Blink…" value="${esc(m.q)}"></label>
        <span class="grow" style="flex:1"></span>
        ${langSelect()}
        <button class="btn icon" data-act="close" aria-label="${esc(tx('close'))}">✕</button>
      </div>
      <div class="modal-body">
        <nav class="picker-cats" aria-label="Categories">
          ${pickerCategories().map(([k, label, n]) => `<button class="navitem" data-act="pick-cat" data-v="${esc(k)}" aria-current="${m.cat === k}"><span class="grow">${esc(label)}</span><span class="count">${n}</span></button>`).join('')}
        </nav>
        <div class="picker-list" role="listbox" aria-label="Effects">
          ${list.length ? list.map((d) => {
            const [, color] = category(d);
            return `<button class="mcard" role="option" data-act="pick" data-v="${esc(d.name)}" aria-selected="${m.sel === d.name}">
              <span class="t"><span class="dot" style="background:${color}"></span><b>${esc(macroTitle(d))}</b></span>
              <span class="d">${esc(mtext(d).short || '')}</span>
              <span class="m">${esc(d.name)}</span></button>`;
          }).join('') : '<div class="muted">No effect found.</div>'}
        </div>
        <aside class="picker-detail">${def ? pickerDetail(m, def) : '<div class="muted">Choose an effect on the left to see its settings.</div>'}</aside>
      </div>
      <div class="modal-foot">
        <span class="muted" style="font-size:12px">${list.length} of ${state.catalog.macros.length} effects</span>
        <span class="grow"></span>
        <button class="btn" data-act="close">${esc(tx('cancel'))}</button>
        <button class="btn primary" data-act="pick-apply" ${def && def.dialog !== 'ColTab' ? '' : 'disabled'}>${m.edit >= 0 ? 'Apply' : 'Add to sheet'}</button>
      </div>
    </div>`;
}

function pickerDetail(m, def) {
  const t = mtext(def);
  const names = protoParams(def.prototype).filter((n) => !['LED', 'B_LED', 'InCh', '', '...'].includes(n) && !n.startsWith('#'));
  const fields = names.map((n) => {
    const p = cat.params.get(n);
    const pt = paramText(p);
    const label = paramLabel(n);
    const v = m.values[n] ?? '';
    let input;
    if (p?.type === 'CX') {
      input = `<select class="select" data-pv="${esc(n)}">${CX_VALUES.map((c) => `<option value="${c}" ${c === v ? 'selected' : ''}>${c} · ${cxColour(c)}</option>`).join('')}</select>`;
    } else if (p && (p.type === 'List' || /Values:/.test(p.options))) {
      const vals = (p.options.split(';').find((s) => s.trim().startsWith('Values:')) || '').replace(/^\s*Values:/, '').split(',').map((s) => s.trim()).filter(Boolean);
      input = `<select class="select" data-pv="${esc(n)}">${(vals.includes(v) ? vals : [v, ...vals]).map((c) => `<option ${c === v ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>`;
    } else {
      input = `<input class="input mono" data-pv="${esc(n)}" value="${esc(v)}">`;
    }
    const range = p && (p.min || p.max) ? ` (${p.min || '…'} – ${p.max || '…'})` : '';
    // Studio's own notation (D#78): a range of names in Counter's list
    const extra = n === 'OutList' ? '<span class="hint">Separate the names with commas, or give a range: <code>Out0..Out10</code>.</span>' : '';
    return `<label class="field">${esc(label)}${esc(range)}${input}${pt.hint ? `<span class="hint">${esc(pt.hint.split('\n')[0])}</span>` : ''}${extra}</label>`;
  }).join('');
  const hasRest = protoParams(def.prototype).includes('...');
  // Only House and GasLights have a list of rooms or lights; for Logic "..." is the expression
  const rt = paramText(cat.params.get('...'));
  const restField = hasRest && def.dialog !== 'House' ? `
    <label class="field">${esc(rt.label || '...')}<input class="input mono" data-rest value="${esc(m.extra[0] ?? '')}">
      ${rt.hint ? `<span class="hint">${esc(rt.hint.split('\n')[0])}</span>` : ''}
      <span class="hint">Brackets may group terms for readability, e.g. <code>(#InCh AND #InCh+1) OR #InCh+2</code>. They are left out in the header.</span></label>` : '';
  const rooms = hasRest && def.dialog === 'House' ? `
    <div class="section">
      <div class="h">${def.dialog === 'House' ? 'Rooms' : 'Lights'} — one LED each</div>
      <div class="rooms">
        ${m.extra.map((x, i) => `<div class="r"><span class="n">${i + 1}</span>
          <select class="select" data-room="${i}">${(ROOM_TYPES.includes(x) ? ROOM_TYPES : [x, ...ROOM_TYPES]).map((c) => `<option ${c === x ? 'selected' : ''}>${c}</option>`).join('')}</select>
          <button class="btn small icon" data-act="room-del" data-i="${i}" aria-label="Remove">✕</button></div>`).join('')}
      </div>
      <button class="btn small" data-act="room-add" style="align-self:flex-start">${ICON.plus} Add ${def.dialog === 'House' ? 'room' : 'light'}</button>
    </div>` : '';
  return `
    <div><span class="label">${esc(macroGroups(def).join(' › '))}</span><h3 style="margin-top:6px">${esc(macroTitle(def))}</h3></div>
    <div class="long">${esc((t.long || t.short || '').replace(/\|/g, '\n'))}</div>
    ${def.dialog === 'ColTab' ? '<div class="notice bad">This effect needs the color table editor, which MobaLedLib Studio doesn’t have yet.</div>' : ''}
    ${fields || restField ? `<div class="section"><div class="h">Settings</div>${fields}${restField}</div>` : ''}
    ${rooms}
    ${m.error ? `<div class="diag">${esc(m.error)}</div>` : ''}
    <details><summary class="muted" style="cursor:pointer;font-size:12px">For experts: library macro</summary>
      <div class="mono" style="margin-top:8px;font-size:12px;color:var(--text-2);overflow-wrap:anywhere">${esc(def.prototype)}</div></details>`;
}

async function pickerApply() {
  const m = state.modal;
  const def = cat.byName.get(m.sel);
  if (!def) return;
  if (protoParams(def.prototype).includes('...') && def.dialog !== 'House' && !(m.extra[0] || '').trim()) {
    m.error = 'The expression is empty.';
    renderModal();
    return;
  }
  try {
    const f = await invoke('fill_macro', { name: def.name, values: m.values, extra: m.extra });
    if (m.edit >= 0) {
      const r = rows()[m.edit];
      // a comment row is inactive; once it gets an effect, the effect should run
      if (isComment(r)) r.enabled = true;
      Object.assign(r, { macro_text: f.macro_text, leds: f.leds, in_cnt: f.in_cnt, loc_in_ch: f.loc_in_ch });
      if (f.in_cnt > 0 && !r.input_type) r.input_type = f.in_cnt > 1 ? 'red' : 'on_off';
    } else {
      // after the selected effect; with a group shown and nothing selected, after the group's last effect (#40)
      const lastShown = rows().findLastIndex((x) => rowVisible(x));
      const at = state.sel >= 0 ? state.sel + 1 : (state.group !== null && lastShown >= 0 ? lastShown + 1 : rows().length);
      const prev = rows()[state.sel];
      const r = newRow({
        macro_text: f.macro_text, leds: f.leds, in_cnt: f.in_cnt, loc_in_ch: f.loc_in_ch,
        led_channel: prev?.led_channel ?? (parseInt(def.default_channel, 10) || 0),
        filter: state.group ?? (prev?.filter || ''),
        input_type: f.in_cnt > 0 ? (f.in_cnt > 1 ? 'red' : 'on_off') : null,
      });
      rows().splice(at, 0, r);
      state.sel = at;
    }
    closeModal();
    renderSidebar();
    changed({ inspector: true });
  } catch (e) {
    m.error = errText(e);
    renderModal();
  }
}

// ----- generated header

async function openHeader() {
  state.modal = { type: 'header', text: null, errors: null };
  renderModal();
  try {
    state.modal.text = await invoke('generate_header', { layout: state.layout, sheet: state.sheet, lang: state.lang });
  } catch (e) {
    if (state.modal) state.modal.errors = e;
  }
  if (state.modal?.type === 'header') renderModal();
}

function headerHtml() {
  const m = state.modal;
  const body = m.errors
    ? `<div style="padding:16px"><div class="notice bad" style="white-space:pre-line">${esc(errText(m.errors))}</div></div>`
    : m.text == null ? '<div style="padding:16px" class="muted">Generating…</div>'
      : `<pre class="headerview">${esc(m.text.replace(/\r\n/g, '\n'))}</pre>`;
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Generated code">
      <div class="modal-head"><h2>LEDs_AutoProg.h</h2><span class="muted">Generated for sheet “${esc(sheet().name)}”</span><span class="grow" style="flex:1"></span>
        <button class="btn" data-act="copy-header" ${m.text ? '' : 'disabled'}>Copy</button>
        <button class="btn icon" data-act="close" aria-label="${esc(tx('close'))}">✕</button></div>
      <div class="modal-body" style="flex-direction:column">${body}</div>
    </div>`;
}

// ----- settings

function settingsHtml() {
  const l = state.layout;
  const s = l.settings;
  const presets = FQBN_PRESETS.some(([v]) => v === l.board.fqbn) ? FQBN_PRESETS : [[l.board.fqbn, l.board.fqbn], ...FQBN_PRESETS];
  return `
    <div class="modal narrow" role="dialog" aria-modal="true" aria-label="Layout settings">
      <div class="modal-head"><h2>Layout settings</h2><span class="grow" style="flex:1"></span><button class="btn icon" data-act="close" aria-label="${esc(tx('close'))}">✕</button></div>
      <div style="padding:16px;display:flex;flex-direction:column;gap:18px;overflow-y:auto">
        <label class="field">Layout name<input class="input" data-set="name" value="${esc(l.name)}"></label>
        <div class="section"><div class="h">${esc(tx('led_arduino'))}</div>
          <div class="grid2">
            <label class="field">Controller<select class="select" data-set="platform">${PLATFORMS.map(([v, n]) => `<option value="${v}" ${v === l.board.platform ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
            <label class="field">Board (arduino-cli)<select class="select" data-set="fqbn">${presets.map(([v, n]) => `<option value="${esc(v)}" ${v === l.board.fqbn ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
          </div>
        </div>
        <div class="section"><div class="h">${esc(tx('house_times'))}</div>
          <div class="grid2">
            <label class="field">${esc(tx('house_min_t'))}<input class="input mono" data-set="house_min_t" value="${s.house_min_t ?? ''}" placeholder="50"></label>
            <label class="field">${esc(tx('house_max_t'))}<input class="input mono" data-set="house_max_t" value="${s.house_max_t ?? ''}" placeholder="150"></label>
          </div>
        </div>
        <div class="section"><div class="h">Command station</div>
          <div class="grid2">
            <label class="field">${esc(tx('dcc_offset'))}<input class="input mono" data-set="dcc_offset" value="${s.dcc_offset}"><span class="hint">4 for Roco and some others</span></label>
            <label class="field">Simulate button release<select class="select" data-set="gen_button_release_com">
              ${[[0, 'Legacy'], [1, 'Off'], [2, 'Mode 1'], [3, 'Mode 2']].map(([v, n]) => `<option value="${v}" ${v === s.gen_button_release_com ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          </div>
          <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" data-set="use_spi" ${s.use_spi ? 'checked' : ''}> Use SPI between the DCC and the LED Arduino</label>
          <label style="display:flex;gap:10px;align-items:center"><input type="checkbox" data-set="color_test_mode" ${s.color_test_mode ? 'checked' : ''}> ${esc(tx('color_test'))}</label>
        </div>
        <div class="section"><div class="h">${esc(tx('language'))}</div>
          <div>${langSelect()}</div>
          <span class="hint">Only English and German are written by the MobaLedLib authors; the other languages are machine translations from the Excel tool.</span>
        </div>
        ${state.layout.sheets.length > 1 ? `<div class="section"><div class="h">Danger zone</div><button class="btn danger" data-act="del-sheet" style="align-self:flex-start">Delete sheet “${esc(sheet().name)}”</button></div>` : ''}
      </div>
      <div class="modal-foot"><span class="grow"></span><button class="btn primary" data-act="close">Done</button></div>
    </div>`;
}

// ----- upload

// The last arduino-cli check that found everything (#29). Opening the upload dialog again uses it
// instead of checking again; a failed build or Refresh checks again.
let ARDUINO = null; // { status, at }

async function openUpload() {
  const port = state.layout.board.port || '';
  state.modal = { type: 'upload', status: ARDUINO?.status ?? null, checkedAt: ARDUINO?.at ?? null, checking: false, ports: port ? [{ address: port, label: port, board: '' }] : [], portsLoading: false, port, running: false, log: '', step: -1, result: null, errors: null };
  checkHeader(state.modal);
  renderModal();
  if (ARDUINO) loadPorts(state.modal);
  else await refreshUpload();
}

/** Problems in the sheet that stop the build; generating is fast, so this runs on every open. */
async function checkHeader(m) {
  try {
    await invoke('generate_header', { layout: state.layout, sheet: state.sheet, lang: state.lang });
    m.errors = null;
  } catch (e) {
    m.errors = e;
  }
  if (state.modal === m) renderModal();
}

/** The serial ports, in the background: `board list` takes a second or more. */
async function loadPorts(m) {
  m.portsLoading = true;
  if (state.modal === m) renderModal();
  try {
    const ports = await invoke('list_ports');
    // Keep the chosen port in the list while the board is not plugged in
    if (m.port && !ports.some((p) => p.address === m.port)) ports.unshift({ address: m.port, label: m.port + ' (not found)', board: '' });
    m.ports = ports;
    if (!m.port && ports.length) m.port = ports[0].address;
  } catch (e) {
    m.log += errText(e) + '\n';
  }
  m.portsLoading = false;
  if (state.modal === m) renderModal();
}

/** Refresh: look for arduino-cli and the library again, then for the ports. */
async function refreshUpload() {
  const m = state.modal;
  if (!m || m.type !== 'upload' || m.checking) return;
  m.checking = true;
  renderModal();
  try {
    m.status = await invoke('arduino_status');
  } catch (e) {
    m.status = null;
    m.log += errText(e) + '\n';
  }
  m.checking = false;
  m.checkedAt = new Date();
  ARDUINO = m.status?.cli && m.status?.sketch ? { status: m.status, at: m.checkedAt } : null;
  if (state.modal === m) renderModal();
  if (m.status?.cli) await loadPorts(m);
}

function uploadHtml() {
  const m = state.modal;
  const st = m.status;
  const l = state.layout;
  let notice = '';
  if (m.checking) notice = '<div class="muted">Checking for arduino-cli and the MobaLedLib library…</div>';
  else if (!st) notice = '<div class="muted">Looking for arduino-cli…</div>';
  else if (!st.cli) notice = `<div class="notice bad"><div><b>arduino-cli was not found.</b><br>MobaLedLib Studio compiles and uploads with the official <code>arduino-cli</code>. Install it (macOS: <code>brew install arduino-cli</code>, Windows/Linux: see arduino.github.io/arduino-cli), then press Refresh.</div></div>`;
  else if (!st.sketch) notice = `<div class="notice bad"><div><b>The MobaLedLib library is not installed.</b><br>Download the library bundle (all libraries in the versions that work with MobaLedLib) and copy its folders into the <code>libraries</code> folder of your sketchbook, as the page explains. Install the board with <code>arduino-cli core install arduino:avr@1.8.6</code>. Then press Refresh.<br><button class="btn" data-act="open-libraries" style="margin-top:8px">Get the library bundle</button><span class="mono" id="link-error" style="font-size:11px;opacity:.8"></span></div></div>`;
  else notice = `<div class="notice ok"><div>arduino-cli ${esc(st.version)} · MobaLedLib sketch found<br><span class="mono" style="font-size:11px;opacity:.8">${esc(st.sketch)}</span></div></div>`;
  if (!m.checking && m.checkedAt) notice += `<div class="muted" style="font-size:11px;margin-top:-8px">Checked at ${m.checkedAt.toLocaleTimeString()} · Refresh checks again</div>`;
  const errs = m.errors ? `<div class="notice bad" style="white-space:pre-line"><div><b>Fix these problems first:</b><br>${esc(errText(m.errors))}</div></div>` : '';
  const steps = ['Generate', 'Compile', 'Upload'].map((s, i) => {
    const cls = m.result === 'ok' && i <= (m.withUpload ? 2 : 1) ? 'done' : m.step > i ? 'done' : m.step === i ? (m.result === 'fail' ? 'failed' : 'active') : '';
    return `<div class="step ${cls}"><div class="bar"></div><b>${s}</b></div>`;
  }).join('');
  const ready = st?.cli && st?.sketch && !m.errors && !m.running && !m.checking;
  const presets = FQBN_PRESETS.some(([v]) => v === l.board.fqbn) ? FQBN_PRESETS : [[l.board.fqbn, l.board.fqbn], ...FQBN_PRESETS];
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Upload" style="width:min(900px,100%)">
      <div class="modal-head"><h2>Upload to the LED Arduino</h2><span class="muted">Sheet “${esc(sheet().name)}”</span><span class="grow" style="flex:1"></span>
        <button class="btn icon" data-act="close" aria-label="${esc(tx('close'))}" ${m.running ? 'disabled' : ''}>✕</button></div>
      <div style="flex:1;min-height:0;padding:16px;display:flex;flex-direction:column;gap:14px">
        ${notice}${errs}
        <div class="grid2">
          <label class="field">Board<select class="select" id="up-fqbn" ${m.running ? 'disabled' : ''}>${presets.map(([v, n]) => `<option value="${esc(v)}" ${v === l.board.fqbn ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
          <label class="field">Port
            <div style="display:flex;gap:6px">
              <select class="select" id="up-port" ${m.running ? 'disabled' : ''}>
                ${m.ports.length ? '' : `<option value="">${m.portsLoading ? 'Looking for boards…' : 'No board found'}</option>`}
                ${m.ports.map((p) => `<option value="${esc(p.address)}" ${p.address === m.port ? 'selected' : ''}>${esc(p.label)}${p.board ? ' — ' + esc(p.board) : ''}</option>`).join('')}
              </select>
              <button class="btn icon${m.checking || m.portsLoading ? ' spin' : ''}" data-act="up-refresh" aria-label="Refresh" title="Look for arduino-cli, the library and the boards again" ${m.running || m.checking ? 'disabled' : ''}>${ICON.refresh}</button>
            </div></label>
        </div>
        <div class="steps">${steps}</div>
        <div class="phase muted" id="up-phase">${esc(phaseText(m))}</div>
        <pre class="log" id="log">${esc(m.log || 'The compiler output appears here.')}</pre>
      </div>
      <div class="modal-foot">
        <span class="hint">The DCC/Selectrix Arduino needs its own program once; v1 doesn't upload it yet.</span>
        <span class="grow"></span>
        <button class="btn" data-act="up-compile" ${ready ? '' : 'disabled'}>Compile only</button>
        <button class="btn primary" data-act="up-run" ${ready && m.port ? '' : 'disabled'}>${ICON.upload} ${m.running ? 'Working…' : 'Compile & upload'}</button>
      </div>
    </div>`;
}

/** What is happening now and for how long, below the steps (#34). */
function phaseText(m) {
  const secs = (t) => { const s = Math.max(0, Math.round(t / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  if (m.running) return `${m.phase || 'Starting'}… ${secs(Date.now() - m.phaseStart)} (total ${secs(Date.now() - m.started)})`;
  if (m.result === 'ok') return `${m.withUpload ? 'Uploaded' : 'Compiled'} at ${m.doneAt.toLocaleTimeString()} in ${secs(m.doneAt - m.started)}`;
  if (m.result === 'fail') return `Failed after ${secs(m.doneAt - m.started)}`;
  return '';
}

function setPhase(m, phase) {
  if (m.phase === phase) return;
  m.phase = phase;
  m.phaseStart = Date.now();
}

async function runUpload(withUpload) {
  const m = state.modal;
  m.running = true;
  m.withUpload = withUpload;
  m.log = '';
  m.step = 0;
  m.result = null;
  m.started = Date.now();
  m.phase = '';
  setPhase(m, 'Generating');
  if (withUpload) state.layout.board.port = m.port;
  renderModal();
  const tick = setInterval(() => { const el = $('#up-phase'); if (el && state.modal === m) el.textContent = phaseText(m); }, 1000);
  const unBoard = await listen('board-detected', (ev) => {
    // The bootloader check found another board type: keep it in the layout
    state.layout.board.fqbn = String(ev.payload);
    setDirty(true);
  });
  m.unlisten = await listen('build-log', (ev) => {
    const line = String(ev.payload);
    m.log += line + '\n';
    if (m.step < 1) m.step = 1;
    if (/^› Checking which bootloader/.test(line)) setPhase(m, 'Checking the Arduino');
    else if (/^› arduino-cli /.test(line)) setPhase(m, 'Compiling');
    if (/Sketch uses|Der Sketch verwendet/.test(line) && withUpload) { m.step = 2; setPhase(m, 'Uploading'); }
    const attempt = line.match(/attempt (\d+) of (\d+)/);
    if (attempt) setPhase(m, `Uploading: the Arduino does not answer (attempt ${attempt[1]} of ${attempt[2]})`);
    if (state.modal === m) {
      const lg = $('#log');
      if (lg) { lg.textContent = m.log; lg.scrollTop = lg.scrollHeight; }
      const ph = $('#up-phase');
      if (ph) ph.textContent = phaseText(m);
      document.querySelectorAll('.step').forEach((s, i) => { s.className = 'step ' + (m.step > i ? 'done' : m.step === i ? 'active' : ''); });
    }
  });
  try {
    await invoke('build_and_upload', { layout: state.layout, sheet: state.sheet, port: withUpload ? m.port : null, lang: state.lang });
    m.result = 'ok';
    m.step = withUpload ? 3 : 2;
    m.log += withUpload ? '\n✓ Uploaded. The LEDs should start within a few seconds.\n' : '\n✓ Compiled without errors.\n';
    toast(withUpload ? '✓ Uploaded to the Arduino' : '✓ Compiled', false, true);
  } catch (e) {
    m.result = 'fail';
    m.log += '\n✕ ' + errText(e) + '\n';
    ARDUINO = null; // something may have changed: check again next time
  }
  m.doneAt = new Date();
  m.running = false;
  clearInterval(tick);
  unBoard();
  m.unlisten?.();
  m.unlisten = null;
  if (state.modal === m) renderModal();
}

// ----- simulate

/** The LEDs of the sheet run in MobaLedLib's own engine (compiled into the app); the inputs are switches. */
async function openSimulate() {
  const m = { type: 'simulate', starting: true, error: null, leds: [], inputs: [], on: {} };
  state.modal = m;
  renderModal();
  const offLeds = await listen('sim-leds', (ev) => {
    m.leds = ev.payload;
    if (state.modal !== m) return;
    lightSignals(m.leds);
    document.querySelectorAll('#sim-leds .led').forEach((d) => {
      const k = +d.dataset.k;
      const single = m.single?.get(k);
      if (single) {
        // three single lamps on one WS2811: one dot in the colour of the brightest lit lamp (no mixing);
        // the tooltip and the signal drawing show the outputs one by one
        const v = [0, 1, 2].map((c) => m.leds[3 * k + c] || 0);
        const c = v.indexOf(Math.max(...v));
        d.style.background = v[c] ? `color-mix(in srgb, ${single[c] || '#f6f6f6'} ${Math.round(Math.min(1, 0.35 + v[c] / 128) * 100)}%, #000)` : '#000';
        const on = v.map((x, j) => (x ? `output ${j + 1}` : null)).filter(Boolean);
        d.title = `${d.dataset.base || d.title.split(' — ')[0]} — ${on.length ? `lit: ${on.join(', ')}` : 'all outputs off'}`;
        return;
      }
      // a lit LED is shown at least clearly visible, in its own colour: effects such as the signals
      // run at a low MaxBrightness (Gleissperrsignal_RGB: 7 of 255), which would look black
      const [r, g, b] = [m.leds[3 * k] || 0, m.leds[3 * k + 1] || 0, m.leds[3 * k + 2] || 0];
      const mx = Math.max(r, g, b);
      const f = mx ? (110 + mx * 0.57) / mx : 0;
      d.style.background = `rgb(${Math.round(r * f)},${Math.round(g * f)},${Math.round(b * f)})`;
    });
  });
  const offError = await listen('sim-error', (ev) => { m.error = ev.payload; if (state.modal === m) renderModal(); });
  m.unlisten = () => { offLeds(); offError(); invoke('sim_stop'); };
  try {
    const st = await invoke('sim_start', { layout: state.layout, sheet: state.sheet, lang: state.lang });
    m.numLeds = st.num_leds;
    m.inputs = st.inputs;
    m.rowInputs = st.row_inputs;
    // Closed while it was compiling: the simulation started after the stop
    if (state.modal !== m) invoke('sim_stop');
  } catch (e) {
    m.error = e;
  }
  m.starting = false;
  if (state.modal === m) renderModal();
}

// The simulator's LEDs grouped by LED channel (the header puts channel c at leds+channel_start[c]);
// each LED says its channel, its number in the channel and the effects that use it.
function simStripHtml(m) {
  const a = state.analysis;
  const starts = a?.channel_start ?? [0];
  const owners = new Map();
  m.rowLeds = new Map(); // row -> its LEDs in leds[]
  m.single = new Map(); // LED -> [colour of output 1, 2, 3] for LEDs whose outputs are single lamps (WS2811)
  rows().forEach((r, i) => {
    const base = signalBase(i);
    const mac = macroOf(r.macro_text);
    if (base == null || outputKind(r, mac) === 'logic') return;
    const name = r.description || (mac ? macroTitle(mac) : 'Untitled');
    const single = /C/.test(r.leds);
    const sig = mac && signalOf(mac.name);
    // a single-output effect may span more LEDs than its start (DepSignal4: C1-6)
    let n = rowLedCount(r);
    if (single) {
      const hi = r.leds.match(/C\d+-(\d+)/);
      n = hi ? Math.ceil(+hi[1] / 3) : 1;
    }
    if (!n) return;
    m.rowLeds.set(i, []);
    for (let k = base; k < base + n; k++) {
      m.rowLeds.get(i).push(k);
      owners.set(k, [...(owners.get(k) || []), name]);
      if (single && !m.single.has(k)) m.single.set(k, [null, null, null]);
    }
    if (single && sig) {
      for (const [lamp, o] of Object.entries(sig.drive.lamps)) {
        const b = outputByte(base, o);
        const col = lampColor(sig.mod, lamp);
        if (m.single.has(Math.floor(b / 3))) m.single.get(Math.floor(b / 3))[b % 3] = col;
      }
    }
  });
  const groups = [];
  starts.forEach((s, c) => {
    const end = c + 1 < starts.length ? starts[c + 1] : m.numLeds;
    if (end > s) groups.push([c, s, Math.min(end, m.numLeds)]);
  });
  return groups.map(([c, s, e]) => {
    const dots = Array.from({ length: e - s }, (_, j) => {
      const k = s + j;
      const who = owners.get(k);
      const title = `Channel ${c}, LED ${j}${who ? ` · ${who.join(', ')}` : ' · not used'}`;
      if (m.single.has(k)) return `<div class="led" data-k="${k}" data-base="${esc(`${title} (WS2811, three single outputs)`)}" title="${esc(title)}"></div>`;
      return `<div class="led${who ? '' : ' unused'}" data-k="${k}" title="${esc(title)}"></div>`;
    }).join('');
    return `<div class="sim-strip"><span class="sim-strip-head">Channel ${c}<span class="muted"> · ${e - s} LEDs</span></span><div class="sim-strip-leds">${dots}</div></div>`;
  }).join('');
}

function simulateHtml() {
  const m = state.modal;
  let body;
  if (m.error) body = `<div class="notice bad" style="white-space:pre-wrap"><div>${esc(errText(m.error))}</div></div>`;
  else if (m.starting) body = '<div class="muted">Compiling the configuration…</div>';
  else {
    const leds = simStripHtml(m);
    const sigCh = signalChannels(m);
    const inputs = m.inputs.filter((inp) => !sigCh.has(inp.channel)).map((inp) => `<button class="btn sim-input ${m.on[inp.channel] ? 'primary' : ''}" data-act="sim-input" data-i="${inp.channel}">${esc(inp.comment && inp.comment !== '"' ? inp.comment : inp.name)} · ${m.on[inp.channel] ? 'On' : 'Off'}</button>`).join('');
    body = `<div id="sim-leds">${leds}</div>
      ${simSignalsHtml(m)}
      ${m.inputs.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${inputs}</div>` : '<div class="muted">This sheet has no inputs.</div>'}`;
  }
  return `
    <div class="modal" role="dialog" aria-modal="true" aria-label="Simulate" style="width:min(900px,100%)">
      <div class="modal-head"><h2>Simulate</h2><span class="muted">Sheet “${esc(sheet().name)}”</span><span class="grow" style="flex:1"></span>
        <button class="btn icon" data-act="close" aria-label="${esc(tx('close'))}">✕</button></div>
      <div style="flex:1;min-height:0;padding:16px;display:flex;flex-direction:column;gap:14px;overflow:auto">${body}</div>
      <div class="modal-foot"><span class="hint">The LEDs per LED channel, in the order of the strip; hover an LED for the effect that uses it; dim LEDs are shown brighter. A signal switches with a short press per aspect, as a DCC button. LED2Var is not simulated.</span><span class="grow"></span>
        <button class="btn primary" data-act="close">Done</button></div>
    </div>`;
}

// ---------------------------------------------------------------- events

document.addEventListener('click', async (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const i = t.dataset.i != null ? Number(t.dataset.i) : -1;
  if (t.dataset.act === 'backdrop' && ev.target !== t) return;
  // Ctrl/Cmd+click and Shift+click on a table row select more than one (#56)
  const add = IS_MAC ? ev.metaKey : ev.ctrlKey;
  if (t.dataset.act === 'row' && t.classList.contains('trow') && (add || ev.shiftKey) && rows()[i]) { selectWith(i, add, ev.shiftKey); return; }
  await perform(t.dataset.act, t, i);
});

const LIBRARIES_URL = 'https://github.com/CuriousTimo/MobaLedLib-Libraries#readme';

/** Run an action from a button (data-act) or from the native menu (menu item id). */
async function perform(act, t = null, i = -1) {
  const m = state.modal;
  switch (act) {
    // If the browser can't be opened, show the address so it can be typed in
    case 'open-libraries':
      window.__TAURI__.opener.openUrl(LIBRARIES_URL).catch(() => { const e = $('#link-error'); if (e) e.textContent = ' ' + LIBRARIES_URL; });
      break;
    // file
    case 'new': await actNew(); break;
    case 'open': await actOpen(false); break;
    case 'import': await actOpen(true); break;
    case 'save': await actSave(false); break;
    case 'saveas': await actSave(true); break;
    case 'export': await actExport(); break;
    case 'recent': await actOpenPath(t.dataset.path); break;
    case 'example': await actOpenExample(i); break;
    case 'settings': if (state.layout) { state.modal = { type: 'settings' }; renderModal(); } break;

    // welcome
    case 'w-protocol': state.welcome.protocol = t.dataset.v; state.welcome.name = $('#new-name')?.value ?? ''; render(); break;
    case 'w-platform': state.welcome.platform = t.dataset.v; state.welcome.name = $('#new-name')?.value ?? ''; render(); break;
    case 'create': await createLayout($('#new-name').value.trim(), state.welcome.protocol, state.welcome.platform); break;

    // sheets & groups
    case 'sheet': clearMulti(); state.sheet = i; state.sel = rows().length ? 0 : -1; state.group = null; state.groupSel.clear(); state.analysis = null; render(); analyze(); break;
    case 'add-sheet': state.modal = { type: 'sheet', name: `Sheet ${state.layout.sheets.length + 1}`, protocol: sheet().protocol }; renderModal(); break;
    case 'sheet-protocol': m.name = $('#sheet-new-name').value; m.protocol = t.dataset.v; renderModal(); break;
    case 'sheet-create': {
      const fresh = await invoke('new_layout', { name: 'x', protocol: m.protocol, platform: state.layout.board.platform });
      const s = fresh.sheets[0];
      s.name = $('#sheet-new-name').value.trim() || s.name;
      state.layout.sheets.push(s);
      state.sheet = state.layout.sheets.length - 1;
      state.sel = 0;
      closeModal();
      render();
      changed();
      break;
    }
    case 'undo': case 'redo':
      // in a search or dialog field the keys undo the typing there
      if (ownUndoField()) { fieldUndo(document.activeElement, act === 'undo'); break; }
      if (state.modal) break;
      if (act === 'undo') undoStep(undo.back, undo.fwd); else undoStep(undo.fwd, undo.back);
      break;
    case 'rename-group': {
      if (state.ctxGroup == null) break;
      state.renaming = state.ctxGroup;
      renderSidebar();
      const f = $('#group-rename');
      if (f) { f.focus(); f.select(); }
      break;
    }
    case 'ungroup': {
      const g = state.ctxGroup;
      const n = rows().filter((r) => r.filter.trim() === g).length;
      if (g && await dialog.ask(`The group is taken off its ${n} ${n === 1 ? 'effect' : 'effects'}. The effects stay.`, { title: `Remove group “${g}”?`, kind: 'warning', okLabel: 'Remove', cancelLabel: tx('cancel') })) {
        renameGroup(g, '');
      }
      break;
    }
    case 'del-sheet':
      if (await dialog.ask(`“${sheet().name}” and its ${rows().length} effects will be removed.`, { title: 'Delete sheet?', kind: 'warning', okLabel: 'Delete', cancelLabel: tx('cancel') })) {
        state.layout.sheets.splice(state.sheet, 1);
        state.sheet = 0;
        state.sel = rows().length ? 0 : -1;
        render();
        changed();
      }
      break;
    case 'group': clearMulti(); rememberSel(); state.group = t.dataset.g === '' ? null : t.dataset.g; keepSelVisible(); renderSidebar(); renderMain(); renderInspector(); renderDiag(); break;

    // rows
    case 'row': if (state.sel !== i || isMulti()) { clearMulti(); state.sel = i; renderMain(); renderInspector(); } break;
    case 'view': state.view = t.dataset.v; renderMain(); break;
    case 'toggle': rows()[i].enabled = !rows()[i].enabled; changed(); break;
    case 'add': if (state.layout) { clearMulti(); openPicker(-1); } break;
    case 'change': if (rows()[state.sel] && !isMulti()) openPicker(state.sel); break;
    case 'up': moveSel(-1); break;
    case 'down': moveSel(1); break;
    case 'dup': if (selIndexes().length) { duplicateSel(); renderSidebar(); } break;
    case 'comment': if (state.layout) { clearMulti(); addComment(state.sel); } break;
    case 'sel-enable': setSel('enabled', true); break;
    case 'sel-disable': setSel('enabled', false); break;
    case 'sel-one': clearMulti(); renderMain(); renderInspector(); break;
    case 'del': {
      if (isMulti()) {
        const n = selIndexes().length;
        if (await dialog.ask(`${n} effects will be removed from the sheet.`, { title: `Delete ${n} effects?`, kind: 'warning', okLabel: 'Delete', cancelLabel: tx('cancel') })) {
          deleteSel();
          renderSidebar();
        }
        break;
      }
      const r = rows()[state.sel];
      if (!r) break;
      const m = macroOf(r.macro_text);
      const name = r.description || (m ? macroTitle(m) : r.macro_text.split('(')[0]) || 'this effect';
      if (await dialog.ask(`“${name}” will be removed from the sheet.`, { title: 'Delete effect?', kind: 'warning', okLabel: 'Delete', cancelLabel: tx('cancel') })) {
        deleteRow(state.sel);
        renderSidebar();
      }
      break;
    }
    case 'goto-error': {
      const e = state.analysis?.errors?.find((d) => d.row != null);
      if (e) { clearMulti(); state.sel = e.row; state.group = null; renderSidebar(); renderMain(); renderInspector(); }
      break;
    }

    // picker
    case 'pick-cat': m.cat = t.dataset.v; renderModal(); break;
    case 'pick': selectMacro(m, cat.byName.get(t.dataset.v)); renderModal(); break;
    case 'room-add': m.extra.push(m.extra[m.extra.length - 1] || 'ROOM_DARK'); renderModal(); break;
    case 'room-del': m.extra.splice(i, 1); renderModal(); break;
    case 'pick-apply': await pickerApply(); break;

    // header & upload
    case 'header': if (state.layout) await openHeader(); break;
    case 'copy-header': await navigator.clipboard.writeText(m.text); toast('Copied'); break;
    case 'upload': if (state.layout) await openUpload(); break;
    case 'up-refresh': await refreshUpload(); break;
    case 'up-compile': await runUpload(false); break;
    case 'up-run': await runUpload(true); break;
    case 'simulate': if (state.layout) await openSimulate(); break;
    case 'sim-aspect': await simAspect(m, i, +t.dataset.k); break;
    case 'sim-input': m.on[i] = !m.on[i]; await invoke('sim_set_input', { channel: i, on: m.on[i] }); renderModal(); break;

    // modal basics
    case 'close': case 'backdrop': if (!m?.running) closeModal(); break;
  }
}

/** Text fields of the inspector: update the row while typing. */
function bindRow(el) {
  const r = rows()[state.sel];
  if (!r) return;
  const key = el.dataset.bind;
  let v = el.value;
  if (key === 'filter') v = v.trim();
  if (key === 'in_cnt' || key === 'loc_in_ch') v = Math.max(parseInt(v, 10) || 0, 0);
  else if (key === 'led_channel') v = v.trim() === '' ? null : Math.max(parseInt(v, 10) || 0, 0);
  else if (key === 'input_type') v = v || null;
  r[key] = v;
  changed();
  if (key === 'filter') renderSidebar();
}

function bindSetting(el) {
  const l = state.layout;
  const k = el.dataset.set;
  const s = l.settings;
  switch (k) {
    case 'name': l.name = el.value; renderTopbar(); break;
    case 'platform':
      l.board.platform = el.value;
      l.board.fqbn = { AM328: 'arduino:avr:nano', ESP32: 'esp32:esp32:esp32', PICO: 'rp2040:rp2040:rpipico' }[el.value];
      renderModal();
      break;
    case 'fqbn': l.board.fqbn = el.value; break;
    case 'house_min_t': case 'house_max_t': s[k] = el.value.trim() === '' ? null : Math.max(parseInt(el.value, 10) || 0, 0); break;
    case 'dcc_offset': s.dcc_offset = parseInt(el.value, 10) || 0; break;
    case 'gen_button_release_com': s.gen_button_release_com = parseInt(el.value, 10) || 0; break;
    case 'use_spi': case 'color_test_mode': s[k] = el.checked; break;
  }
  setDirty(true);
  scheduleAnalyze();
  renderStatus();
}

document.addEventListener('input', (ev) => {
  const el = ev.target;
  // typing in one field of the layout is one undo step (#94)
  if (el.dataset.bind || el.id === 'sheet-name') undo.nextMerge = `${state.sheet}:${state.sel}:${el.dataset.bind || el.id}`;
  // the group is set when the field is left or Enter is pressed, so typing doesn't make a group per letter
  // (a name picked from the list counts at once)
  const picked = ev.inputType === 'insertReplacementText' || ev.inputType === undefined;
  if (el.dataset.bind && (el.dataset.bind !== 'filter' || picked)) bindRow(el);
  else if (el.id === 'sel-group' && picked) setSel('filter', el.value.trim());
  else if (el.dataset.set && el.type !== 'checkbox' && el.tagName !== 'SELECT') bindSetting(el);
  else if (el.id === 'query') {
    const [a, b] = [el.selectionStart, el.selectionEnd];
    rememberSel(); state.query = el.value; keepSelVisible(); renderMain(); renderInspector(); renderDiag();
    const q = $('#query');
    q.focus();
    q.setSelectionRange(a, b); // where the cursor was, not the end (#59)
  }
  else if (el.id === 'sheet-name') { sheet().name = el.value; setDirty(true); renderSidebar(); }
  else if (el.id === 'picker-q') {
    const [a, b] = [el.selectionStart, el.selectionEnd];
    state.modal.q = el.value;
    renderModal();
    const q = $('#picker-q');
    q.setSelectionRange(a, b); // where the cursor was, not the end (#59)
  } else if (el.dataset.rest != null) state.modal.extra = [el.value];
  else if (el.dataset.pv) state.modal.values[el.dataset.pv] = el.value;
});

document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.dataset.set && (el.type === 'checkbox' || el.tagName === 'SELECT')) bindSetting(el);
  else if (el.dataset.room != null) state.modal.extra[Number(el.dataset.room)] = el.value;
  else if (el.dataset.pv) state.modal.values[el.dataset.pv] = el.value;
  else if (el.id === 'sheet-protocol') { sheet().protocol = el.value; render(); changed(); }
  else if (el.id === 'up-port') state.modal.port = el.value;
  else if (el.id === 'sel-group') setSel('filter', el.value.trim());
  else if (el.dataset.bind === 'filter') bindRow(el);
  else if (el.id === 'lang') {
    state.lang = el.value;
    try { localStorage.setItem('mll.lang', state.lang); } catch { /* storage unavailable */ }
    loadTexts().then(() => { renderModal(); renderMain(); renderInspector(); });
    analyze(); // the generator messages are in the chosen language too
  }
  else if (el.id === 'up-fqbn') { state.layout.board.fqbn = el.value; setDirty(true); renderStatus(); }
});

// Keyboard shortcuts come from the native menu (see build_menu in main.rs).
// The shortcuts of the native menu (main.rs build_menu). On Windows the web view gets the keys
// and the menu never sees them (#32), so the page handles them too. A key that reaches both is
// run once: see fromMenuOrKey().
const IS_MAC = /Mac/.test(navigator.platform);
const SHORTCUTS = {
  KeyN: 'new', KeyO: 'open', KeyS: 'save', 'Shift+KeyS': 'saveas', KeyI: 'import', KeyE: 'export',
  Comma: 'settings', 'Shift+KeyN': 'add', KeyD: 'dup', 'Shift+KeyH': 'header', KeyU: 'upload',
  KeyZ: 'undo', 'Shift+KeyZ': 'redo', KeyY: 'redo',
};
let lastAction = { id: '', at: 0, from: '' };
function fromMenuOrKey(id, from) {
  if (id.startsWith('example:')) {
    if (!state.modal?.running) actOpenExample(Number(id.slice(8)));
    return;
  }
  if (id.startsWith('recent:')) {
    const r = recentList()[Number(id.slice(7))];
    if (r && !state.modal?.running) actOpenPath(r.path);
    return;
  }
  const now = Date.now();
  if (lastAction.id === id && lastAction.from !== from && now - lastAction.at < 500) return;
  lastAction = { id, at: now, from };
  if (state.modal?.running) return;
  perform(id);
}

// Leaving the rename field keeps the new name; an empty name keeps the old one
document.addEventListener('focusout', (ev) => {
  undo.merge = null; // coming back to a field later is a new undo step (#94)
  if (ev.target.id !== 'group-rename' || state.renaming == null) return;
  const from = ev.target.dataset.g;
  renameGroup(from, ev.target.value.trim() || from);
});

document.addEventListener('keydown', (ev) => {
  if (ev.target.id === 'group-rename') {
    if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.target.value = ev.target.dataset.g; ev.target.blur(); }
    return;
  }
  if (ev.key === 'Escape' && state.modal && !state.modal.running) { closeModal(); return; }
  const mod = IS_MAC ? ev.metaKey : ev.ctrlKey;
  // Ctrl/Cmd+A selects all effects shown, Esc goes back to one (#56); not in form fields
  const inField = ev.target.closest?.('input, select, textarea, [contenteditable]');
  if (state.layout && !state.modal && !inField && state.view === 'table') {
    if (ev.key === 'Escape' && isMulti()) { ev.preventDefault(); perform('sel-one'); return; }
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && !mod && !ev.altKey && selIndexes().length) {
      ev.preventDefault();
      fromMenuOrKey('del', 'key');
      return;
    }
    if (mod && !ev.altKey && !ev.shiftKey && ev.code === 'KeyA') {
      ev.preventDefault();
      const shown = shownIndexes();
      if (shown.length) {
        state.multi = new Set(shown.map((k) => rows()[k]));
        if (!shown.includes(state.sel)) state.sel = shown[0];
        if (state.multi.size <= 1) clearMulti();
        renderMain(); renderInspector();
      }
      return;
    }
  }
  let id = null;
  if (mod && !ev.altKey) id = SHORTCUTS[(ev.shiftKey ? 'Shift+' : '') + ev.code];
  else if (ev.altKey && !mod && !ev.shiftKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
    // Alt+Down opens a select's list; leave keys in form fields alone
    if (!ev.target.closest('input, select, textarea')) id = ev.key === 'ArrowUp' ? 'up' : 'down';
  }
  if (!id) return;
  ev.preventDefault();
  fromMenuOrKey(id, 'key');
});

// Native apps have no browser context menu ("Reload", "Inspect"); keep it only where text can be edited.
// An effect row gets its own menu (Change, Duplicate, Move, Delete).
document.addEventListener('contextmenu', (ev) => {
  if (ev.target.closest('input, textarea, [contenteditable]')) return;
  ev.preventDefault();
  // A sheet gets its own menu (Layout Settings, Delete Sheet) (#52)
  const sh = ev.target.closest('.navitem[data-act="sheet"]');
  if (sh && !state.modal) {
    const i = Number(sh.dataset.i);
    if (state.sheet !== i) perform('sheet', null, i);
    invoke('sheet_menu', { count: state.layout.sheets.length }).catch((e) => toast(errText(e), true));
    return;
  }
  // A group gets its own menu (Rename, Remove)
  const gb = ev.target.closest('.navitem[data-act="group"]');
  if (gb && gb.dataset.g && !state.modal) {
    state.ctxGroup = gb.dataset.g;
    invoke('group_menu').catch((e) => toast(errText(e), true));
    return;
  }
  const row = ev.target.closest('.trow[data-act="row"]');
  if (!row || state.modal) return;
  const i = Number(row.dataset.i);
  if (isMulti() && state.multi.has(rows()[i])) {
    // the menu acts on the whole selection: Move Up/Down are offered for the block from its first to its last row
    // with gaps in the selection Move is off, as in the inspector
    const idx = selIndexes();
    const [index, count] = selIsBlock() ? [idx[0], rows().length - (idx[idx.length - 1] - idx[0])] : [0, 1];
    invoke('effect_menu', { index, count, multi: true }).catch((e) => toast(errText(e), true));
    return;
  }
  if (state.sel !== i || isMulti()) { clearMulti(); state.sel = i; renderMain(); renderInspector(); }
  invoke('effect_menu', { index: i, count: rows().length }).catch((e) => toast(errText(e), true));
});

listen('menu', (ev) => fromMenuOrKey(ev.payload, 'menu'));

listen('close-requested', async () => {
  if (await guardUnsaved()) invoke('close_window');
});

// Dropping a layout or .MLL_pgf file onto the window opens it
listen('tauri://drag-drop', (ev) => {
  const path = ev.payload?.paths?.find((p) => /\.(json|mll_pgf)$/i.test(p));
  if (path && !state.modal?.running) actOpenPath(path);
});

// The shared parts of the module drawings (data/modules/parts.svg, discussion #37), put into the
// page once so every drawing can use them with <use href="#mod_…">. Not display:none, which would
// break gradients inside the parts.
function addModuleParts() {
  const parts = MODULES?.parts;
  if (!parts) return;
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  box.innerHTML = parts;
  document.body.appendChild(box);
}

// ---------------------------------------------------------------- start

(async function start() {
  try {
    indexCatalog(await invoke('get_catalog'));
    await loadTexts();
    try { MODULES = await invoke('get_modules'); } catch { MODULES = null; }
    try { EXAMPLES = await invoke('list_examples'); } catch { EXAMPLES = []; }
    addModuleParts();
  } catch (e) {
    document.body.textContent = 'Could not load the macro catalog: ' + errText(e);
    return;
  }
  render();
  updateRecentMenu();
  // A file given at start ("Open with"), and a row and view for documentation screenshots
  const opt = await invoke('startup_options');
  if (opt.file) await actOpenPath(opt.file);
  if (state.layout && opt.row >= 1 && opt.row <= rows().length) {
    state.sel = opt.row - 1;
    render();
  }
  if (!state.layout) return;
  if (opt.view === 'gallery') openPicker(state.sel);
  else if (opt.view === 'header') openHeader();
  else if (opt.view === 'upload') openUpload();
  else if (opt.view === 'settings') { state.modal = { type: 'settings' }; renderModal(); }
  else if (opt.view === 'simulate') openSimulate();
  else if (opt.view === 'chain') {
    state.view = 'chain';
    renderMain();
    setTimeout(() => document.querySelector('.chain-row[aria-selected="true"]')?.scrollIntoView({ block: 'center' }), 200);
  }
})();
