// A note in its own window: addresses, lock names and messages between windows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteIdFromLock, noteIdFromSearch, noteLockName, noteWindowName, noteWindowUrl, notesInWindows, readMessage } from '../src/windows.js';

test('a note window’s address is the app’s page with ?note=, and reads back', () => {
  const url = noteWindowUrl('https://example.com/tudu/index.html?x=1#top', 'n 1/é');
  assert.equal(new URL(url).pathname, '/tudu/index.html');
  assert.equal(new URL(url).hash, '');
  assert.equal(noteIdFromSearch(new URL(url).search), 'n 1/é');
  assert.equal(noteIdFromSearch(''), null);
  assert.equal(noteIdFromSearch('?note='), null);
  assert.equal(noteIdFromSearch('?other=1'), null);
});

test('window names are safe and stable per note', () => {
  assert.equal(noteWindowName('abc-1'), 'tudu-note-abc-1');
  assert.equal(noteWindowName('a b/c'), 'tudu-note-a_b_c');
});

test('which notes are open in their own windows comes from the held locks', () => {
  assert.equal(noteIdFromLock(noteLockName('k1')), 'k1');
  assert.equal(noteIdFromLock('other-lock'), null);
  assert.equal(noteIdFromLock(noteLockName('')), null);
  const held = notesInWindows({ held: [{ name: noteLockName('a') }, { name: 'something-else' }, { name: noteLockName('b') }] });
  assert.deepEqual([...held], ['a', 'b']);
  assert.deepEqual([...notesInWindows({})], []);
});

test('only well-formed messages from other windows are accepted', () => {
  assert.deepEqual(readMessage({ type: 'saved', from: 'w1', extra: 1 }), { type: 'saved', from: 'w1' });
  assert.deepEqual(readMessage({ type: 'claimed', from: 'w1', noteId: 'k1' }), { type: 'claimed', from: 'w1', noteId: 'k1' });
  assert.deepEqual(readMessage({ type: 'focus', from: 'w1', noteId: 'k1' }), { type: 'focus', from: 'w1', noteId: 'k1' });
  const note = { id: 'k1', title: 'Kickoff' };
  assert.deepEqual(readMessage({ type: 'deleted', from: 'w1', noteId: 'k1', note }), { type: 'deleted', from: 'w1', noteId: 'k1', note });
  assert.deepEqual(readMessage({ type: 'deleted-seen', from: 'w2', noteId: 'k1', to: 'w1' }), { type: 'deleted-seen', from: 'w2', noteId: 'k1', to: 'w1' });
  for (const bad of [null, 'saved', { type: 'saved' }, { type: 'claimed', from: 'w1' }, { type: 'deleted', from: 'w1', noteId: 'k1', note: { id: 'other' } }, { type: 'nope', from: 'w1' }]) {
    assert.equal(readMessage(bad), null);
  }
});
