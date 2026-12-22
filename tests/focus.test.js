import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FOCUS_KEY, REVEAL_DISTANCE, focusModeOn, isWritingKey, movedEnough, setFocusMode } from '../src/focus.js';

/** A Storage stand-in. */
const memory = () => {
  const items = new Map();
  return { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)) };
};

test('focus mode is on until turned off, and the choice is remembered', () => {
  const storage = memory();
  assert.equal(focusModeOn(storage), true);
  setFocusMode(storage, false);
  assert.equal(storage.getItem(FOCUS_KEY), '0');
  assert.equal(focusModeOn(storage), false);
  setFocusMode(storage, true);
  assert.equal(focusModeOn(storage), true);
});

test('focus mode stays on when storage is missing or blocked', () => {
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(focusModeOn(null), true);
  assert.equal(focusModeOn(blocked), true);
  assert.doesNotThrow(() => setFocusMode(blocked, false));
});

test('characters, space, Enter, Backspace and Delete are writing', () => {
  for (const key of ['a', 'Z', '7', '.', ' ', 'ñ', '¿', '😀', 'Enter', 'Backspace', 'Delete']) {
    assert.equal(isWritingKey({ key }), true, key);
  }
  // Shift for capitals and symbols; ⌥ for Mac characters (⌥2 is ™) and ⌥Backspace (a word).
  assert.equal(isWritingKey({ key: 'A', shiftKey: true }), true);
  assert.equal(isWritingKey({ key: '™', altKey: true }), true);
  assert.equal(isWritingKey({ key: 'Backspace', altKey: true }), true);
});

test('accents typed with a dead key, and IME composition, are writing', () => {
  assert.equal(isWritingKey({ key: 'Dead' }), true);
  assert.equal(isWritingKey({ key: 'Process' }), true);
  assert.equal(isWritingKey({ key: 'Unidentified', isComposing: true }), true);
});

test('shortcuts, arrows, Tab, Escape and modifier keys alone are not writing', () => {
  for (const event of [
    { key: 'b', metaKey: true },
    { key: 'z', metaKey: true },
    { key: 'Backspace', metaKey: true },
    { key: 'c', ctrlKey: true },
    { key: 'ArrowUp' },
    { key: 'ArrowLeft', altKey: true },
    { key: 'Tab' },
    { key: 'Escape' },
    { key: 'Shift' },
    { key: 'Meta' },
    { key: 'Alt' },
    { key: 'PageDown' },
    { key: 'F5' },
  ]) {
    assert.equal(isWritingKey(event), false, JSON.stringify(event));
  }
});

test('the controls come back only when the mouse really moves', () => {
  const from = { x: 100, y: 100 };
  assert.equal(movedEnough(from, { x: 100, y: 100 }), false); // a scroll under a still mouse
  assert.equal(movedEnough(from, { x: 103, y: 102 }), false); // a tremble
  assert.equal(movedEnough(from, { x: 100 + REVEAL_DISTANCE, y: 100 }), true);
  assert.equal(movedEnough(from, { x: 94, y: 94 }), true);
});
