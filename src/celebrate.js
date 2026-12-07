// Which celebration plays when a task is completed (pure). The dog from the logo does one of a few
// things at random: the small ones come up more often than the big ones, and the same one never
// plays twice in a row. The drawing and the animation are in ui/celebrate.js.

/**
 * weight: how often it comes up relative to the others. dog: the dog appears (only one at a time).
 * duration: milliseconds, matching the CSS animation.
 */
export const CELEBRATIONS = /** @type {const} */ ({
  wag: { weight: 3, dog: true, duration: 2200 }, // peeks up in the bottom-right corner, wags its tail
  bones: { weight: 3, dog: false, duration: 1400 }, // bones burst out of the checkbox
  tilt: { weight: 2, dog: true, duration: 2600 }, // peeks up in the bottom-left corner, tilts its head
  jump: { weight: 2, dog: true, duration: 1700 }, // comes up at the bottom, jumps and lands
  run: { weight: 1, dog: true, duration: 2400 }, // runs across the bottom of the screen
});

/**
 * The barks, one picked at random each time. The recordings differ in loudness: each volume makes
 * them sound about as loud as each other.
 */
export const BARKS = /** @type {const} */ ([
  { src: 'sounds/bark-1.m4a', volume: 0.4 },
  { src: 'sounds/bark-2.m4a', volume: 0.9 },
  { src: 'sounds/bark-3.m4a', volume: 0.48 },
  { src: 'sounds/bark-4.m4a', volume: 0.42 },
  { src: 'sounds/bark-5.m4a', volume: 0.35 },
]);

/**
 * Where the bark starts in a recording, in seconds: the recordings open with up to ~170 ms of
 * near-silence, which would be heard as a delay after the click. That's the first sample louder
 * than a tenth of the loudest, less a few milliseconds so the start of the bark isn't cut.
 * @param {ArrayLike<number>} samples @param {number} sampleRate
 */
export function soundStart(samples, sampleRate) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (!peak) return 0;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) > peak * 0.1) return Math.max(0, i / sampleRate - 0.005);
  }
  return 0;
}

/**
 * Index of the bark to play: any of them, never the same one twice in a row.
 * @param {{ last?: number, count?: number, random?: () => number }} options
 */
export function pickBark({ last = -1, count = BARKS.length, random = Math.random } = {}) {
  if (count <= 1) return 0;
  if (last < 0 || last >= count) return Math.min(count - 1, Math.floor(random() * count));
  // One of the others, evenly: pick among count - 1 and skip over the last one.
  const i = Math.min(count - 2, Math.floor(random() * (count - 1)));
  return i >= last ? i + 1 : i;
}

/** @typedef {keyof typeof CELEBRATIONS} Celebration */

/**
 * @param {{ last?: Celebration | null, dogOnScreen?: boolean, random?: () => number }} options
 * @returns {Celebration}
 */
export function pickCelebration({ last = null, dogOnScreen = false, random = Math.random } = {}) {
  // One dog at a time: a task completed while it's still out gets bones.
  if (dogOnScreen) return 'bones';
  const pool = /** @type {[Celebration, { weight: number }][]} */ (Object.entries(CELEBRATIONS)).filter(([name]) => name !== last);
  let r = random() * pool.reduce((sum, [, c]) => sum + c.weight, 0);
  for (const [name, c] of pool) {
    r -= c.weight;
    if (r < 0) return name;
  }
  return pool[pool.length - 1][0];
}
