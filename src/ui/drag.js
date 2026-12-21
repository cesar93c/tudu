// Drag to reorder tasks, built on pointer events (mouse, pen and touch) instead of the native
// HTML drag API, so it can show a lifted card, open a live gap that other tasks animate around,
// auto-scroll under the fixed header, and be cancelled with Esc.
// Keyboard: on a task's ⋮⋮ handle, ↑/↓ move it, ←/→ move it to the previous/next group.
// Touch: from the handle right away, or press and hold anywhere on the task (the handle is hidden
// in a phone's list), so a plain swipe still scrolls.

import { applyMove, valueForGroup } from '../query.js';

export const START_DISTANCE = 6; // px the pointer must move before a press becomes a drag
const LONG_PRESS = 450; // ms a touch must stay still on a task to pick it up
const EDGE = 64; // px from an edge where auto-scroll kicks in
const MAX_SCROLL_SPEED = 18; // px per frame
export const ANIMATION = { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };

/** Elements a press shouldn't start a drag from (they have their own click behavior). */
const NO_DRAG = 'button:not(.task-title):not(.drag-handle), input, textarea, select, a, .subtasks';

/**
 * @param {HTMLElement} root the #tasks container (it persists across renders)
 */
export function setupDrag(root, ctx) {
  /** Pending press, before it has moved far enough to count as a drag. */
  let press = null;
  /** Active drag state. */
  let drag = null;

  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    const target = /** @type {HTMLElement} */ (event.target);
    const li = /** @type {HTMLElement | null} */ (target.closest('.task'));
    if (!li || !root.contains(li)) return;
    const onHandle = Boolean(target.closest('.drag-handle'));
    if (!onHandle && target.closest(NO_DRAG)) return;
    press = { li, x: event.clientX, y: event.clientY, pointerId: event.pointerId, timer: 0 };
    // Touch off the handle: only a press held still picks the task up, so swiping still scrolls.
    if (event.pointerType === 'touch' && !onHandle) {
      const p = press;
      p.timer = window.setTimeout(() => {
        if (press !== p || drag) return;
        press = null;
        navigator.vibrate?.(10);
        start(p, { clientX: p.x, clientY: p.y });
      }, LONG_PRESS);
    }
  });

  // Once a long press has picked a task up, moving the finger drags it instead of scrolling.
  root.addEventListener('touchmove', (event) => drag && event.cancelable && event.preventDefault(), { passive: false });
  // …and Android doesn't open its long-press menu over it.
  root.addEventListener('contextmenu', (event) => (drag || press?.timer) && event.preventDefault());

  const clearPress = () => {
    if (press?.timer) clearTimeout(press.timer);
    press = null;
  };

  window.addEventListener('pointermove', (event) => {
    if (press && event.pointerId === press.pointerId && !drag) {
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_DISTANCE) return;
      // A touch waiting for its long press moved first: it's a scroll or a swipe, not a drag.
      if (press.timer) return clearPress();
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
    clearPress();
    if (drag && event.pointerId === drag.pointerId) finish(true);
  });
  window.addEventListener('pointercancel', () => {
    clearPress();
    if (drag) finish(false);
  });
  window.addEventListener('keydown', (event) => {
    if (drag && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    }
  }, true);

  // ---- Keyboard moves on the ⋮⋮ handle ----------------------------------------
  root.addEventListener('keydown', (event) => {
    const handle = /** @type {HTMLElement} */ (event.target).closest?.('.drag-handle');
    if (!handle || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    keyboardMove(/** @type {HTMLElement} */ (handle.closest('.task')), event.key);
  });

  // ---- Pointer drag -------------------------------------------------------------

  function start(p, event) {
    const { li } = p;
    const rect = li.getBoundingClientRect();
    const group = /** @type {HTMLElement} */ (li.closest('[data-group]'));
    const ghost = /** @type {HTMLElement} */ (li.cloneNode(true));
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('id');
    ghost.setAttribute('aria-hidden', 'true');
    Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    document.body.append(ghost);

    li.classList.add('drag-placeholder');
    document.body.classList.add('is-dragging');
    // A drag ends with a click on whatever is under the pointer; swallow it.
    window.addEventListener('click', swallowClick, { capture: true, once: true });

    drag = {
      li,
      ghost,
      pointerId: p.pointerId,
      taskId: li.dataset.id,
      fromKey: group?.dataset.group ?? 'all',
      origin: { parent: li.parentElement, next: li.nextElementSibling },
      startRect: rect,
      grabX: p.x - rect.left,
      grabY: p.y - rect.top,
      x: event.clientX,
      y: event.clientY,
      raf: requestAnimationFrame(autoScroll),
    };
    moveGhost();
  }

  function moveGhost() {
    const { ghost, startRect, x, y, grabX, grabY } = drag;
    ghost.style.transform = `translate(${x - grabX - startRect.left}px, ${y - grabY - startRect.top}px) rotate(1.2deg) scale(1.02)`;
  }

  /** Moves the gap to where the task would land under the pointer. */
  function updateTarget() {
    const { li, x, y } = drag;
    const under = document.elementFromPoint(x, y);
    const group = /** @type {HTMLElement | null} */ (under?.closest('[data-group]'));
    if (!group || !root.contains(group)) return;
    const list = group.querySelector(':scope > .task-list');
    if (!list) return;
    // Groups that can't take a value (like "Overdue") only accept reordering inside themselves.
    const toKey = group.dataset.group;
    if (toKey !== drag.fromKey && !valueForGroup(ctx.store.data, ctx.ui.config.groupBy, toKey, ctx.today())) return;

    const items = [...list.children].filter((el) => el !== li && el.classList.contains('task'));
    const next = items.find((el) => {
      const r = el.getBoundingClientRect();
      return y < r.top + r.height / 2;
    }) ?? null;
    if (li.parentElement === list && li.nextElementSibling === next) return;
    animateLayout(() => list.insertBefore(li, next));
  }

  /** FLIP: let tasks glide to their new positions instead of jumping. */
  function animateLayout(mutate) {
    const items = [...root.querySelectorAll('.task')];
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

  /** Scrolls while the pointer is near an edge, and moves the gap along. */
  function autoScroll() {
    if (!drag) return;
    if (scrollNearEdges(root, drag.x, drag.y)) updateTarget();
    drag.raf = requestAnimationFrame(autoScroll);
  }

  /** Drops (commit) or cancels: the card glides into the gap, then the data updates. */
  function finish(commit) {
    const d = drag;
    drag = null;
    cancelAnimationFrame(d.raf);
    if (!commit) {
      // Put the gap back where the task started.
      animateLayout(() => d.origin.parent.insertBefore(d.li, d.origin.next));
    }
    const target = d.li.getBoundingClientRect();
    d.ghost.style.transition = `transform ${ANIMATION.duration}ms ${ANIMATION.easing}`;
    d.ghost.style.transform = `translate(${target.left - d.startRect.left}px, ${target.top - d.startRect.top}px)`;

    const toKey = /** @type {HTMLElement | null} */ (d.li.closest('[data-group]'))?.dataset.group ?? d.fromKey;
    const next = /** @type {HTMLElement | null} */ (d.li.nextElementSibling);
    const beforeId = next?.classList.contains('task') ? (next.dataset.id ?? null) : null;
    const moved = commit && !(d.li.parentElement === d.origin.parent && d.li.nextElementSibling === d.origin.next);

    setTimeout(() => {
      d.ghost.remove();
      d.li.classList.remove('drag-placeholder');
      document.body.classList.remove('is-dragging');
      // If no click followed (e.g. pointer released outside the window), stop swallowing.
      setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0);
      if (moved) move(d.taskId, d.fromKey, toKey, beforeId);
    }, ANIMATION.duration);
  }

  // ---- Shared ----------------------------------------------------------------------

  function move(taskId, fromKey, toKey, beforeId) {
    let ok = false;
    ctx.store.update((data) => {
      ok = applyMove(data, ctx.ui.config, ctx.today(), { taskId, fromKey, toKey, beforeId });
    });
    return ok;
  }

  function keyboardMove(li, key) {
    const group = /** @type {HTMLElement} */ (li.closest('[data-group]'));
    const groups = [...root.querySelectorAll('[data-group]')];
    const index = groups.indexOf(group);
    const items = (g) => [...g.querySelectorAll(':scope > .task-list > .task')];
    const siblings = items(group);
    const position = siblings.indexOf(li);
    const fromKey = group.dataset.group;
    const taskId = li.dataset.id;
    let toGroup = group;
    let beforeId = null;

    if (key === 'ArrowUp') {
      if (position > 0) beforeId = siblings[position - 1].dataset.id;
      else toGroup = groups[index - 1]; // end of the previous group
    } else if (key === 'ArrowDown') {
      if (position < siblings.length - 1) beforeId = siblings[position + 2]?.dataset.id ?? null;
      else {
        toGroup = groups[index + 1];
        beforeId = toGroup ? (items(toGroup)[0]?.dataset.id ?? null) : null;
      }
    } else {
      toGroup = groups[index + (key === 'ArrowLeft' ? -1 : 1)];
      beforeId = toGroup ? (items(toGroup)[position]?.dataset.id ?? null) : null;
    }
    if (!toGroup) return announce('Can’t move further');
    const toKey = toGroup.dataset.group;
    if (!move(taskId, fromKey, toKey, beforeId)) return announce('Can’t move there');

    // The list re-rendered: find the task in its new place, keep focus on its handle, and say where it is.
    const moved = root.querySelector(`[data-group="${CSS.escape(toKey)}"] .task[data-id="${CSS.escape(taskId)}"]`);
    /** @type {HTMLElement | null} */ (moved?.querySelector('.drag-handle'))?.focus();
    if (moved) {
      const newGroup = /** @type {HTMLElement} */ (moved.closest('[data-group]'));
      const all = items(newGroup);
      const label = newGroup.getAttribute('aria-label');
      announce(`Position ${all.indexOf(moved) + 1} of ${all.length}${label ? ` in ${label}` : ''}`);
    }
  }
}

/**
 * Scrolls the task area (and the board sideways) when a drag is near an edge, a step per frame.
 * Shared with group-drag.js. @param {HTMLElement} root @param {number} x @param {number} y
 * @returns {boolean} true if it scrolled
 */
export function scrollNearEdges(root, x, y) {
  const scroller = taskScroller();
  const inner = scroller !== document.scrollingElement;
  const area = inner ? scroller.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
  // The fixed header covers the top of the scroll area, so the "top edge" is its bottom.
  const header = inner ? document.getElementById('main-top')?.getBoundingClientRect() : null;
  const top = Math.max(area.top, header?.bottom ?? area.top);
  const speed = (distance) => Math.min(MAX_SCROLL_SPEED, Math.ceil(distance / 3));
  let scrolled = false;

  if (y < top + EDGE && scroller.scrollTop > 0) {
    scroller.scrollTop -= speed(top + EDGE - y);
    scrolled = true;
  } else if (y > area.bottom - EDGE) {
    scroller.scrollTop += speed(y - (area.bottom - EDGE));
    scrolled = true;
  }
  const board = root.classList.contains('board') ? root : null;
  if (board) {
    const r = board.getBoundingClientRect();
    if (x < r.left + EDGE) board.scrollLeft -= speed(r.left + EDGE - x);
    else if (x > r.right - EDGE) board.scrollLeft += speed(x - (r.right - EDGE));
    scrolled ||= x < r.left + EDGE || x > r.right - EDGE;
  }
  return scrolled;
}

/** What scrolls the task area: .main on a wide window, the whole page on a phone. */
export function taskScroller() {
  const main = /** @type {HTMLElement} */ (document.querySelector('.main'));
  return main.scrollHeight > main.clientHeight ? main : /** @type {HTMLElement} */ (document.scrollingElement);
}

export function swallowClick(event) {
  event.preventDefault();
  event.stopPropagation();
}

/** Screen-reader announcement. @param {string} message */
export function announce(message) {
  const el = document.getElementById('sr-status');
  if (el) el.textContent = message;
}
