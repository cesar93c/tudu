// Entry point: wires the store, the view state and the UI together.

import { syncConnector } from './connector.js';
import { todayISO } from './dates.js';
import { addView, defaultViewConfig, normalizeViewConfig, updateView } from './model.js';
import { viewsOf } from './query.js';
import { createStore } from './store.js';
import { fill } from './ui/dom.js';
import { setupDrag } from './ui/drag.js';
import { setupGroupDrag } from './ui/group-drag.js';
import { setupSwipe } from './ui/swipe.js';
import { folderSupported } from './storage.js';
import { setupQuickAdd } from './ui/quick-add.js';
import { renderAppbarActions, renderBanner, renderSideSwitch, renderViewTitle } from './ui/appbar.js';
import { isInstalled, openSettings, refreshSettings } from './ui/settings-dialog.js';
import { openTaskPanel, refreshTaskPanel } from './ui/task-panel.js';
import { renderTasks } from './ui/task-list.js';
import { createNote, renderNotes } from './ui/note-list.js';
import { closeNote, flushNotePanel, isNoteEditing, keepNoteFocus, openNote, openNoteId, refreshNote, windowNote } from './ui/note-panel.js';
import { renderWindowState, setupWindows } from './ui/note-window.js';
import { noteToOpen } from './ui/meeting.js';
import { setTheme } from './ui/theme.js';
import { getNote, removeNote } from './notes.js';
import { noteIdFromSearch } from './windows.js';
import { installTooltips, renderFilters, renderGroupControl, renderLayoutSwitch, renderSortControl, renderViewActions } from './ui/toolbar.js';

const UI_KEY = 'simple-todo:ui';
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

const store = createStore();

/**
 * Set when this page is a note's own window (?note=<id>): it shows only that note. Only where
 * notes can be saved to a folder; elsewhere the address opens the full app.
 */
const windowNoteId = folderSupported ? noteIdFromSearch(location.search) : null;
if (windowNoteId) {
  document.body.classList.add('note-window');
  store.limitNotesTo(windowNoteId);
}
/**
 * A note window's state, until (and after) it shows its note.
 * ('closing': deleting its note; nothing to show until that's done.)
 * @type {{ state: 'loading' | 'permission' | 'no-folder' | 'duplicate' | 'ready' | 'closing' | 'deleted', undo: any }}
 */
const noteWindow = { state: 'loading', undo: null };

/**
 * View state is a per-browser convenience, so it lives in localStorage, not in the data file.
 * `side` is Tasks or Notes; `viewId`/`config` are the current side's, and `sides` remembers both.
 * @typedef {import('./query.js').Side} Side
 * @typedef {{ viewId: string, config: import('./model.js').ViewConfig }} SideState
 * @type {{ side: Side, viewId: string, config: import('./model.js').ViewConfig, sides: Record<Side, SideState> }}
 */
const ui = loadUi();

function loadUi() {
  const fresh = (viewId) => ({ viewId, config: defaultViewConfig() });
  /** @param {any} s @param {string} fallback */
  const side = (s, fallback) => (s?.config ? { viewId: s.viewId ?? fallback, config: { ...normalizeViewConfig(s.config), search: '' } } : fresh(fallback));
  /** @type {Record<Side, SideState>} */
  let sides = { tasks: fresh('all'), notes: fresh('all-notes') };
  let current = /** @type {Side} */ ('tasks');
  try {
    const saved = JSON.parse(localStorage.getItem(UI_KEY) ?? 'null');
    // Before notes, the saved state was just the tasks side: { viewId, config }.
    if (saved?.sides) sides = { tasks: side(saved.sides.tasks, 'all'), notes: side(saved.sides.notes, 'all-notes') };
    else if (saved?.config) sides.tasks = side(saved, 'all');
    if (saved?.side === 'notes') current = 'notes';
  } catch {
    /* ignore */
  }
  return { side: current, ...sides[current], sides };
}

function saveUi() {
  ui.sides[ui.side] = { viewId: ui.viewId, config: ui.config };
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ side: ui.side, sides: ui.sides }));
  } catch {
    /* ignore */
  }
}

/** Everything the UI modules need, in one place. */
const ctx = {
  store,
  ui,
  today: () => todayISO(),

  /** @param {Partial<import('./model.js').ViewConfig>} patch */
  setConfig(patch) {
    // A note open in the list moves to the drawer (and back) with the layout: fold it instead.
    if (patch.layout && patch.layout !== ui.config.layout) closeNote(ctx, { restoreFocus: false });
    // An open note keeps the list's order frozen; a new sort should show at once, so fold it too.
    if (patch.sortBy && patch.sortBy !== (ui.config.sortBy ?? 'updated')) closeNote(ctx, { restoreFocus: false });
    Object.assign(ui.config, patch);
    saveUi();
    render();
  },

  /** Switches between Tasks and Notes, each keeping its own view, filters and layout. @param {Side} side */
  setSide(side) {
    if (side === ui.side) return;
    closeNote(ctx, { restoreFocus: false });
    saveUi();
    const next = ui.sides[side];
    Object.assign(ui, { side, viewId: next.viewId, config: { ...next.config, search: ui.config.search } });
    saveUi();
    render();
  },

  /** @param {string} viewId */
  selectView(viewId) {
    const views = viewsOf(store.data, ui.side);
    const view = views.find((v) => v.id === viewId) ?? views[0];
    ui.viewId = view.id;
    // Search and "Show completed tasks" carry over between views.
    ui.config = { ...normalizeViewConfig(structuredClone(view.config)), search: ui.config.search, showCompleted: ui.config.showCompleted };
    saveUi();
    render();
  },

  /** The selected view (built-in or saved) of the current side. */
  activeView() {
    const views = viewsOf(store.data, ui.side);
    return views.find((v) => v.id === ui.viewId) ?? views[0];
  },

  /** Saves the current filters/grouping/layout as a new view and switches to it. @param {string} name */
  saveAsView(name) {
    let id = '';
    store.update((data) => (id = addView(data, name, { ...ui.config, search: '', showCompleted: false }, ui.side).id));
    ctx.selectView(id);
    toast(`Saved view “${name.trim()}”`);
  },

  /** Overwrites the selected saved view with the current settings. */
  updateCurrentView() {
    const view = ctx.activeView();
    if (view.id === viewsOf(store.data, ui.side)[0].id) return;
    store.update((data) => updateView(data, view.id, ui.config));
    toast(`Updated “${view.name}”`);
  },

  /** @param {string} taskId */
  openTask(taskId) {
    openTaskPanel($('task-dialog'), ctx, taskId);
  },

  /**
   * Opens a note: expanded in the list, or in the drawer on the board. A note open in a window of
   * its own brings that window to the front instead.
   * @param {string} noteId @param {{ focusBody?: boolean }} [options]
   */
  openNote(noteId, options) {
    // A meeting recorded by Yogurt that isn't joined to a note opens the user's note for it.
    const id = noteToOpen(ctx, noteId);
    if (!windowNoteId && windows.has(id)) return void windows.open(id);
    openNote(ctx, id, options);
  },

  /** Opens the open note again, so its editor shows a new title or fields (after joining a meeting). @param {string} noteId */
  reopenNote(noteId) {
    closeNote(ctx, { restoreFocus: false });
    if (windowNoteId) render();
    else ctx.openNote(noteId);
  },

  /** Sends the open note's last keystrokes to the store. */
  flushNote: () => flushNotePanel(),

  /** The id of the note open in this window (or null). */
  openNoteId: () => openNoteId(),

  /** Set in a note's own window: the note it shows. */
  windowNoteId,

  /** Notes in windows of their own (see ui/note-window.js); set below. */
  windows: /** @type {ReturnType<typeof setupWindows>} */ (/** @type {any} */ (null)),

  /**
   * Opens a note in a window of its own (from a click). The note folds here first, so its last
   * keystrokes are saved before the window reads the file. @param {string} noteId
   */
  openNoteWindow(noteId) {
    if (!windows.supported()) return ctx.openNote(noteId);
    // A meeting on its own: its window shows the user's note for it (saved now, the window reads files).
    noteId = noteToOpen(ctx, noteId, { keep: true });
    // A new note nothing was written in yet becomes a real note: the window reads it from its file.
    if (getNote(store.data, noteId)?.draft) {
      store.update((data) => {
        const live = getNote(data, noteId);
        if (live) delete live.draft;
      });
    }
    if (openNoteId() === noteId) closeNote(ctx, { restoreFocus: false });
    store.flush();
    windows.open(noteId);
    render();
  },

  /** Note window: deletes its note, then closes if the main window offers Undo. @param {import('./notes.js').Note} note */
  async deleteWindowNote(note) {
    const copy = structuredClone(note);
    noteWindow.state = 'closing';
    render(); // closes the editor, which sends its last keystrokes
    store.update((data) => removeNote(data, note.id));
    await store.settled();
    if (await windows.announceDelete(copy)) return window.close();
    // No main window open: Undo is offered here.
    Object.assign(noteWindow, { state: 'deleted', undo: copy });
    render();
  },

  /** Note window: saves, then closes the window. */
  async closeWindow() {
    flushNotePanel();
    await store.settled();
    window.close();
  },

  /** Note window: the window's title follows the note's. @param {string} title */
  setWindowTitle(title) {
    document.title = `${title || 'Untitled'} · TuDú`;
  },

  /**
   * Creates a note and opens it with the cursor in the text. With text, shortcuts in it set the
   * title and fields ("Kickoff #ClientX"); without, it's titled with the date and time.
   */
  createNote(text = '', preset = {}) {
    const id = createNote(text, ctx, preset);
    if (id) ctx.openNote(id, { focusBody: true });
    return id;
  },

  /** Settings, on Fields & tags unless another section is asked for. @param {import('./ui/settings-dialog.js').Section} [section] */
  openSettings(section) {
    openSettings(/** @type {HTMLDialogElement} */ ($('settings-dialog')), ctx, section);
  },

  /** "Show completed tasks" belongs to the Tasks side, and can be changed from either side. */
  showCompleted() {
    return (ui.side === 'tasks' ? ui.config : ui.sides.tasks.config).showCompleted;
  },

  /** @param {boolean} on */
  setShowCompleted(on) {
    if (ui.side === 'tasks') return ctx.setConfig({ showCompleted: on });
    ui.sides.tasks.config.showCompleted = on;
    saveUi();
  },

  toast,
  render,
};


/**
 * Which control has focus, in terms that survive a re-render: rows and the side switch are rebuilt
 * on every change, and without this keyboard focus would fall back to the top of the page.
 */
function focusMark() {
  const el = /** @type {HTMLElement | null} */ (document.activeElement);
  if (!el || el === document.body) return null;
  const row = /** @type {HTMLElement | null} */ (el.closest('[data-id]'));
  if (el.closest('#view-title')) return '#view-title .view-picker';
  if (el.closest('#side-switch')) return '#side-switch [aria-selected="true"]';
  // A menu button (Sort, Group…) is drawn anew after you pick from its menu: focus the new one.
  const menuButton = /** @type {HTMLElement | null} */ (el.closest('[data-popover]'));
  if (menuButton) return `[data-popover="${CSS.escape(menuButton.dataset.popover ?? '')}"]`;
  for (const cls of ['note-pin', 'note-title', 'task-title']) {
    if (!el.classList.contains(cls)) continue;
    if (row && el.closest('#tasks')) return `#tasks [data-id="${CSS.escape(row.dataset.id ?? '')}"] .${cls}`;
  }
  return null;
}

let closingEditor = false;
/** A note's own window: the note, or why it can't be shown. */
function renderNoteWindow() {
  const el = $('tasks');
  const id = /** @type {string} */ (windowNoteId);
  const note = getNote(store.data, id);
  // Not showing the note any more (deleted, closing): close its editor (which saves its last
  // keystrokes and renders again); renders during that wait for it.
  if (noteWindow.state !== 'ready' && windowNote()) {
    if (closingEditor) return;
    closingEditor = true;
    try {
      closeNote(ctx, { restoreFocus: false });
    } finally {
      closingEditor = false;
    }
    return;
  }
  if (noteWindow.state === 'closing') return;
  if (noteWindow.state === 'ready' && !note && !windowNote()) noteWindow.state = 'deleted';
  // Back after Undo (in this window or another): show it again.
  if (noteWindow.state === 'deleted' && note) Object.assign(noteWindow, { state: 'ready', undo: null });
  if (noteWindow.state === 'ready' && note) {
    const open = windowNote();
    if (!open) return openNote(ctx, id, { focusBody: true }); // renders again once open
    if (open.root.parentElement !== el) fill(el, open.root);
    ctx.setWindowTitle(note.title);
    const restore = keepNoteFocus();
    refreshNote(ctx);
    restore?.();
    return;
  }
  document.title = noteWindow.state === 'deleted' ? 'Note deleted · TuDú' : 'TuDú';
  if (noteWindow.state === 'ready') return; // the note is on its way (its file is being written)
  const undo = noteWindow.undo;
  renderWindowState(el, noteWindow.state, {
    onAllow: () => void store.reconnect().then(startNoteWindow),
    onClose: () => window.close(),
    onUndo: undo ? () => store.update((data) => !getNote(data, undo.id) && data.notes.push(undo)) : null,
  });
}

function render() {
  if (windowNoteId) return renderNoteWindow();
  const mark = focusMark();
  const name = ctx.activeView().name;
  const notes = ui.side === 'notes';
  // An installed app's window already shows "TuDú - " before the title.
  document.title = isInstalled() ? name : `${name} · TuDú`;
  document.body.dataset.side = ui.side;
  renderViewTitle($('view-title'), ctx);
  const input = /** @type {HTMLInputElement} */ ($('quick-add-input'));
  input.placeholder = notes ? 'New note' : 'Add a task';
  input.setAttribute('aria-describedby', notes ? 'quick-add-hint-notes' : 'quick-add-hint');
  $('quick-add-key').textContent = notes ? 'n' : 't';
  $('quick-add-label').textContent = notes ? 'Add a note' : 'Add a task';
  $('fab').setAttribute('aria-label', notes ? 'New note' : 'Add a task');
  $('quick-add-hint').hidden = notes;
  $('quick-add-hint-notes').hidden = !notes;
  $('search-label').textContent = notes ? 'Search notes' : 'Search tasks';
  renderSideSwitch($('side-switch'), ctx);
  renderAppbarActions($('appbar-actions'), ctx);
  renderViewActions($('view-actions'), ctx);
  renderLayoutSwitch($('layout-switch'), ctx);
  renderFilters($('filters'), ctx);
  renderSortControl($('sort-control'), ctx);
  renderGroupControl($('group-control'), ctx);
  renderBanner($('banner'), ctx);
  if (notes) {
    // Changes made in the open note don't touch the other rows: the list isn't redrawn for them
    // (redrawing would move the open note in the page and take its focus away).
    const restore = keepNoteFocus();
    if (!isNoteEditing()) renderNotes($('tasks'), ctx);
    refreshNote(ctx); // its header and fields (skipped while typing)
    restore?.();
  } else renderTasks($('tasks'), ctx);
  if (mark && document.activeElement === document.body) {
    // The first match that's on screen (a control can exist twice, e.g. for phone and desktop).
    /** @type {HTMLElement[]} */ ([...document.querySelectorAll(mark)]).find((m) => m.getClientRects().length)?.focus();
  }
}

let toastTimer = 0;
/** The latest Undo, also reachable with ⌘Z / Ctrl+Z until another change replaces it. */
let lastUndo = /** @type {(() => void) | null} */ (null);
/**
 * Shows a short message, optionally with one action such as Undo. A message with an action stays
 * while the pointer or focus is on it, and its action also runs with ⌘Z.
 * @param {string} message @param {{ label: string, onClick: () => void }} [action]
 */
function toast(message, action) {
  const el = $('toast');
  const hide = () => el.classList.remove('show');
  const start = () => {
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hide, action ? 8000 : 2500);
  };
  fill(el, message);
  lastUndo = null;
  if (action) {
    const run = () => {
      lastUndo = null;
      action.onClick();
      hide();
    };
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = action.label;
    button.setAttribute('aria-keyshortcuts', 'Meta+Z Control+Z');
    button.addEventListener('click', run);
    el.append(button);
    if (action.label === 'Undo') lastUndo = run;
  }
  el.onmouseenter = el.onfocusin = () => clearTimeout(toastTimer);
  el.onmouseleave = el.onfocusout = start;
  el.classList.add('show');
  start();
}

// ---- Quick add -------------------------------------------------------------

setupQuickAdd(/** @type {HTMLFormElement} */ ($('quick-add')), /** @type {HTMLInputElement} */ ($('quick-add-input')), ctx);

setupDrag($('tasks'), ctx);
setupGroupDrag($('tasks'), ctx);
setupSwipe($('tasks'));

// ---- "+" button (phone) --------------------------------------------------
// Once the quick-add box has scrolled away, a round + at the bottom right brings it back.
// It only shows on a phone (styles: .fab.show).

const fab = $('fab');
const quickAddForm = $('quick-add');
new IntersectionObserver(([entry]) => fab.classList.toggle('show', !entry.isIntersecting)).observe(quickAddForm);
fab.addEventListener('click', () => {
  // Focus inside the tap itself: iOS only opens the keyboard for a focus a tap caused.
  $('quick-add-input').focus({ preventScroll: true });
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  quickAddForm.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
});

// Without a folder (iPhone, iPad, Firefox…) the browser is the only copy: ask it not to clear
// it when space runs low. Safari still may for a site that isn't on the Home Screen
// (Settings › Storage says so).
if (!folderSupported) navigator.storage?.persist?.().catch(() => {});

// ---- Search ----------------------------------------------------------------

const search = /** @type {HTMLInputElement} */ ($('search'));
search.value = ui.config.search;
search.addEventListener('input', () => {
  ui.config.search = search.value;
  if (ui.side === 'notes') renderNotes($('tasks'), ctx);
  else renderTasks($('tasks'), ctx);
});

// ---- Keyboard shortcuts ---------------------------------------------------

installTooltips();

document.addEventListener('keydown', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  const typing = target.closest('input, textarea, select, [contenteditable="true"]');
  if (event.key === 'Escape' && typing === search && search.value) {
    search.value = '';
    search.dispatchEvent(new Event('input'));
    return;
  }
  // Nothing below acts behind an open dialog (Settings…), where its effect couldn't be seen.
  if (typing || document.querySelector('dialog[open]')) return;
  const key = event.key.toLowerCase(); // Caps Lock and Shift still count.
  // ⌘Z / Ctrl+Z outside a text field: the latest Undo (delete, complete, created tasks).
  if (lastUndo && (event.metaKey || event.ctrlKey) && !event.shiftKey && key === 'z') {
    event.preventDefault();
    lastUndo();
    return;
  }
  // A note's window has no list, search or quick add to send keys to.
  if (event.metaKey || event.ctrlKey || event.altKey || windowNoteId) return;
  // t is always a task and n always a note, switching sides when needed.
  if (key === 't') {
    event.preventDefault();
    ctx.setSide('tasks');
    $('quick-add-input').focus();
  } else if (key === 'n') {
    event.preventDefault();
    ctx.setSide('notes');
    ctx.createNote();
  } else if (event.key === '/') {
    event.preventDefault();
    // In focus mode search is hidden with the rest of the page: leave the note first.
    if (document.body.classList.contains('note-focus')) closeNote(ctx, { restoreFocus: false });
    search.focus();
  }
});

// ---- Store events ---------------------------------------------------------

store.subscribe((reason, detail) => {
  if (reason === 'status') {
    renderAppbarActions($('appbar-actions'), ctx);
    renderBanner($('banner'), ctx);
    refreshSettings($('settings-dialog'), ctx);
    return;
  }
  if (reason === 'conflict') {
    toast(detail ?? '', { label: 'OK', onClick: () => {} });
    return;
  }
  if (reason === 'reloaded') {
    // The open note was changed by another app (and had no unsaved edits here): show the new text.
    if (detail && openNoteId() === detail) {
      closeNote(ctx, { restoreFocus: false });
      ctx.openNote(detail);
    }
    return;
  }
  if (reason === 'written') return; // ui/note-window.js tells the other windows
  if (reason === 'deleted') {
    // A note's window whose note was deleted elsewhere: drop it here too, without writing it back.
    if (detail && detail === windowNoteId) {
      noteWindow.state = 'deleted';
      store.forgetNote(detail);
    }
    return; // the main window keeps its open note, as before
  }
  render();
  refreshTaskPanel($('task-dialog'), ctx);
});

// Tasks and notes changed by other apps (the MCP server, Obsidian, a transcription tool…) show up on return.
window.addEventListener('focus', () => void store.refreshFromFolder(openNoteId()));

// Light/Dark chosen in another TuDú window (Settings) applies here too.
window.addEventListener('storage', (event) => {
  if (event.key === 'simple-todo:theme') setTheme(event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'system');
});

// ---- Notes in windows of their own ---------------------------------------

const windows = setupWindows(ctx, {
  noteId: windowNoteId,
  onChange() {
    // A note that now has a window of its own folds here (its last keystrokes are saved).
    const id = openNoteId();
    if (id && windows.has(id)) closeNote(ctx, { restoreFocus: false });
    render();
  },
  onDeleted(note) {
    toast(`Deleted “${note.title || 'Untitled'}”`, {
      label: 'Undo',
      onClick: () => store.update((data) => !getNote(data, note.id) && data.notes.push(note)),
    });
  },
});
ctx.windows = windows;

/** A note's window, once the folder is loaded: show the note (or why not). */
async function startNoteWindow() {
  // Still no access (or the browser said no): ask again rather than say there's no folder.
  if (store.status === 'needs-permission' || (store.status === 'error' && !store.notesInFolder)) noteWindow.state = 'permission';
  else if (!store.notesInFolder) noteWindow.state = 'no-folder';
  else noteWindow.state = (await windows.claim()) ? 'ready' : 'duplicate';
  render();
  // The note already has a window (asked to come to the front): this one isn't needed. The message
  // stays if the browser doesn't let it close.
  if (noteWindow.state === 'duplicate') window.close();
}

// Shadow under the fixed top area once the tasks start scrolling beneath it.
const main = /** @type {HTMLElement} */ (document.querySelector('.main'));
// Its height, so an open note's toolbar can stick right below it.
new ResizeObserver(([entry]) => main.style.setProperty('--top-h', `${Math.round(entry.target.getBoundingClientRect().height)}px`)).observe($('main-top'));
main.addEventListener('scroll', () => main.classList.toggle('scrolled', main.scrollTop > 0), { passive: true });

// Write immediately when the tab is hidden or closed (an open note sends its last keystrokes first).
const flushAll = () => {
  flushNotePanel();
  store.flush();
};
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAll());
// Also when the window loses focus: another app (e.g. the MCP server) may change the files next.
window.addEventListener('blur', flushAll);
window.addEventListener('pagehide', flushAll);

// Re-render at midnight-ish so "Today" stays correct when the app stays open.
let lastDay = ctx.today();
setInterval(() => {
  if (ctx.today() !== lastDay) {
    lastDay = ctx.today();
    render();
  }
}, 60_000);

// ---- Start ------------------------------------------------------------------

render();
if (windowNoteId) store.init().then(startNoteWindow, startNoteWindow);
// Then bring the MCP connector in the folder (if it's been added) up to date with this version.
else store.init().then(() => syncConnector(store, false)).catch((error) => console.warn('MCP connector not updated:', error));

if ('serviceWorker' in navigator && location.protocol.startsWith('http') && location.hostname !== 'localhost') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
