// Drag a group (a list section or a board column) by the ⋮⋮ handle in its header to change the
// order of the groups. The order belongs to the field, so it holds everywhere (see moveGroup and
// docs/specs/group-order.md). Works for tasks and notes, mouse, pen and touch.
// While dragging in the list, every group folds to its header so long groups don't get in the way.
// Keyboard: on the handle, ↑/← move the group one place back, ↓/→ one place forward.

import { moveGroup } from '../query.js';
import { h, icon } from './dom.js';
import { ANIMATION, START_DISTANCE, announce, scrollNearEdges, swallowClick, taskScroller } from './drag.js';

const KEYS = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

/** The ⋮⋮ handle for a group's header. @param {{ label: string }} group */
export function groupHandle(group, board) {
  return h(
    'button',
    {
      type: 'button',
      class: 'group-handle',
      'aria-label': `Move the group “${group.label}”. Use arrow keys to change its place.`,
      'data-tip': board ? 'Drag to move column' : 'Drag to move group',
    },
    icon('grip', 16),
  );
}

/** @param {HTMLElement} root the #tasks container (it persists across renders) */
export function setupGroupDrag(root, ctx) {
  let press = null;
  let drag = null;

  /** The group sections currently shown, in order. */
  const sections = () => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(':scope > [data-group]')]);
  const isBoard = () => root.classList.contains('board');

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    const handle = /** @type {HTMLElement} */ (event.target).closest?.('.group-handle');
    const section = /** @type {HTMLElement | null} */ (handle?.closest('[data-group]') ?? null);
    if (!handle || !section || !root.contains(section)) return;
    press = { section, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
  });

  window.addEventListener('pointermove', (event) => {
    if (press && event.pointerId === press.pointerId && !drag) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_DISTANCE) return;
      start(press, event);
      press = null;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    drag.x = event.clientX;
    drag.y = event.clientY;
    moveGhost();
    updateTarget();
  });
  window.addEventListener('pointerup', (event) => {
    press = null;
    if (drag && event.pointerId === drag.pointerId) finish(true);
  });
  window.addEventListener('pointercancel', () => {
    press = null;
    if (drag) finish(false);
  });
  window.addEventListener('keydown', (event) => {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  }, true);
  // A drag from the handle moves the group instead of scrolling the page.
  root.addEventListener('touchmove', (event) => drag && event.cancelable && event.preventDefault(), { passive: false });

  root.addEventListener('keydown', (event) => {
    const handle = /** @type {HTMLElement} */ (event.target).closest?.('.group-handle');
    if (!handle || !(event.key in KEYS) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    keyboardMove(/** @type {HTMLElement} */ (handle.closest('[data-group]')), KEYS[event.key]);
  });

  // ---- Pointer drag -------------------------------------------------------------

  function start(p, event) {
    const { section } = p;
    const board = isBoard();
    // Where the pointer holds the header, measured before the list folds.
    const held = section.getBoundingClientRect();
    // Fold the list to its headers, keeping the grabbed header under the pointer when it can scroll.
    if (!board) {
      document.body.classList.add('is-dragging-group');
      taskScroller().scrollTop += section.getBoundingClientRect().top - held.top;
    }
    const rect = section.getBoundingClientRect();
    const ghost = /** @type {HTMLElement} */ (section.cloneNode(true));
    ghost.classList.add('drag-ghost', 'group-ghost');
    ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    document.body.append(ghost);
    section.classList.add('group-placeholder');
    document.body.classList.add('is-dragging');
    window.addEventListener('click', swallowClick, { capture: true, once: true });

    drag = {
      section,
      ghost,
      board,
      pointerId: p.pointerId,
      origin: section.nextElementSibling,
      startRect: rect,
      grabX: p.x - held.left,
      grabY: p.y - held.top,
      // How far the folded list moved the header from under the pointer (when it couldn't scroll
      // enough): the drag then works relative to where the header is, so picking a group up
      // doesn't move it.
      shift: rect.top - held.top,
      x: event.clientX,
      y: event.clientY,
      raf: requestAnimationFrame(autoScroll),
    };
    moveGhost();
  }

  function moveGhost() {
    const { ghost, startRect, x, y, grabX, grabY, shift } = drag;
    ghost.style.transform = `translate(${x - grabX - startRect.left}px, ${y + shift - grabY - startRect.top}px) rotate(${drag.board ? 1.2 : 0.4}deg)`;
  }

  /** Moves the gap to where the group would land: before the first group past the pointer. */
  function updateTarget() {
    const { section, board, x } = drag;
    const y = drag.y + drag.shift;
    const others = sections().filter((el) => el !== section);
    const next = others.find((el) => {
      const r = el.getBoundingClientRect();
      return board ? x < r.left + r.width / 2 : y < r.top + r.height / 2;
    }) ?? null;
    if (next) {
      if (section.nextElementSibling !== next) animateLayout(() => root.insertBefore(section, next));
      return;
    }
    const last = others.at(-1);
    if (last && last.nextElementSibling !== section) animateLayout(() => last.after(section));
  }

  function animateLayout(mutate) {
    const items = sections();
    const before = new Map(items.map((el) => [el, el.getBoundingClientRect()]));
    mutate();
    for (const el of items) {
      const a = before.get(el);
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left;
      const dy = a.top - b.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], ANIMATION);
    }
  }

  function autoScroll() {
    if (!drag) return;
    if (scrollNearEdges(root, drag.x, drag.y)) updateTarget();
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function finish(commit) {
    const d = drag;
    drag = null;
    cancelAnimationFrame(d.raf);
    if (!commit) animateLayout(() => root.insertBefore(d.section, d.origin));
    const moved = commit && d.section.nextElementSibling !== d.origin;
    const target = d.section.getBoundingClientRect();
    d.ghost.style.transition = `transform ${ANIMATION.duration}ms ${ANIMATION.easing}`;
    d.ghost.style.transform = `translate(${target.left - d.startRect.left}px, ${target.top - d.startRect.top}px)`;

    setTimeout(() => {
      d.ghost.remove();
      d.section.classList.remove('group-placeholder');
      document.body.classList.remove('is-dragging');
      // Unfold the list, keeping the dropped header where it is on screen.
      if (!d.board) {
        const scroller = taskScroller();
        const before = d.section.getBoundingClientRect().top;
        document.body.classList.remove('is-dragging-group');
        scroller.scrollTop += d.section.getBoundingClientRect().top - before;
      }
      setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0);
      if (moved) {
        const next = /** @type {HTMLElement | null} */ (d.section.nextElementSibling);
        const prev = /** @type {HTMLElement | null} */ (d.section.previousElementSibling);
        if (next?.dataset.group !== undefined) move(d.section.dataset.group, next.dataset.group, false);
        else if (prev?.dataset.group !== undefined) move(d.section.dataset.group, prev.dataset.group, true);
      }
    }, ANIMATION.duration);
  }

  // ---- Shared ----------------------------------------------------------------------

  /** @param {string | undefined} key @param {string | undefined} target @param {boolean} after */
  function move(key, target, after) {
    if (key === undefined || target === undefined) return false;
    let ok = false;
    ctx.store.update((data) => {
      ok = moveGroup(data, ctx.ui.config.groupBy, key, target, after);
    });
    return ok;
  }

  /** @param {HTMLElement} section @param {number} step -1 back, 1 forward */
  function keyboardMove(section, step) {
    const all = sections();
    const index = all.indexOf(section);
    const neighbor = all[index + step];
    const key = section.dataset.group;
    if (!neighbor || !move(key, neighbor.dataset.group, step > 0)) return announce('Can’t move further');
    // The view re-rendered: keep focus on the group's handle and say where it is.
    const now = sections();
    const moved = now.find((el) => el.dataset.group === key);
    /** @type {HTMLElement | null | undefined} */ (moved?.querySelector('.group-handle'))?.focus();
    if (moved) announce(`Position ${now.indexOf(moved) + 1} of ${now.length}`);
  }
}
