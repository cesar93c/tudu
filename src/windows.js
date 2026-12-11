// A note in its own window: addresses, names and the messages TuDú windows send each other.
//
// A note window is the app's own page with `?note=<id>`. Each note window holds a Web Lock named
// after its note for as long as it's open, so any window can tell which notes are open elsewhere
// (and the browser releases the lock when the window closes or crashes). Windows tell each other
// about saves over a BroadcastChannel; the files stay the source of truth, so a message only says
// "look again", never carries the data.
// Pure: no DOM, no storage.

export const CHANNEL_NAME = 'tudu';
export const NOTE_PARAM = 'note';
/** Size of a new note window; the browser places it. */
export const WINDOW_FEATURES = 'popup,width=560,height=720';
/** localStorage key: when TuDú last wrote todos.json (its modified time), shared by its windows. */
export const TASKS_WRITTEN_KEY = 'simple-todo:tasks-written';

const LOCK_PREFIX = 'tudu-note:';

/** The note a page shows on its own, or null for the full app. @param {string} search location.search */
export function noteIdFromSearch(search) {
  const id = new URLSearchParams(search).get(NOTE_PARAM);
  return id && id.trim() ? id.trim() : null;
}

/** The address of a note's window: the app's page with ?note=. @param {string} href @param {string} noteId */
export function noteWindowUrl(href, noteId) {
  const url = new URL(href);
  url.search = new URLSearchParams({ [NOTE_PARAM]: noteId }).toString();
  url.hash = '';
  return url.toString();
}

/** The window name, so opening the same note again finds its window. @param {string} noteId */
export function noteWindowName(noteId) {
  return `tudu-note-${noteId.replace(/[^\w-]/g, '_')}`;
}

/** @param {string} noteId */
export function noteLockName(noteId) {
  return `${LOCK_PREFIX}${noteId}`;
}

/** @param {string | undefined} name @returns {string | null} */
export function noteIdFromLock(name) {
  return name?.startsWith(LOCK_PREFIX) ? name.slice(LOCK_PREFIX.length) || null : null;
}

/** Ids of the notes open in their own windows, from navigator.locks.query(). @param {{ held?: { name?: string }[] }} snapshot */
export function notesInWindows(snapshot) {
  return new Set((snapshot.held ?? []).map((lock) => noteIdFromLock(lock.name)).filter((id) => id !== null));
}

/**
 * @typedef {{ type: 'saved', from: string }
 *   | { type: 'claimed', from: string, noteId: string }
 *   | { type: 'focus', from: string, noteId: string }
 *   | { type: 'deleted', from: string, noteId: string, note: object }
 *   | { type: 'deleted-seen', from: string, noteId: string, to: string }} WindowMessage
 * saved: this window wrote files (others re-read them). claimed: a note window opened. focus: the
 * window with this note should come to the front. deleted: a note window deleted its note (the
 * copy is for Undo). deleted-seen: a main window will offer Undo, so the note window can close.
 */

/** Checks a message from another window; anything else is ignored. @param {unknown} data @returns {WindowMessage | null} */
export function readMessage(data) {
  if (typeof data !== 'object' || data === null) return null;
  const m = /** @type {Record<string, unknown>} */ (data);
  if (typeof m.from !== 'string' || !m.from) return null;
  const hasNote = typeof m.noteId === 'string' && m.noteId !== '';
  switch (m.type) {
    case 'saved':
      return { type: 'saved', from: m.from };
    case 'claimed':
    case 'focus':
      return hasNote ? { type: m.type, from: m.from, noteId: /** @type {string} */ (m.noteId) } : null;
    case 'deleted':
      return hasNote && typeof m.note === 'object' && m.note !== null && /** @type {any} */ (m.note).id === m.noteId
        ? { type: 'deleted', from: m.from, noteId: /** @type {string} */ (m.noteId), note: /** @type {object} */ (m.note) }
        : null;
    case 'deleted-seen':
      return hasNote && typeof m.to === 'string' ? { type: 'deleted-seen', from: m.from, noteId: /** @type {string} */ (m.noteId), to: m.to } : null;
    default:
      return null;
  }
}
