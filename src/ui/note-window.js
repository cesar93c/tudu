// A note in its own window (docs/specs/note-window.md).
//
// The main window opens a note's window and shows which notes are open elsewhere; a note window
// (the app's page with ?note=<id>) shows just that note. Each note window holds a Web Lock named
// after its note while it's open, so every window knows which notes have a window, and the main
// window learns when one closes. After every save a window says so on a BroadcastChannel and the
// others re-read the folder; the files stay the only source of truth (see src/windows.js).

import { folderSupported } from '../storage.js';
import { CHANNEL_NAME, WINDOW_FEATURES, noteLockName, noteWindowName, noteWindowUrl, notesInWindows, readMessage } from '../windows.js';
import { fill, h, icon } from './dom.js';

/** Re-read the folder this long after another window saved (several saves in a row: once). */
const REFRESH_DELAY_MS = 150;
/** A window being opened counts as open elsewhere this long, until it says it's there. */
const OPENING_MS = 5000;
/** How long a note window waits for a main window to take over Undo after a delete. */
const DELETE_SEEN_MS = 700;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * @param {any} ctx the app's context
 * @param {{ noteId: string | null, onChange: () => void, onDeleted: (note: any) => void }} options
 *   noteId: the note this window shows (null in the main window). onChange: which notes have a
 *   window changed. onDeleted: a note window deleted its note (main window: offer Undo).
 */
export function setupWindows(ctx, { noteId, onChange, onDeleted }) {
  const me = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  const available = folderSupported && 'locks' in navigator && typeof BroadcastChannel === 'function';
  const channel = available ? new BroadcastChannel(CHANNEL_NAME) : null;
  /** @param {Record<string, unknown>} message */
  const post = (message) => channel?.postMessage({ ...message, from: me });

  /** Notes with a window of their own (as the locks say). */
  let owned = new Set();
  /** Notes whose lock this window waits on, to hear when their window closes. */
  const watching = new Set();
  /** Notes being opened (id → when), shown as open elsewhere until their window claims them. */
  const opening = new Map();
  /** Deletes waiting for a main window to offer Undo (note id → resolve). */
  const deleteSeen = new Map();
  /** In a note window: whether it holds its note's lock. */
  let claimed = false;

  let refreshTimer = 0;
  const refreshSoon = () => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void ctx.store.refreshFromFolder(ctx.openNoteId()), REFRESH_DELAY_MS);
  };

  /** Re-reads which notes have a window; tells the app when that changed. */
  async function refreshOwners() {
    if (!available || noteId) return;
    let snapshot;
    try {
      snapshot = await navigator.locks.query();
    } catch {
      return;
    }
    const now = notesInWindows(snapshot);
    for (const id of now) {
      opening.delete(id);
      if (!watching.has(id)) watch(id);
    }
    const changed = now.size !== owned.size || [...now].some((id) => !owned.has(id));
    owned = now;
    if (changed) onChange();
  }

  /** Waits for a note window's lock: granted once that window closed (then given straight back). @param {string} id */
  function watch(id) {
    watching.add(id);
    navigator.locks.request(noteLockName(id), () => {}).then(
      () => {
        watching.delete(id);
        void refreshOwners();
      },
      () => watching.delete(id),
    );
  }

  if (channel) {
    channel.onmessage = (event) => {
      const message = readMessage(event.data);
      if (!message || message.from === me) return;
      if (message.type === 'saved') refreshSoon();
      else if (message.type === 'claimed') void refreshOwners();
      else if (message.type === 'focus' && noteId && claimed && message.noteId === noteId) window.focus();
      else if (message.type === 'deleted' && !noteId) {
        post({ type: 'deleted-seen', noteId: message.noteId, to: message.from });
        onDeleted(message.note);
      } else if (message.type === 'deleted-seen' && message.to === me) deleteSeen.get(message.noteId)?.(true);
    };
  }

  ctx.store.subscribe((/** @type {string} */ reason) => {
    if (reason === 'written') post({ type: 'saved' });
  });

  if (!noteId) {
    void refreshOwners();
    window.addEventListener('focus', () => void refreshOwners());
  }

  return {
    /** Whether notes can open in windows of their own here: Chrome on a computer, saving to a folder. */
    supported() {
      return available && !noteId && ctx.store.notesInFolder && matchMedia('(hover: hover) and (pointer: fine) and (min-width: 641px)').matches;
    },

    /** Whether a note is open in a window of its own. @param {string} id */
    has(id) {
      if (owned.has(id)) return true;
      const since = opening.get(id);
      return since !== undefined && Date.now() - since < OPENING_MS;
    },

    /**
     * Opens a note's window, or brings it to the front if it's open. Must run inside the click
     * (browsers block windows opened later). Returns false if the browser blocked it.
     * @param {string} id
     */
    open(id) {
      if (!owned.has(id)) {
        opening.set(id, Date.now());
        setTimeout(() => void refreshOwners().then(onChange), OPENING_MS + 100);
      }
      // An empty address finds the note's window if this window opened it, without reloading it.
      const win = window.open('', noteWindowName(id), WINDOW_FEATURES);
      if (!win) {
        opening.delete(id);
        ctx.toast('Chrome blocked the new window. Allow pop-ups for TuDú (the icon in the address bar), then try again.', { label: 'OK', onClick: () => {} });
        return false;
      }
      try {
        if (win.location.href === 'about:blank') win.location.replace(noteWindowUrl(location.href, id));
      } catch {
        // Not readable: it's already the note's page. Fine.
      }
      win.focus();
      // A window opened from another tab isn't found by name: it brings itself to the front.
      post({ type: 'focus', noteId: id });
      return true;
    },

    /**
     * Note window: takes its note's lock for as long as the window is open. False if another
     * window already has this note (that one is asked to come to the front).
     */
    async claim() {
      if (!available || !noteId || claimed) return claimed;
      const name = noteLockName(noteId);
      const held = async () => Boolean((await navigator.locks.query()).held?.some((lock) => lock.name === name));
      // A main window may hold it for an instant (it just heard the last window close): look again.
      if ((await held()) && (await wait(400), await held())) {
        post({ type: 'focus', noteId });
        return false;
      }
      await new Promise((granted) => {
        navigator.locks.request(name, () => {
          granted(undefined);
          return new Promise(() => {}); // kept until the window closes
        });
      });
      claimed = true;
      post({ type: 'claimed', noteId });
      return true;
    },

    /**
     * Note window: says its note was deleted (with a copy for Undo). Resolves true if a main
     * window will offer Undo (this window can close), false if none answered.
     * @param {any} note
     */
    announceDelete(note) {
      return new Promise((resolve) => {
        deleteSeen.set(note.id, resolve);
        setTimeout(() => resolve(false), DELETE_SEEN_MS);
        post({ type: 'deleted', noteId: note.id, note });
      }).finally(() => deleteSeen.delete(note.id));
    },
  };
}

/**
 * What a note window shows when it can't show the note: still loading, folder access needed, no
 * folder, open in another window, or deleted.
 * @param {HTMLElement} el
 * @param {'loading' | 'permission' | 'no-folder' | 'duplicate' | 'deleted'} state
 * @param {{ onAllow: () => void, onClose: () => void, onUndo?: (() => void) | null }} actions
 */
export function renderWindowState(el, state, { onAllow, onClose, onUndo }) {
  const close = h('button', { type: 'button', class: 'btn', onclick: onClose }, 'Close window');
  /** @type {Record<typeof state, [string, string, ...any[]]>} */
  const content = {
    loading: ['Opening the note…', ''],
    permission: [
      'Allow access to your TuDú folder',
      'Chrome needs your OK again before this window can read and save the note.',
      h('button', { type: 'button', class: 'btn primary', onclick: onAllow }, icon('folder', 16), 'Allow access'),
    ],
    'no-folder': ['This note isn’t in a folder', 'Notes open in their own window when TuDú saves to a folder. Choose one in TuDú’s main window, in Settings › Storage.', close],
    duplicate: ['This note is already open in another window', 'That window is now in front.', close],
    deleted: [
      'This note was deleted',
      onUndo ? 'It was deleted in this window.' : 'It was deleted in another window or by another app.',
      onUndo ? h('button', { type: 'button', class: 'btn primary', onclick: onUndo }, 'Undo') : null,
      close,
    ],
  };
  const [title, text, ...buttons] = content[state];
  fill(
    el,
    h(
      'div',
      { class: 'empty note-window-state', role: state === 'loading' ? 'status' : null },
      h('h1', { class: 'empty-title', tabindex: '-1' }, title),
      text && h('p', { class: 'muted' }, text),
      buttons.some(Boolean) ? h('div', { class: 'note-window-actions' }, buttons) : null,
    ),
  );
  if (state !== 'loading') /** @type {HTMLElement | null} */ (el.querySelector('h1'))?.focus();
}
