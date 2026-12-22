// Focus mode for writing notes (pure): whether it's on, which keys count as writing, and how far
// the mouse must move to bring the note's controls back. The page side is in ui/focus-mode.js.
// Spec: docs/specs/focus-mode.md.

/** Remembered in this browser (a view setting, not part of the folder). */
export const FOCUS_KEY = 'simple-todo:note-focus';

/** Pixels the mouse must move, from where it was when typing started, to show the controls again. */
export const REVEAL_DISTANCE = 8;

/**
 * On unless turned off in Settings. Storage that can't be read counts as on.
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 */
export function focusModeOn(storage) {
  try {
    return storage?.getItem(FOCUS_KEY) !== '0';
  } catch {
    return true;
  }
}

/** @param {Pick<Storage, 'setItem'> | null | undefined} storage @param {boolean} on */
export function setFocusMode(storage, on) {
  try {
    storage?.setItem(FOCUS_KEY, on ? '1' : '0');
  } catch {
    // storage blocked: the choice lasts until the page reloads (the caller keeps it)
  }
}

/**
 * True for a key that writes in the text: a character (letters, numbers, punctuation, space), Enter,
 * Backspace, Delete, or a dead key / IME composition (accents typed as ´ then a). Shortcuts with
 * ⌘, Ctrl or ⌥ (⌘B, ⌘Z…), arrows, Tab and Escape don't count. ⌥ alone with a character is still
 * writing on a Mac (⌥2 is ™, ⌥n then n is ñ), unless Ctrl or ⌘ is down too.
 * @param {{ key: string, metaKey?: boolean, ctrlKey?: boolean, altKey?: boolean, isComposing?: boolean }} event
 */
export function isWritingKey(event) {
  if (event.metaKey || event.ctrlKey) return false;
  if (event.isComposing || event.key === 'Dead' || event.key === 'Process') return true;
  if (event.key === 'Enter' || event.key === 'Backspace' || event.key === 'Delete') return true;
  // One character (a few emoji are two UTF-16 units): named keys like "ArrowUp" are longer.
  return [...event.key].length === 1;
}

/**
 * True when the mouse moved far enough from where it was when typing started. A scroll under a
 * still mouse sends moves to the same place, so it doesn't count.
 * @param {{ x: number, y: number }} from @param {{ x: number, y: number }} to
 */
export function movedEnough(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y) >= REVEAL_DISTANCE;
}
