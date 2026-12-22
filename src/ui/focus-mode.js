// Focus mode for writing notes (docs/specs/focus-mode.md). Two halves:
// - While a note is open in the list or the board's panel, the page shows only the note
//   (body.note-focus; styles.css hides the rest). The list comes back where it was on close.
// - While typing in a note's text, its own controls fade away (.writing on the open note) and come
//   back when the mouse moves, anything is pressed, or focus moves to a control. Also in a note's
//   own window.
// Settings › Notes turns both off. The pure parts (the setting, which keys write) are in ../focus.js.

import { focusModeOn, isWritingKey, movedEnough, setFocusMode } from '../focus.js';

const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
})();
/** The choice for this page (kept even when storage is blocked). */
let on = focusModeOn(storage);
/** The list's scroll position when focus mode began, to return to. */
let savedScroll = /** @type {number | null} */ (null);
/** Called when the setting changes, so an open note follows it at once. */
let onChange = /** @type {(() => void) | null} */ (null);

const main = () => /** @type {HTMLElement | null} */ (document.querySelector('.main'));

export function focusMode() {
  return on;
}

/** @param {boolean} value */
export function setFocusModeOn(value) {
  on = value;
  setFocusMode(storage, value);
  onChange?.();
}

/** Other TuDú windows follow a change made in Settings. */
window.addEventListener('storage', (event) => {
  if (event.key !== null && event.key !== 'simple-todo:note-focus') return;
  on = focusModeOn(storage);
  onChange?.();
});

/** @param {(() => void) | null} fn runs when focus mode is turned on or off */
export function onFocusModeChange(fn) {
  onChange = fn;
}

/**
 * Shows only the open note (or the whole page again). Remembers the list's scroll position on the
 * way in and goes back to it on the way out.
 * @param {boolean} active
 */
export function setPageFocus(active) {
  const body = document.body;
  const was = body.classList.contains('note-focus');
  if (active === was) return;
  const scroller = main();
  if (active) {
    savedScroll = scroller?.scrollTop ?? null;
    body.classList.add('note-focus');
  } else {
    body.classList.remove('note-focus');
    if (scroller && savedScroll != null) scroller.scrollTop = savedScroll;
    savedScroll = null;
  }
}

/**
 * Fades the open note's controls while its text is typed in, and shows them again on a mouse move,
 * a press or tap, or focus on a control. Works on the open note's root (in the list, the board's
 * panel or a window of its own).
 * @param {HTMLElement} root @returns {() => void} stops watching (and shows the controls)
 */
export function watchWriting(root) {
  /** Where the mouse was when typing started (set on its first move after that). */
  let anchor = /** @type {{ x: number, y: number } | null} */ (null);
  const inText = (/** @type {EventTarget | null} */ target) => target instanceof Element && Boolean(target.closest('.note-body, .note-markdown, .note-fallback-title'));
  const show = () => {
    anchor = null;
    root.classList.remove('writing');
  };
  const onKey = (/** @type {KeyboardEvent} */ event) => {
    if (!on || !inText(event.target) || !isWritingKey(event)) return;
    anchor = null;
    root.classList.add('writing');
  };
  const onMove = (/** @type {PointerEvent} */ event) => {
    if (!root.classList.contains('writing') || event.pointerType === 'touch') return;
    const at = { x: event.clientX, y: event.clientY };
    if (!anchor) anchor = at;
    else if (movedEnough(anchor, at)) show();
  };
  const onFocus = (/** @type {FocusEvent} */ event) => {
    if (!inText(event.target)) show();
  };
  root.addEventListener('keydown', onKey, true);
  root.addEventListener('focusin', onFocus);
  document.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerdown', show, true);
  return () => {
    root.removeEventListener('keydown', onKey, true);
    root.removeEventListener('focusin', onFocus);
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerdown', show, true);
    show();
  };
}
