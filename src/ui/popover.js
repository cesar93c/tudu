// The one shared popover (#popover) used for menus: filters, Sort, Group by, Save view, shortcut icons.
// Each button that opens it has a key, so clicking the same button again closes it (a toggle),
// and its aria-expanded stays right even when the UI re-renders.

import { fill } from './dom.js';

const popover = () => /** @type {HTMLElement} */ (document.getElementById('popover'));

export function closePopover() {
  const el = popover();
  if (el.matches(':popover-open')) el.hidePopover();
  park(el);
}

/** Moves the popover back to <body>, so re-rendering a dialog it was hosted in can't remove it. */
function park(el) {
  if (el.parentElement !== document.body) document.body.append(el);
}

let openKey = '';
let lastClosed = { key: '', at: 0 };
let listening = false;

/** Attributes for a button that opens a popover menu. @param {string} key */
export function menuButtonAttrs(key) {
  return { 'aria-haspopup': 'true', 'aria-expanded': String(openKey === key), dataset: { popover: key } };
}

function setExpanded(key, open) {
  document.querySelectorAll(`[data-popover="${CSS.escape(key)}"]`).forEach((b) => b.setAttribute('aria-expanded', String(open)));
}

/**
 * Opens the shared popover under an anchor, or closes it if this anchor's popover is already open.
 * @param {HTMLElement} anchor @param {string} key @param {Array<Node | null | false>} children
 */
export function openPopover(anchor, key, children, align = 'left') {
  const el = popover();
  if (!listening) {
    listening = true;
    // beforetoggle fires synchronously (toggle is queued), so state never lags behind.
    el.addEventListener('beforetoggle', (event) => {
      if (/** @type {ToggleEvent} */ (event).newState !== 'closed') return;
      lastClosed = { key: openKey, at: performance.now() };
      setExpanded(openKey, false);
      openKey = '';
    });
    // A tap on the dimmed page above a sheet only closes the sheet: it shouldn't also land on
    // what's underneath (focusing a text box there would bring up the phone's keyboard).
    // (The dimmed area doesn't take the tap itself: it goes to whatever is under it.)
    document.addEventListener('pointerdown', (event) => {
      if (!el.classList.contains('sheet') || !el.matches(':popover-open') || el.contains(/** @type {Node} */ (event.target))) return;
      event.preventDefault();
      window.addEventListener('click', swallowClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 500);
      el.hidePopover();
    }, true);
    // Menus move with the arrow keys too (Tab still works): ↑↓ wrap around, Home/End jump to the ends.
    el.addEventListener('keydown', (event) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const current = /** @type {HTMLElement} */ (event.target).closest?.('[role^="menuitem"]');
      if (!current) return; // a text box or checkbox in the popover keeps its own keys
      const items = /** @type {HTMLElement[]} */ ([...el.querySelectorAll('[role^="menuitem"]')]).filter(
        (item) => !(/** @type {HTMLButtonElement} */ (item).disabled) && item.getClientRects().length,
      );
      const at = items.indexOf(/** @type {HTMLElement} */ (current));
      const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    });
    // After it has closed (toggle fires asynchronously), return it to <body>.
    el.addEventListener('toggle', (event) => {
      if (/** @type {ToggleEvent} */ (event).newState === 'closed') park(el);
    });
  }
  // Clicking the open popover's own button: the browser's light dismiss already closed it on
  // pointerdown (or, with the keyboard, it's still open). Either way, this click means "close".
  if (openKey === key && el.matches(':popover-open')) return el.hidePopover();
  if (lastClosed.key === key && performance.now() - lastClosed.at < 400) {
    lastClosed = { key: '', at: 0 };
    return;
  }

  if (el.matches(':popover-open')) el.hidePopover();
  // On a phone the menu is a sheet along the bottom edge (styles: .popover.sheet), within reach
  // of a thumb and wide enough to tap; elsewhere it hangs from its button.
  const sheet = matchMedia('(max-width: 640px)').matches;
  el.classList.toggle('sheet', sheet);
  // A modal dialog makes everything outside it inert, so the popover has to live inside the open
  // dialog while one is shown (e.g. Fields & tags), and back in <body> otherwise.
  const host = document.querySelector('dialog[open]:modal') ?? document.body;
  if (el.parentElement !== host) host.append(el);
  fill(el, ...children);
  el.showPopover();
  openKey = key;
  setExpanded(key, true);
  if (sheet) {
    el.style.top = el.style.left = '';
    liftAboveKeyboard(el);
  } else {
    el.style.bottom = '';
    place(el, anchor, align);
  }
  // A sheet doesn't focus a text box by itself: the phone's keyboard would cover half the screen
  // before you've picked anything. Tapping the box still opens it.
  const first = sheet ? 'button[aria-checked="true"], button, input[type="checkbox"]' : 'input, button[aria-checked="true"], button';
  /** @type {HTMLElement | null} */ (el.querySelector(first))?.focus();
}

/** @param {Event} event */
function swallowClick(event) {
  event.preventDefault();
  event.stopPropagation();
}

let lifting = false;
/**
 * Keeps a sheet above the on-screen keyboard: iOS lays it over the page without resizing it, so a
 * sheet pinned to the bottom would end up behind the keyboard while you type in it.
 */
function liftAboveKeyboard(el) {
  const vv = window.visualViewport;
  if (!vv) return;
  const lift = () => {
    el.style.bottom = el.classList.contains('sheet') ? `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px` : '';
  };
  lift();
  if (lifting) return;
  lifting = true;
  vv.addEventListener('resize', lift);
  vv.addEventListener('scroll', lift);
}

/** Puts the popover under its button, or above it when there isn't room below. */
function place(el, anchor, align) {
  const rect = anchor.getBoundingClientRect();
  const width = el.offsetWidth;
  const left = align === 'right' ? rect.right - width : rect.left;
  // Open below the button, or above it when there isn't room below.
  const height = el.offsetHeight;
  const below = rect.bottom + 6;
  const above = rect.top - 6 - height;
  const top = below + height <= window.innerHeight - 8 || above < 8 ? below : above;
  el.style.top = `${Math.max(8, top)}px`;
  el.style.left = `${Math.max(8, Math.min(left, window.innerWidth - width - 8))}px`;
}
