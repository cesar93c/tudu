// Tiny DOM helpers so UI code stays declarative without a framework.
import { splitLinks } from '../links.js';

/** True on a touch screen without hover (phones, tablets): wording says "tap", not keys or clicks. */
export const isTouch = () => typeof matchMedia === 'function' && matchMedia('(hover: none)').matches;

/**
 * True for a click on a modal dialog's dimmed backdrop. A click on empty space inside the dialog
 * also targets the dialog itself, so the position decides: on a phone, where the panel fills the
 * screen, there's no backdrop and a tap on a blank spot no longer closes it.
 * @param {MouseEvent} event @param {HTMLDialogElement} dialog
 */
export function clickedBackdrop(event, dialog) {
  if (event.target !== dialog) return false;
  const r = dialog.getBoundingClientRect();
  return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
}

/**
 * Creates an element. Attributes starting with "on" become event listeners;
 * `class`, `dataset`, `style` and boolean attributes are handled.
 * @param {string} tag
 * @param {Record<string, any> | null} [attrs]
 * @param {...(Node | string | number | false | null | undefined | Array<any>)} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key === 'style' && typeof value === 'object') {
      // setProperty also handles CSS custom properties like "--chip".
      for (const [prop, v] of Object.entries(value)) el.style.setProperty(prop, v);
    }
    else if (key === 'value' || key === 'checked' || key === 'selected') el[key] = value;
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  append(el, children);
  return el;
}

/**
 * Replaces an element's children, skipping false/null/undefined (unlike replaceChildren,
 * which would print them as text). @param {Element} el @param {...any} children
 */
export function fill(el, ...children) {
  el.replaceChildren();
  append(el, children);
}

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

/**
 * Text with its web addresses as links that open in a new tab. The click stays on the link, so a
 * row or card that opens on click doesn't open too. @param {string} text
 */
export function linkText(text) {
  return splitLinks(text).map((part) =>
    'href' in part
      ? h('a', { class: 'text-link', href: part.href, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => e.stopPropagation() }, part.text)
      : part.text,
  );
}

const ICONS = {
  inbox: 'M4 13h4l1.5 2.5h5L16 13h4M5.5 5h13L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5z',
  today: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M12 14h.01',
  week: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h8M8 17h5',
  alert: 'M12 8v5M12 16h.01M12 3l9.5 17h-19z',
  view: 'M4 5h16M4 12h16M4 19h10',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  filter: 'M4 6h16M7 12h10M10 18h4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  chevron: 'M6 9l6 6 6-6',
  chevronUp: 'M6 15l6-6 6 6',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  board: 'M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z',
  group: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  check: 'M5 12l5 5 9-10',
  sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  monitor: 'M4 5h16v11H4zM9 20h6M12 16v4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  paw: 'M2.7 10a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0zM6.7 5.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0zM13.7 5.5a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0zM17.7 10a1.8 1.8 0 1 0 3.6 0 1.8 1.8 0 1 0-3.6 0zM12 12.5c-2.8 0-5.5 3.3-5.5 5.6 0 1.4 1.1 2.2 2.4 2.2 1.2 0 1.9-.6 3.1-.6s1.9.6 3.1.6c1.3 0 2.4-.8 2.4-2.2 0-2.3-2.7-5.6-5.5-5.6z',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  subtasks: 'M6 4v10a2 2 0 0 0 2 2h10M14 12l4 4-4 4',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 20V9M7 14l5-5 5 5M5 4h14',
  note: 'M5 5h14M5 10h14M5 15h9',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  shortcut: 'M13 2L4 14h7l-1 8 9-12h-7zM18 3v4M16 5h4',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  pin: 'M9 3h6l-1 7 4 4H6l4-4zM12 14v7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15 9h.01',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  bullet: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  numbered: 'M10 6h10M10 12h10M10 18h10M4 4.5h1.5v4M4 8.5h3M4 14.5c.5-1 3-1 3 .5S4 17 4 19.5h3',
  checklist: 'M4 5h4v4H4zM4 15h4v4H4zM5 17l1 1 2-2.5M12 7h8M12 17h8',
  quote: 'M5 10h4v6H5zM5 10c0-3 1-5 4-6M14 10h4v6h-4zM14 10c0-3 1-5 4-6',
  dashed: 'M9 6h11M9 12h11M9 18h11M3.5 6h3M3.5 12h3M3.5 18h3',
  indent: 'M10 6h10M10 12h10M10 18h10M3 8.5l3 3.5-3 3.5',
  outdent: 'M10 6h10M10 12h10M10 18h10M6 8.5l-3 3.5 3 3.5',
  table: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 10v9M15 10v9',
  popout: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7',
  totask: 'M4 12l4 4 8-9M14 17h6M17 14l3 3-3 3',
};

/** Inline SVG icon (decorative: hidden from screen readers). @param {keyof typeof ICONS} name */
export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name] ?? '');
  svg.append(path);
  return svg;
}
