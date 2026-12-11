// The open note: title, fields, formatting toolbar and the rich-text body.
//
// In the List layout a note opens in place: its row expands into the full editor, right in the
// list. In the Board layout (columns are too narrow to write in) it opens in the drawer on the right.
// In a note's own window (?note=, see ui/note-window.js) it fills the window. One note is open
// per window; "Open in new window" moves a note to a window of its own.
//
// The editor (vendor/editor.js, ~540 KB) is loaded the first time a note opens. If it can't load,
// the body is shown as Markdown in a plain text box that still saves.

import { suggestionsFor } from '../autocomplete.js';
import { ensureOption, getField, toggleValue, valuesOf } from '../model.js';
import { fieldTag } from './task-list.js';
import { getNote, noteFields, removeNote, sortNotes } from '../notes.js';
import { fill, h, icon } from './dom.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';
import { deleteNote, formatEdited } from './note-list.js';
import { createTasks } from './quick-add.js';
import { autoGrow, fieldRow } from './task-panel.js';

/**
 * @typedef {{ noteId: string, mode: 'inline' | 'drawer' | 'window', root: HTMLElement,
 *   parts: { title: HTMLElement, head: HTMLElement, fields: HTMLElement, body: HTMLElement, foot: HTMLElement },
 *   api: any, order: string[], unlisten?: () => void }} OpenNote
 *   (`order`: the list order when the note opened, kept while it's open so rows don't jump as it's edited.)
 */

/** @type {OpenNote | null} */
let open = null;
/** True while the open note itself is saving: the list and the note don't rebuild under the cursor. */
let selfEdit = false;
/**
 * True during any change made from the open note (typing, tags, fields, pin, Make task). The
 * other rows don't change then, so the list isn't redrawn: redrawing moves the open note in the
 * page, which takes the focus (and the next keystrokes) away from it.
 */
let noteEditing = false;
/** @type {Promise<any> | null} */
let editorModule = null;

const loadEditor = () => (editorModule ??= import('../../vendor/editor.js').catch((error) => ((editorModule = null), Promise.reject(error))));
const dialog = () => /** @type {HTMLDialogElement} */ (document.getElementById('note-dialog'));

/** The id of the open note, or null. */
export function openNoteId() {
  return open?.noteId ?? null;
}

/** The note open in the list (not the drawer), for the list to show it expanded. */
export function inlineNote() {
  return open?.mode === 'inline' ? open : null;
}

/** The note filling its own window, or null. */
export function windowNote() {
  return open?.mode === 'window' ? open : null;
}

/** True while a change comes from the open note: the list doesn't need to (and mustn't) redraw. */
export function isNoteEditing() {
  return noteEditing;
}

/** Runs a change made from the open note (see noteEditing). @param {() => void} fn */
function fromOpenNote(fn) {
  const was = noteEditing;
  noteEditing = Boolean(open && open.mode === 'inline');
  try {
    fn();
  } finally {
    noteEditing = was;
  }
}

/** Sends the open editor's last keystrokes to the store (before the tab hides or closes). */
export function flushNotePanel() {
  open?.api?.flush();
}

/**
 * Opens a note: expanded in the list, or in the drawer for the Board layout.
 * @param {string} noteId @param {{ focusBody?: boolean }} [options] focusBody: cursor in the text (new notes)
 */
export function openNote(ctx, noteId, { focusBody = false } = {}) {
  const mode = ctx.windowNoteId ? 'window' : ctx.ui.config.layout === 'board' ? 'drawer' : 'inline';
  if (open?.noteId === noteId && open.mode === mode) return focusOpenNote(focusBody);
  if (open) closeNote(ctx, { restoreFocus: false });
  const note = getNote(ctx.store.data, noteId);
  if (!note) return;

  const root = mode === 'drawer' ? dialog() : h('div', { class: mode === 'window' ? 'note-open note-window-root' : 'note-open', role: 'region' });
  open = { noteId, mode, root, parts: buildParts(root, noteId, mode), api: null, order: sortNotes(ctx.store.data.notes, ctx.ui.config.sortBy).map((n) => n.id) };
  mountEditor(open, note, ctx, focusBody);

  if (mode === 'window') {
    // The window is the note: no folding, no click-outside; it closes with its ✕ or ⌘W.
    ctx.render();
  } else if (mode === 'drawer') {
    const d = dialog();
    d.onclick = (event) => {
      if (event.target === d) d.close();
    };
    d.onclose = () => open?.mode === 'drawer' && closeNote(ctx);
    refreshNote(ctx);
    if (!d.open) d.showModal();
  } else {
    root.addEventListener('keydown', (event) => {
      // Escape anywhere in the open note folds it (the editor handles its own Escape).
      if (event.key === 'Escape' && !event.defaultPrevented && !(/** @type {HTMLElement} */ (event.target).closest('.note-body'))) {
        event.preventDefault();
        closeNote(ctx);
      }
    });
    open.unlisten = foldOnClickOutside(ctx, root);
    ctx.render(); // the list shows the row expanded, and refreshes the note's header and fields
    root.scrollIntoView({ block: 'nearest' });
  }
}

/**
 * A click anywhere outside the open note folds it. Both the press and the release must be outside
 * (selecting text from inside the note and letting go outside doesn't fold it), and clicks in menus,
 * suggestions and dialogs that belong to the note (they live outside it in the page) don't count.
 * Runs in the capture phase, before the clicked control: clicking another note's title folds this
 * one, then opens that one.
 * @param {HTMLElement} root @returns {() => void} removes the listeners
 */
function foldOnClickOutside(ctx, root) {
  let downOutside = false;
  const outside = (/** @type {EventTarget | null} */ target) =>
    target instanceof Element && target.isConnected && !root.contains(target) && !target.closest('#popover, .editor-suggest, dialog');
  const onDown = (/** @type {PointerEvent} */ event) => {
    // A press that closes an open menu only closes the menu.
    const menuOpen = document.getElementById('popover')?.matches(':popover-open');
    downOutside = event.button === 0 && !menuOpen && outside(event.target);
  };
  const onClick = (/** @type {MouseEvent} */ event) => {
    const fold = downOutside && outside(event.target) && open?.root === root;
    downOutside = false;
    if (fold) closeNote(ctx, { restoreFocus: false });
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('click', onClick, true);
  };
}

/** Fields are folded away by default (they take room); this browser remembers if they're shown. */
const FIELDS_KEY = 'simple-todo:note-fields-shown';
const fieldsShown = () => {
  try {
    return localStorage.getItem(FIELDS_KEY) === '1';
  } catch {
    return false;
  }
};
const setFieldsShown = (shown) => {
  try {
    localStorage.setItem(FIELDS_KEY, shown ? '1' : '0');
  } catch {
    // storage blocked: the choice lasts until reload
  }
};

/**
 * Closes (folds) the open note. A new note left empty is discarded.
 * @param {{ restoreFocus?: boolean }} [options]
 */
export function closeNote(ctx, { restoreFocus = true } = {}) {
  if (!open) return;
  const { noteId, mode } = open;
  open.api?.destroy(); // sends the last keystrokes
  open.unlisten?.();
  open = null;
  if (mode === 'drawer' && dialog().open) dialog().close();
  const note = getNote(ctx.store.data, noteId);
  if (note?.draft) ctx.store.update((data) => removeNote(data, noteId));
  else ctx.render();
  if (!restoreFocus) return;
  const row = document.querySelector(`#tasks li[data-id="${CSS.escape(noteId)}"] .note-title`);
  /** @type {HTMLElement | null} */ (row ?? document.getElementById('quick-add-input'))?.focus();
}

/** List order to use while a note is open (so rows don't jump as it's edited), or null. */
export function frozenOrder() {
  return open?.order ?? null;
}

function focusOpenNote(focusBody) {
  if (!open) return;
  if (focusBody) open.api?.focus('end');
  else open.api?.focusBody();
}

/**
 * The fixed sections of an open note. Refreshes rebuild head, fields and foot, never the editor.
 * In its own window the text fills the window, so there's no height bar (the window's size is it).
 * @param {HTMLElement} root @param {string} noteId @param {OpenNote['mode']} mode
 */
function buildParts(root, noteId, mode) {
  const parts = {
    title: h('h2', { class: 'visually-hidden', id: root.id === 'note-dialog' ? 'note-dialog-title' : null }),
    head: h('div', { class: 'note-head' }),
    fields: h('section', { class: 'panel-fields', id: `note-fields-${root.id || 'inline'}`, 'aria-label': 'Fields', hidden: !fieldsShown() }),
    body: h('section', { class: 'note-editor', 'aria-label': 'Note text' }),
    foot: h('p', { class: 'muted small panel-foot' }),
  };
  if (mode === 'window') {
    fill(root, parts.title, parts.head, parts.fields, parts.body, parts.foot);
    return parts;
  }
  applyTextHeight(root, textHeight(noteId));
  fill(root, parts.title, parts.head, parts.fields, parts.body, resizeHandle(root, noteId), parts.foot);
  return parts;
}

/*
 * The writing area's height. The text grows by itself as it gets longer; the handle under it
 * makes the empty room taller (or shorter) without pressing Enter many times. This browser
 * remembers each note's height (not the note file: it's a view setting, and other apps share
 * the file). Double-click the handle (or press Home) to go back to the default.
 */
const HEIGHTS_KEY = 'simple-todo:note-text-heights';
const MAX_REMEMBERED = 300;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 6000;
const clampHeight = (px) => Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, px)));
/** @returns {Record<string, number>} */
const readHeights = () => {
  try {
    const all = JSON.parse(localStorage.getItem(HEIGHTS_KEY) ?? '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
};
/** @param {string} noteId @returns {number | null} null: the default height */
const textHeight = (noteId) => {
  const px = Number(readHeights()[noteId]);
  return Number.isFinite(px) && px > 0 ? clampHeight(px) : null;
};
/** @param {string} noteId @param {number | null} px */
const saveTextHeight = (noteId, px) => {
  const all = readHeights();
  delete all[noteId]; // re-added last: the oldest are dropped first when there are too many
  if (px != null) all[noteId] = px;
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - MAX_REMEMBERED))) delete all[id];
  try {
    localStorage.setItem(HEIGHTS_KEY, JSON.stringify(all));
  } catch {
    // storage blocked: the height lasts while the note is open
  }
};
/** @param {HTMLElement} root @param {number | null} px */
function applyTextHeight(root, px) {
  if (px == null) root.style.removeProperty('--note-text-h');
  else root.style.setProperty('--note-text-h', `${px}px`);
}

/**
 * The bar under the text: drag it down to make the note taller. While dragging near the bottom
 * of the window the page scrolls along, so the note can grow past the screen in one drag.
 * Keyboard: ↑/↓ (Page Up/Down for bigger steps), Home goes back to the default height.
 * @param {HTMLElement} root @param {string} noteId
 */
function resizeHandle(root, noteId) {
  const text = () => /** @type {HTMLElement | null} */ (root.querySelector('.note-body, .note-markdown'));
  const current = () => text()?.offsetHeight ?? textHeight(noteId) ?? MIN_HEIGHT;
  const label = () => handle.setAttribute('aria-valuenow', String(current()));
  const set = (/** @type {number | null} */ px, save = true) => {
    applyTextHeight(root, px);
    if (save) saveTextHeight(noteId, px);
    label();
  };

  /** @type {{ id: number, offset: number, start: number, y: number, moved: boolean, frame: number } | null} */
  let drag = null;
  const follow = () => {
    if (!drag) return;
    drag.moved ||= Math.abs(drag.y - drag.start) > 3; // a click (or double-click) isn't a drag
    const el = text();
    if (el && drag.moved) set(clampHeight(drag.y - el.getBoundingClientRect().top - drag.offset), false);
    // Near the bottom edge of the window (or the drawer), scroll so the note keeps growing.
    const scroller = scrollParent(handle);
    const bottom = scroller === document.scrollingElement ? window.innerHeight : scroller.getBoundingClientRect().bottom;
    const near = drag.y - (bottom - 48);
    if (near > 0 && drag.moved) scroller.scrollTop += Math.min(24, Math.ceil(near / 2));
    drag.frame = requestAnimationFrame(follow);
  };
  const stop = () => {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    if (drag.moved) saveTextHeight(noteId, clampHeight(current()));
    drag = null;
    handle.classList.remove('dragging');
  };

  const handle = h('div', {
    class: 'note-resize',
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'horizontal',
    'aria-label': 'Note height',
    'aria-valuemin': String(MIN_HEIGHT),
    'aria-valuemax': String(MAX_HEIGHT),
    'data-tip': 'Drag to resize · double-click to reset',
    onpointerdown: (/** @type {PointerEvent} */ event) => {
      const el = text();
      if (event.button !== 0 || !el) return;
      event.preventDefault(); // no text selection, and the editor keeps its cursor
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('dragging');
      drag = { id: event.pointerId, offset: event.clientY - el.getBoundingClientRect().bottom, start: event.clientY, y: event.clientY, moved: false, frame: 0 };
      drag.frame = requestAnimationFrame(follow);
    },
    onpointermove: (/** @type {PointerEvent} */ event) => {
      if (drag?.id === event.pointerId) drag.y = event.clientY;
    },
    onpointerup: stop,
    onpointercancel: stop,
    onlostpointercapture: stop,
    ondblclick: () => set(null),
    onfocus: label,
    onkeydown: (/** @type {KeyboardEvent} */ event) => {
      const steps = { ArrowDown: 40, ArrowUp: -40, PageDown: 240, PageUp: -240 };
      if (event.key === 'Home') set(null);
      else if (event.key in steps) set(clampHeight(current() + steps[event.key]));
      else return;
      event.preventDefault();
    },
  }, h('span', { class: 'note-resize-grip', 'aria-hidden': 'true' }));
  return handle;
}

/** The element that scrolls the open note: the drawer, the list, or the page. @param {HTMLElement} el */
function scrollParent(el) {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return /** @type {HTMLElement} */ (document.scrollingElement ?? document.documentElement);
}

/**
 * Saves a change to the open note and marks it edited (and no longer a draft). The note is looked
 * up by id each time: loading the folder or an import can replace the note object while it's open.
 * Pass rebuild=true when the header or fields must change.
 * @param {(data: import('../model.js').Data, note: import('../notes.js').Note) => void} mutate
 */
function editNote(ctx, noteId, mutate, rebuild = false, { touch = true } = {}) {
  selfEdit = !rebuild;
  try {
    fromOpenNote(() =>
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (!live) return;
        mutate(data, live);
        if (!touch) return;
        live.updated = new Date().toISOString();
        delete live.draft;
      }),
    );
  } finally {
    selfEdit = false;
  }
}

/**
 * Remembers where focus is inside the open note, so it can come back after the list re-renders
 * (re-inserting the expanded row moves it in the page, which drops focus).
 * @returns {(() => void) | null}
 */
export function keepNoteFocus() {
  const root = open?.root;
  const el = /** @type {HTMLElement | null} */ (document.activeElement);
  if (!open || !root || !el || !root.contains(el)) return null;
  const api = open.api;
  if (el.closest('.note-body')) return () => api?.focus();
  if (el.id) {
    const start = /** @type {any} */ (el).selectionStart;
    const end = /** @type {any} */ (el).selectionEnd;
    const id = el.id;
    return () => {
      const next = /** @type {any} */ (document.getElementById(id));
      next?.focus();
      if (typeof start === 'number') next?.setSelectionRange?.(start, end);
    };
  }
  return null;
}

/** After any data change: refresh the open note's header and fields (not while it's typing). */
export function refreshNote(ctx) {
  if (!open || selfEdit) return;
  const note = getNote(ctx.store.data, open.noteId);
  if (!note) {
    const was = open;
    open = null;
    was.api?.destroy();
    was.unlisten?.();
    if (was.mode === 'drawer' && dialog().open) dialog().close();
    return;
  }
  const { parts, root, mode } = open;
  const noteId = note.id;
  const title = note.title || 'Untitled';
  parts.title.textContent = `Note: ${title}`;
  if (mode === 'inline') root.setAttribute('aria-label', `Note: ${title}`);

  // One line with the note's values; the full field editors are behind "Fields".
  const chips = noteFields(ctx.store.data)
    .filter((field) => note.values[field.id])
    .flatMap((field) => (field.type === 'select' ? valuesOf(note, field.id) : [/** @type {string} */ (note.values[field.id])]).map((v) => fieldTag(field, v, ctx.today())))
    .filter(Boolean);
  const shown = !parts.fields.hidden;
  const toggle = h(
    'button',
    {
      type: 'button',
      id: `note-fields-toggle-${mode}`,
      class: 'icon-btn note-fields-toggle',
      'aria-label': 'Fields',
      'data-tip': shown ? 'Hide fields' : chips.length ? 'Edit fields' : 'Add fields',
      'aria-expanded': String(shown),
      'aria-controls': parts.fields.id,
      onclick: () => {
        parts.fields.hidden = !parts.fields.hidden;
        setFieldsShown(!parts.fields.hidden);
        toggle.setAttribute('aria-expanded', String(!parts.fields.hidden));
        toggle.dataset.tip = parts.fields.hidden ? (chips.length ? 'Edit fields' : 'Add fields') : 'Hide fields';
      },
    },
    icon('sliders'),
  );

  const actions = h(
    'div',
    { class: 'panel-header-actions' },
    h(
      'button',
      {
        type: 'button',
        id: `note-pin-${mode}`,
        class: 'btn btn-sm pin-btn',
        'aria-pressed': String(note.pinned), // the state; the name stays "Pin"
        'data-tip': note.pinned ? 'Unpin' : 'Pin to the top',
        // Pinning isn't an edit: it doesn't change "Edited" or the order.
        onclick: () => editNote(ctx, noteId, (_data, live) => (live.pinned = !live.pinned), true, { touch: false }),
      },
      icon('pin', 14),
      'Pin',
    ),
    copyButton(ctx, noteId, mode),
    toggle,
    // Only where a note can have a window of its own (Chrome on a computer, saving to a folder).
    mode !== 'window' && ctx.windows?.supported()
      ? h(
          'button',
          {
            type: 'button',
            class: 'icon-btn',
            'aria-label': 'Open in new window',
            'data-tip': 'Open in new window (or ⌘-click a note)',
            onclick: () => ctx.openNoteWindow(noteId),
          },
          icon('popout'),
        )
      : null,
    h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        'aria-label': 'Delete note',
        'data-tip': 'Delete note',
        onclick: () => {
          const current = getNote(ctx.store.data, noteId);
          if (mode === 'window') return current && ctx.deleteWindowNote(current);
          closeNote(ctx, { restoreFocus: false });
          if (current && !current.draft) deleteNote(current, ctx);
        },
      },
      icon('trash'),
    ),
    mode === 'window'
      ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close window', 'data-tip': 'Close window (⌘W)', onclick: () => ctx.closeWindow() }, icon('x'))
      : h(
          'button',
          { type: 'button', class: 'icon-btn', 'aria-label': mode === 'inline' ? 'Fold note' : 'Close', 'data-tip': mode === 'inline' ? 'Fold (Esc)' : 'Close (Esc)', onclick: () => closeNote(ctx) },
          icon(mode === 'inline' ? 'chevronUp' : 'x'),
        ),
  );

  // The top shows the title (edited as the text's first line) and folds the note when clicked.
  // In its own window it's just the title: the window doesn't fold.
  const fold =
    mode === 'window'
      ? h('h1', { class: 'note-open-title note-window-title' }, h('span', { class: 'note-open-title-text' }, title))
      : h(
          'button',
          {
            type: 'button',
            class: 'note-open-title',
            'aria-expanded': 'true',
            title: mode === 'inline' ? 'Fold' : 'Close',
            onclick: () => closeNote(ctx),
          },
          h('span', { class: 'note-open-title-text' }, title),
          h('span', { class: 'visually-hidden' }, mode === 'inline' ? ' (fold)' : ' (close)'),
        );
  fill(parts.head,
    h('div', { class: 'note-head-row' }, fold, actions),
    chips.length ? h('div', { class: 'note-meta-row' }, h('div', { class: 'task-meta' }, chips)) : null,
  );
  fill(parts.fields, noteFields(ctx.store.data).map((field) => fieldRow(field, note, (mutate, rebuild) => editNote(ctx, noteId, mutate, rebuild), ctx)));
  const { store } = ctx;
  fill(parts.foot,
    `Edited ${formatEdited(note.updated, ctx.today())}`,
    note.draft ? ' · not saved until you write something' : note.file && store.notesInFolder ? ` · ${store.folderName}/notes/${note.file}` : store.notesInFolder ? '' : ' · saved in this browser',
  );
}

/**
 * "Copy", with a choice: as it looks (formatted, for email, Docs or Slack) or as Markdown (for
 * Obsidian, GitHub or another note). Copies the selected text, or the whole note when none is.
 */
function copyButton(ctx, noteId, mode) {
  const key = `note-copy-${mode}`;
  const button = h(
    'button',
    {
      type: 'button',
      class: 'icon-btn',
      'aria-label': 'Copy',
      'data-tip': 'Copy',
      ...menuButtonAttrs(key),
      // Keeps the editor's selection, so "Copy selection" copies what's selected.
      onmousedown: (e) => e.preventDefault(),
      onclick: () => {
        // An editor from before Copy existed (a stale cached file) offers Markdown of the saved note.
        const api = typeof open?.api?.copy === 'function' ? open.api : null;
        const part = api?.hasSelection() ? 'selection' : 'note';
        const choice = (label, hint, format) =>
          h(
            'li',
            null,
            h(
              'button',
              { type: 'button', class: 'copy-choice', onclick: () => copyNote(ctx, noteId, format, part, button) },
              h('span', null, label),
              h('span', { class: 'muted small' }, hint),
            ),
          );
        openPopover(button, key, [
          h('p', { class: 'popover-title' }, part === 'selection' ? 'Copy selection' : 'Copy note'),
          h(
            'ul',
            { class: 'menu' },
            api ? choice('Formatted', 'As you see it: for email, Docs, Slack', 'rich') : null,
            choice('Markdown', 'Plain text with # and **: for Obsidian, GitHub', 'markdown'),
          ),
        ], 'right');
      },
    },
    icon('copy'),
  );
  return button;
}

/** @param {'rich' | 'markdown'} format @param {'selection' | 'note'} part @param {HTMLElement} button */
async function copyNote(ctx, noteId, format, part, button) {
  closePopover();
  button.focus();
  const api = open?.noteId === noteId && typeof open.api?.copy === 'function' ? open.api : null;
  try {
    open?.api?.flush(); // the fallback copies the saved note: save the last keystrokes first
    if (api) await api.copy(format);
    else {
      // The plain-Markdown fallback (the editor didn't load): the saved note.
      const note = getNote(ctx.store.data, noteId);
      await navigator.clipboard.writeText([note?.title ? `# ${note.title}` : '', note?.body ?? ''].filter(Boolean).join('\n\n'));
    }
    ctx.toast(`Copied ${part === 'selection' ? 'selection' : 'note'}${format === 'markdown' ? ' as Markdown' : ''}`);
  } catch {
    ctx.toast('Couldn’t copy: the browser blocked the clipboard');
  }
}

/** Puts the toolbar and editor (or the plain-text fallback) into the body section. */
function mountEditor(state, note, ctx, focusBody) {
  const { store } = ctx;
  const section = state.parts.body;
  const noteId = note.id;
  const host = h('div', { class: 'note-editor-host' });
  const loading = h('p', { class: 'muted small note-loading', role: 'status' });
  fill(section, loading, host);
  // Text added after the status element exists, so screen readers announce it.
  requestAnimationFrame(() => loading.isConnected && (loading.textContent = 'Loading editor…'));
  const edit = (mutate, rebuild = false) => editNote(ctx, noteId, mutate, rebuild);

  loadEditor()
    .then(({ createNoteEditor }) => {
      // The user may have closed this note (or opened another) while the editor loaded.
      if (open !== state) return;
      const fieldFor = (char) => (char === '@' ? 'owner' : 'project');
      const api = createNoteEditor({
        element: host,
        title: note.title,
        markdown: note.body,
        placeholder: 'Write here. Type # for a heading, #word for a project, @name for an owner, - [ ] for a checklist.',
        onChange: ({ title, body }) => {
          // The header shows the title as it's typed (the panel doesn't rebuild while typing).
          const text = state.parts.head.querySelector('.note-open-title-text');
          if (text) text.textContent = title || 'Untitled';
          if (state.mode === 'window') ctx.setWindowTitle(title);
          edit((_data, live) => {
            live.title = title;
            live.body = body;
          });
        },
        suggest: (char, query) => suggestionsFor({ sigil: char, query, start: 0, end: 0 }, store.data, ctx.today()),
        onTag: (char, item) =>
          edit((data, live) => {
            const fieldId = fieldFor(char);
            const current = valuesOf(live, fieldId);
            const option = ensureOption(data, fieldId, item.insert.replace(/_/g, ' '));
            // A field that holds one value is only filled when empty: a mention never replaces it.
            if (current.length && !getField(data, fieldId)?.multiple) return;
            if (option && !current.includes(option.id)) toggleValue(data, live, fieldId, option.id, true);
          }, true),
        tagColor: (char, label) => {
          const wanted = label.replace(/_/g, ' ').toLowerCase();
          return getField(store.data, fieldFor(char))?.options.find((o) => o.label.toLowerCase() === wanted)?.color ?? null;
        },
        resolveImage: (src) => store.imageUrl(src),
        saveImages: async (files) => {
          try {
            const live = getNote(store.data, noteId) ?? note;
            return await Promise.all(files.map((file) => store.saveImage(live, file)));
          } catch (error) {
            ctx.toast(`Couldn’t save the image: ${error?.message ?? 'unknown error'}`);
            return [];
          }
        },
        askLink: (currentHref) => window.prompt('Link address (leave empty to remove the link)', currentHref),
        // In its own window Esc does nothing: one stray key mustn't close the window.
        onEscape: () => state.mode !== 'window' && closeNote(ctx),
      });
      state.api = api;
      loading.remove();
      section.prepend(toolbar(api, noteId, ctx));
      if (focusBody) api.focus('end');
      else api.focusBody();
    })
    .catch(() => {
      if (open !== state) return;
      // Offline on first use, or the file is missing: edit the Markdown directly.
      fill(section,
        h('p', { class: 'banner banner-error small', role: 'alert' }, 'The editor couldn’t load, so this note is shown as plain Markdown. Changes still save.'),
        h('label', { class: 'small muted', for: `note-fallback-title-${state.mode}` }, 'Title'),
        h('input', { id: `note-fallback-title-${state.mode}`, class: 'note-fallback-title', value: note.title, oninput: (e) => edit((_data, live) => (live.title = e.target.value)) }),
        h('label', { class: 'visually-hidden', for: `note-markdown-${state.mode}` }, 'Note text (Markdown)'),
        autoGrow(h('textarea', { id: `note-markdown-${state.mode}`, class: 'note-markdown', value: note.body, oninput: (e) => edit((_data, live) => (live.body = e.target.value)) })),
      );
      if (focusBody) /** @type {HTMLElement | null} */ (section.querySelector('textarea'))?.focus();
    });
}

/** The formatting toolbar. Buttons show whether the format is on where the cursor is. */
function toolbar(api, noteId, ctx) {
  const button = (name, label, content, shortcut) =>
    h(
      'button',
      {
        type: 'button',
        class: 'tool-btn',
        dataset: { cmd: name },
        'aria-label': label,
        'aria-pressed': 'false',
        'data-tip': shortcut ? `${label} (${shortcut})` : label,
        // mousedown keeps the editor's selection; click runs the command.
        onmousedown: (e) => e.preventDefault(),
        onclick: () => api.run(name),
      },
      content,
    );
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    hidden: true,
    onchange: (e) => {
      void api.addImages([...e.target.files]);
      e.target.value = '';
    },
  });
  const bar = h(
    'div',
    { class: 'note-toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
    button('heading', 'Heading', h('span', { class: 'tool-text', 'aria-hidden': 'true' }, 'H1')),
    button('subheading', 'Subheading', h('span', { class: 'tool-text', 'aria-hidden': 'true' }, 'H2')),
    h('span', { class: 'tool-sep', 'aria-hidden': 'true' }),
    button('bold', 'Bold', h('b', { 'aria-hidden': 'true' }, 'B'), '⌘B'),
    button('italic', 'Italic', h('i', { 'aria-hidden': 'true' }, 'I'), '⌘I'),
    button('strike', 'Strikethrough', h('s', { 'aria-hidden': 'true' }, 'S'), '⌘⇧S'),
    button('link', 'Link', icon('link', 16), '⌘K'),
    h('span', { class: 'tool-sep', 'aria-hidden': 'true' }),
    button('bullet', 'Bulleted list', icon('bullet', 16)),
    button('ordered', 'Numbered list', icon('numbered', 16)),
    button('check', 'Checklist', icon('checklist', 16)),
    button('quote', 'Quote', icon('quote', 16)),
    h('span', { class: 'tool-sep', 'aria-hidden': 'true' }),
    h(
      'button',
      { type: 'button', class: 'tool-btn', 'aria-label': 'Add image', 'data-tip': 'Add image (or paste / drop one)', onmousedown: (e) => e.preventDefault(), onclick: () => fileInput.click() },
      icon('image', 16),
    ),
    makeTaskButton(api, noteId, ctx),
    fileInput,
  );
  const refresh = () => bar.querySelectorAll('[data-cmd]').forEach((b) => b.setAttribute('aria-pressed', String(api.isActive(/** @type {HTMLElement} */ (b).dataset.cmd))));
  api.onState(refresh);
  refresh();
  rovingFocus(bar);
  return bar;
}

/**
 * "Make task", with a tooltip explaining it on hover and on keyboard focus. The tooltip can be
 * hovered, and Esc hides it (WCAG 1.4.13).
 */
function makeTaskButton(api, noteId, ctx) {
  const tipId = `make-task-tip-${noteId}`;
  const wrap = h(
    'span',
    { class: 'tip-wrap tool-wide' },
    h(
      'button',
      {
        type: 'button',
        class: 'tool-btn',
        'aria-describedby': tipId,
        onmousedown: (e) => e.preventDefault(),
        onclick: () => makeTasks(api, noteId, ctx),
        onkeydown: (e) => {
          if (e.key !== 'Escape' || wrap.classList.contains('tip-hidden')) return;
          e.preventDefault();
          e.stopPropagation(); // hide the tooltip, don't fold the note
          wrap.classList.add('tip-hidden');
        },
      },
      icon('totask', 16),
      h('span', { class: 'tool-wide-label' }, 'Make task'),
    ),
    h(
      'span',
      { id: tipId, role: 'tooltip', class: 'tip' },
      h('strong', null, 'Turn checklist items into tasks. '),
      'Put the cursor on a checklist item (or select several) and click. Each one becomes a task with this note’s project, owner and other fields, plus any #project or @name written in it. The items stay in the note.',
    ),
  );
  const reset = () => wrap.classList.remove('tip-hidden');
  wrap.addEventListener('mouseleave', reset);
  wrap.addEventListener('focusout', reset);
  return wrap;
}

/**
 * One Tab stop for the whole toolbar; arrow keys, Home and End move between its buttons
 * (the toolbar pattern screen readers announce).
 * @param {HTMLElement} bar
 */
function rovingFocus(bar) {
  const buttons = () => /** @type {HTMLElement[]} */ ([...bar.querySelectorAll('button')]);
  const focusAt = (index) => {
    const list = buttons();
    const next = list[(index + list.length) % list.length];
    list.forEach((b) => b.setAttribute('tabindex', b === next ? '0' : '-1'));
    next.focus();
  };
  buttons().forEach((b, i) => b.setAttribute('tabindex', i === 0 ? '0' : '-1'));
  bar.addEventListener('keydown', (event) => {
    const index = buttons().indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (index < 0) return;
    const moves = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: -1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    focusAt(moves[event.key]);
  });
  bar.addEventListener('focusin', (event) => {
    const target = /** @type {HTMLElement} */ (event.target);
    if (target.tagName === 'BUTTON') buttons().forEach((b) => b.setAttribute('tabindex', b === target ? '0' : '-1'));
  });
}

/** Creates one task per selected checklist item (or the current line), with the note's values. */
function makeTasks(api, noteId, ctx) {
  const lines = api.selectedLines();
  if (!lines.length) return ctx.toast('Put the cursor on a checklist item (or select several) first');
  const data = ctx.store.data;
  const note = getNote(data, noteId);
  if (!note) return;
  /** @type {Record<string, string | string[]>} */
  const preset = {};
  for (const field of noteFields(data)) if (field.type === 'select' && note.values[field.id]) preset[field.id] = note.values[field.id];
  /** @type {string[]} */
  let ids = [];
  fromOpenNote(() => (ids = createTasks(lines, ctx, preset, { description: `From note “${note.title || 'Untitled'}”`, fromView: false })));
  ctx.toast(ids.length === 1 ? 'Created 1 task' : `Created ${ids.length} tasks`, {
    label: 'Undo',
    onClick: () => ctx.store.update((d) => (d.tasks = d.tasks.filter((t) => !ids.includes(t.id)))),
  });
}
