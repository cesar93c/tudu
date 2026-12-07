// Celebrations when a task is completed: the dog from the logo peeks up, jumps, tilts its head or
// runs across the screen, or bones burst out of the checkbox. Which one is picked in ../celebrate.js.
// A short bark plays with it, a different one of sounds/bark-*.m4a each time. Purely decorative:
// hidden from screen readers and never takes clicks. The animation and the sound are both on by
// default, and each is turned off on its own in Settings › Celebrations (remembered in this browser).

import { BARKS, CELEBRATIONS, pickBark, pickCelebration, soundStart } from '../celebrate.js';

/** @typedef {'animation' | 'sound'} CelebrationPart */
const KEYS = { animation: 'simple-todo:celebrations', sound: 'simple-todo:celebration-sound' };
/** When storage is blocked, the choice lasts until the page is closed. */
const sessionOff = { animation: false, sound: false };

/** @param {CelebrationPart} part */
export function celebrationOn(part) {
  if (sessionOff[part]) return false;
  try {
    return localStorage.getItem(KEYS[part]) !== 'off';
  } catch {
    return true;
  }
}

/** @param {CelebrationPart} part @param {boolean} on */
export function setCelebration(part, on) {
  sessionOff[part] = false;
  try {
    if (on) localStorage.removeItem(KEYS[part]);
    else localStorage.setItem(KEYS[part], 'off');
  } catch {
    sessionOff[part] = !on;
  }
  if (!on && part === 'sound') {
    try {
      playing?.stop();
    } catch {
      // Already stopped.
    }
  }
}

/** @type {import('../celebrate.js').Celebration | null} */
let last = null;
/** @type {HTMLElement | null} */
let activeDog = null;
/** @type {HTMLElement | null} */
let stage = null;

/**
 * Plays a celebration for a task just completed. @param {Element} origin the checkbox clicked
 * (bones burst out of it).
 */
export function celebrate(origin) {
  if (celebrationOn('sound')) bark();
  if (!celebrationOn('animation')) return;
  const dogOnScreen = Boolean(activeDog);
  const kind = pickCelebration({ last, dogOnScreen });
  if (!dogOnScreen) last = kind;
  if (kind === 'bones') burstBones(origin);
  else showDog(kind);
}

// The bark is heard the moment the checkbox is clicked. An <audio> element takes a moment to start
// (and loads its file on first use), so the barks are downloaded when the app opens, decoded into
// Web Audio once the browser allows sound (the first click or key), and played from where the
// bark starts, past the silence the recordings open with (soundStart). Without Web Audio, or
// before a bark is ready, an <audio> element plays it as before.

/** The barks' files, fetched when the app opens. @type {Promise<ArrayBuffer>[]} */
const barkBytes = typeof window === 'undefined' ? [] : BARKS.map((b) => fetch(b.src).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText)))));
barkBytes.forEach((p) => p.catch(() => {}));

/** @type {AudioContext | null} */
let audioContext = null;
/** Each bark decoded, with where it starts (seconds). @type {({ buffer: AudioBuffer, start: number } | undefined)[]} */
const decoded = [];

/** Makes the audio context, inside a click or key press (browsers only allow sound after one). */
function unlockAudio() {
  try {
    if (!audioContext) {
      const Context = window.AudioContext ?? /** @type {any} */ (window).webkitAudioContext;
      if (!Context) return;
      audioContext = /** @type {AudioContext} */ (new Context());
      const context = audioContext;
      barkBytes.forEach((bytes, i) =>
        bytes
          .then((data) => context.decodeAudioData(data.slice(0)))
          .then((buffer) => (decoded[i] = { buffer, start: soundStart(buffer.getChannelData(0), buffer.sampleRate) }))
          .catch(() => {}),
      );
    }
    if (audioContext.state !== 'running') audioContext.resume().catch(() => {});
  } catch {
    // No Web Audio: barks play through <audio> elements.
  }
}

if (typeof document !== 'undefined') {
  // pointerdown comes before the click on the checkbox, so the sound is ready by then. Touch
  // screens allow sound only from pointerup or touchend.
  const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
  const unlock = () => {
    unlockAudio();
    if (audioContext?.state === 'running') for (const type of UNLOCK_EVENTS) document.removeEventListener(type, unlock, true);
  };
  for (const type of UNLOCK_EVENTS) document.addEventListener(type, unlock, true);
}

/** One audio element per bark, made the first time it plays without Web Audio. @type {HTMLAudioElement[]} */
const barkAudio = [];
let lastBark = -1;
/** What's barking now. @type {{ stop(): void } | null} */
let playing = null;

/** A bark other than the last one. One still playing stops, so two never overlap. */
function bark() {
  try {
    const i = pickBark({ last: lastBark });
    lastBark = i;
    playing?.stop();
    playing = null;
    unlockAudio();
    const ready = decoded[i];
    if (audioContext && ready) {
      const source = audioContext.createBufferSource();
      source.buffer = ready.buffer;
      const gain = audioContext.createGain();
      gain.gain.value = BARKS[i].volume;
      source.connect(gain).connect(audioContext.destination);
      source.start(0, ready.start);
      playing = { stop: () => source.stop() };
      return;
    }
    if (!barkAudio[i]) {
      barkAudio[i] = new Audio(BARKS[i].src);
      barkAudio[i].volume = BARKS[i].volume;
    }
    const audio = barkAudio[i];
    audio.currentTime = 0;
    // Refused (e.g. the browser blocks sound): the animation still plays.
    audio.play().catch(() => {});
    playing = { stop: () => audio.pause() };
  } catch {
    // No audio support: the animation still plays.
  }
}

/**
 * A layer over the whole window that never takes clicks, shown only while something plays. Over
 * the page it stays under the "Task completed · Undo" toast. With the task panel open (a modal
 * dialog) it's shown as a popover instead, in the top layer, so it's above the panel.
 */
function openStage() {
  if (!stage) {
    stage = document.createElement('div');
    stage.className = 'celebration-stage';
    stage.setAttribute('popover', 'manual');
    stage.setAttribute('aria-hidden', 'true');
    document.body.append(stage);
  }
  const inTopLayer = stage.matches(':popover-open');
  if (!inTopLayer && !stage.classList.contains('on-page')) stage.replaceChildren(defs());
  if (document.querySelector('dialog:modal')) {
    if (!inTopLayer) stage.showPopover();
    stage.classList.remove('on-page');
  } else if (!inTopLayer) {
    stage.classList.add('on-page');
  }
  return stage;
}

/** @param {Element} el @param {number} duration */
function removeLater(el, duration) {
  setTimeout(() => {
    el.remove();
    if (el === activeDog) activeDog = null;
    // Only the shared gradients left: close the layer.
    if (!stage || stage.childElementCount > 1) return;
    if (stage.matches(':popover-open')) stage.hidePopover();
    stage.classList.remove('on-page');
  }, duration);
}

/** @param {import('../celebrate.js').Celebration} kind */
function showDog(kind) {
  const duration = CELEBRATIONS[kind].duration;
  const dog = document.createElement('div');
  dog.className = `celebration-dog dog-${kind}`;
  dog.style.setProperty('--dur', `${duration}ms`);
  dog.innerHTML = `<div class="dog-ground"></div><div class="dog-move">${DOG_SVG}</div>`;
  openStage().append(dog);
  activeDog = dog;
  removeLater(dog, duration);
}

/** @param {Element} origin */
function burstBones(origin) {
  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const layer = openStage();
  const count = 7;
  for (let i = 0; i < count; i++) {
    const bone = document.createElement('div');
    bone.className = 'celebration-bone';
    bone.innerHTML = BONE_SVG;
    bone.style.left = `${x}px`;
    bone.style.top = `${y}px`;
    layer.append(bone);
    // Fanned out upwards, each with a little randomness, then falling and fading.
    const angle = ((-90 + (i - (count - 1) / 2) * 22 + (Math.random() * 14 - 7)) * Math.PI) / 180;
    const distance = 60 + Math.random() * 60;
    const dx = Math.cos(angle) * distance;
    const peak = Math.sin(angle) * distance;
    const spin = (Math.random() < 0.5 ? -1 : 1) * (180 + Math.random() * 240);
    const duration = 1100 + Math.random() * 300;
    bone.animate(
      [
        { transform: 'translate(-50%, -50%) scale(.3) rotate(0deg)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx * 0.75}px), calc(-50% + ${peak}px)) scale(1) rotate(${spin * 0.6}deg)`, opacity: 1, offset: 0.45 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${peak + 110}px)) scale(.85) rotate(${spin}deg)`, opacity: 0 },
      ],
      { duration, easing: 'cubic-bezier(.25, .7, .45, 1)', fill: 'both' },
    );
    removeLater(bone, duration);
  }
}

/** The gradients every dog uses, once per layer (ids must be unique in the page). */
function defs() {
  const holder = document.createElement('div');
  holder.innerHTML = `<svg width="0" height="0" style="position:absolute">
    <defs>
      <radialGradient id="tudu-dog-shadow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#000" stop-opacity=".45"/>
        <stop offset="65%" stop-color="#000" stop-opacity=".16"/>
        <stop offset="100%" stop-color="#000" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="tudu-dog-fur" gradientUnits="userSpaceOnUse" x1="60" y1="20" x2="380" y2="460">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="60%" stop-color="#F7F4EF"/>
        <stop offset="100%" stop-color="#EAE4DB"/>
      </linearGradient>
      <linearGradient id="tudu-dog-ear" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#F7E4E2"/>
        <stop offset="100%" stop-color="#E6C9C6"/>
      </linearGradient>
    </defs>
  </svg>`;
  return /** @type {Element} */ (holder.firstElementChild);
}

// The dog, in separate parts so each one can move: tail, legs, torso, head, ears, tongue and eyes.
// Each part turns around its own point (transform-origin in styles.css).
const DOG_SVG = `
<svg viewBox="0 0 400 470" focusable="false">
  <g class="p-shadow"><ellipse cx="245" cy="422" rx="150" ry="26" fill="url(#tudu-dog-shadow)"/></g>
  <g class="p-rig">
    <g class="p-tail">
      <path d="M152,202 C134,194 114,182 100,164 C92,154 86,142 88,135 C90,128 97,129 100,137 C107,154 124,170 146,188 Z" fill="url(#tudu-dog-fur)"/>
    </g>
    <g class="p-hb">
      <path d="M192,284 C180,312 182,340 192,356 C198,365 215,367 224,360 C231,354 226,338 220,322 C215,308 218,292 214,280 Z" fill="#DED8CE"/>
      <path d="M192,356 C190,362 195,366 201,365 C205,367 211,367 215,364 C221,365 226,362 224,356" fill="#CFC7BC"/>
    </g>
    <g class="p-hl">
      <path d="M150,208 C114,226 100,262 96,304 C93,335 88,365 70,384 C60,394 58,406 67,412 C78,418 96,417 104,409 C112,402 110,388 109,372 C108,350 116,328 128,308 C142,286 164,274 176,252 Z" fill="url(#tudu-dog-fur)"/>
      <path d="M126,232 C108,258 104,292 108,320 C114,294 128,274 152,262 Z" fill="#E6E0D6" opacity=".65"/>
      <path d="M68,405 C71,414 78,415 80,407 M82,408 C85,416 92,416 94,408 M95,405 C98,413 105,411 105,403" fill="none" stroke="#8C827A" stroke-width="2.2" stroke-linecap="round"/>
    </g>
    <g class="p-torso">
      <path d="M128,214 C144,166 196,154 244,162 C288,169 332,202 346,244 C354,268 338,302 308,314 C272,328 228,318 192,300 C166,287 136,274 126,248 C122,236 124,224 128,214 Z" fill="url(#tudu-dog-fur)"/>
      <path d="M142,258 C174,284 228,310 278,310 C306,310 326,296 334,278 C312,292 276,298 238,288 C196,277 166,258 142,258 Z" fill="#E2DBD0" opacity=".7"/>
    </g>
    <g class="p-fl">
      <path d="M204,248 C198,276 206,306 222,338 C238,370 258,402 268,426 C272,438 278,452 292,452 C308,452 320,438 320,424 C320,410 304,398 294,386 C278,366 266,338 256,308 C248,282 246,258 238,242 Z" fill="url(#tudu-dog-fur)"/>
      <circle cx="221" cy="256" r="23" fill="url(#tudu-dog-fur)"/>
      <path d="M214,274 C222,312 242,356 264,394 C252,360 236,320 226,278 Z" fill="#E5DFD5" opacity=".6"/>
      <path d="M276,436 C282,448 296,450 306,442 C314,435 316,422 308,415 C298,408 282,414 276,426 Z" fill="#E8E1D8"/>
      <circle cx="288" cy="436" r="4.5" fill="#9E948C"/>
      <circle cx="301" cy="436" r="4.5" fill="#9E948C"/>
      <circle cx="310" cy="427" r="4" fill="#9E948C"/>
      <path d="M286,444 L288,449 M299,444 L302,449" stroke="#6E655E" stroke-width="2" stroke-linecap="round"/>
    </g>
    <g class="p-fr">
      <circle cx="322" cy="236" r="15" fill="url(#tudu-dog-fur)"/>
      <path d="M322,226 C340,248 358,278 368,308 C374,326 382,340 374,354 C366,368 346,374 334,368 C324,363 324,348 334,340 C342,334 352,334 354,324 C356,312 342,288 328,266 C318,250 308,238 308,224 Z" fill="url(#tudu-dog-fur)"/>
      <path d="M332,345 C327,352 329,362 337,365 C344,368 352,364 352,356 C352,349 340,342 332,345 Z" fill="#ABA199"/>
    </g>
    <g class="p-head">
      <g class="p-ear-l">
        <path d="M254,132 C244,104 236,72 238,44 C239,31 249,26 258,34 C269,44 276,76 280,114 Z" fill="url(#tudu-dog-fur)"/>
        <path d="M252,118 C246,94 242,66 245,48 C247,40 254,42 259,52 C265,64 268,90 269,112 Z" fill="url(#tudu-dog-ear)"/>
      </g>
      <g class="p-ear-r">
        <path d="M306,118 C302,88 292,54 290,30 C289,18 299,14 308,22 C322,34 338,68 342,108 Z" fill="url(#tudu-dog-fur)"/>
        <path d="M312,106 C308,82 301,54 300,36 C300,28 307,30 314,42 C322,56 328,82 330,104 Z" fill="url(#tudu-dog-ear)"/>
      </g>
      <path d="M248,136 C254,110 282,98 312,104 C338,109 356,132 362,162 C366,182 368,200 356,216 C342,234 314,244 286,238 C260,232 240,204 242,172 C243,158 245,146 248,136 Z" fill="url(#tudu-dog-fur)"/>
      <path d="M248,176 C252,204 272,228 298,234 C278,222 264,200 262,174 Z" fill="#EAE4DB" opacity=".6"/>
      <path d="M276,198 C294,206 324,212 350,210 C356,210 358,218 350,224 C338,233 314,234 294,222 C282,215 274,204 276,198 Z" fill="#2A1E1E"/>
      <g class="p-tongue">
        <path d="M310,211 C318,211 334,213 338,220 C341,226 332,232 322,229 C314,227 308,218 310,211 Z" fill="#E87A7A"/>
        <path d="M320,215 C324,218 327,222 328,226" fill="none" stroke="#C95959" stroke-width="1.5" stroke-linecap="round"/>
      </g>
      <path d="M276,198 C295,207 324,213 352,210" fill="none" stroke="#1F1B1A" stroke-width="3" stroke-linecap="round"/>
      <path d="M332,188 C332,180 344,178 354,180 C364,182 366,192 360,200 C354,207 342,208 336,202 C332,198 332,192 332,188 Z" fill="#18181B"/>
      <ellipse cx="346" cy="184" rx="5" ry="2.2" fill="#52525B" opacity=".6"/>
      <circle cx="340" cy="193" r="2.6" fill="#09090B"/>
      <circle cx="355" cy="193" r="2.4" fill="#09090B"/>
      <g class="p-eyes">
        <ellipse cx="284" cy="154" rx="6.5" ry="5.5" fill="#1C1917"/>
        <circle cx="286" cy="152" r="1.8" fill="#FFF"/>
        <ellipse cx="345" cy="148" rx="5" ry="5.2" fill="#1C1917"/>
        <circle cx="346.5" cy="146.5" r="1.5" fill="#FFF"/>
      </g>
    </g>
  </g>
</svg>`;

// Outline drawn first and thicker, fill on top: reads as one bone shape.
const BONE_SHAPES = '<circle cx="6" cy="5" r="4.5"/><circle cx="6" cy="13" r="4.5"/><circle cx="34" cy="5" r="4.5"/><circle cx="34" cy="13" r="4.5"/><rect x="6" y="5.5" width="28" height="7" rx="2"/>';
const BONE_SVG = `<svg viewBox="-2 -2 44 22" focusable="false"><g fill="#9C6B2E" stroke="#9C6B2E" stroke-width="3.5">${BONE_SHAPES}</g><g fill="#F3DFB4">${BONE_SHAPES}</g></svg>`;
