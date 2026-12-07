import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BARKS, CELEBRATIONS, pickBark, pickCelebration, soundStart } from '../src/celebrate.js';
import { existsSync } from 'node:fs';

/** Random numbers spread evenly over [0, 1), so every outcome shows up in proportion. */
const sweep = (n) => Array.from({ length: n }, (_, i) => (i + 0.5) / n);

test('never plays the same celebration twice in a row', () => {
  for (const last of Object.keys(CELEBRATIONS)) {
    for (const r of sweep(200)) {
      assert.notEqual(pickCelebration({ last, random: () => r }), last);
    }
  }
});

test('every celebration can come up', () => {
  const seen = new Set(sweep(200).map((r) => pickCelebration({ random: () => r })));
  assert.deepEqual([...seen].sort(), Object.keys(CELEBRATIONS).sort());
});

test('small celebrations come up more often than the big ones', () => {
  const counts = {};
  for (const r of sweep(1100)) {
    const name = pickCelebration({ random: () => r });
    counts[name] = (counts[name] ?? 0) + 1;
  }
  // Weights 3 : 3 : 2 : 2 : 1 out of 11.
  assert.equal(counts.wag, 300);
  assert.equal(counts.bones, 300);
  assert.equal(counts.tilt, 200);
  assert.equal(counts.jump, 200);
  assert.equal(counts.run, 100);
});

test('the edges of the random range still pick a celebration', () => {
  assert.ok(pickCelebration({ random: () => 0 }) in CELEBRATIONS);
  assert.ok(pickCelebration({ random: () => 0.999999 }) in CELEBRATIONS);
  assert.ok(pickCelebration({ last: 'run', random: () => 0.999999 }) in CELEBRATIONS);
});

test('while the dog is out, the next task gets bones instead of a second dog', () => {
  for (const r of sweep(20)) assert.equal(pickCelebration({ dogOnScreen: true, last: 'bones', random: () => r }), 'bones');
});

test('barks: never the same one twice in a row, and every one comes up', () => {
  for (let last = 0; last < BARKS.length; last++) {
    const seen = new Set(sweep(100).map((r) => pickBark({ last, random: () => r })));
    assert.ok(!seen.has(last));
    assert.equal(seen.size, BARKS.length - 1);
  }
  const first = new Set(sweep(100).map((r) => pickBark({ random: () => r })));
  assert.equal(first.size, BARKS.length);
});

test('barks: the edges of the random range stay in bounds', () => {
  for (const last of [-1, 0, BARKS.length - 1]) {
    for (const r of [0, 0.999999]) {
      const i = pickBark({ last, random: () => r });
      assert.ok(i >= 0 && i < BARKS.length && i !== last);
    }
  }
  assert.equal(pickBark({ count: 1, last: 0 }), 0);
});

test('barks: every file exists, at a volume the browser accepts', () => {
  for (const { src, volume } of BARKS) {
    assert.ok(existsSync(new URL(`../${src}`, import.meta.url)), src);
    assert.ok(volume > 0 && volume <= 1, src);
  }
});

test('a bark plays from where the sound starts, past the silence before it', () => {
  const rate = 1000;
  // 100 ms of faint noise, then the bark.
  const samples = [...Array(100).fill(0.02), 0.5, -0.9, 0.7, 0.1];
  assert.equal(soundStart(samples, rate), 0.095);
  assert.equal(soundStart([0.8, 0.2, 0], rate), 0);
  assert.equal(soundStart([0, 0, 0], rate), 0);
  assert.equal(soundStart([], rate), 0);
});
