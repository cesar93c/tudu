// The top bar with the Tasks | Notes tabs (the dog sits in the selected one), the view title: the views menu ("All tasks ▾"), Settings
// (with a dot when the data needs a folder), and the folder banner.

import { removeView } from '../model.js';
import { countTasks, viewsOf } from '../query.js';
import { listedNotes, meetingsOf } from './meeting.js';
import { folderSupported } from '../storage.js';
import { fill, h, icon } from './dom.js';
import { storageLabel, storageNeedsAttention, storageTone } from './settings-dialog.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';

/**
 * Tasks | Notes as tabs hanging from the top bar's bottom edge: each side keeps its own view, filters
 * and layout. Just the words; the dog from the logo sits in the selected tab and hops across when
 * you switch.
 * Tabs pattern: the selected tab is the one Tab reaches, ←/→ (Home/End) switch sides.
 * @param {HTMLElement} el
 */
export function renderSideSwitch(el, ctx) {
  const { store, ui } = ctx;
  const today = ctx.today();
  // Hop only when the side changed, not on every re-render (a task ticked, a note saved…).
  const hop = shownSide !== null && shownSide !== ui.side;
  shownSide = ui.side;
  const sides = /** @type {const} */ (['tasks', 'notes']);
  const go = (side) => {
    ctx.setSide(side);
    /** @type {HTMLElement | null} */ (el.querySelector('[aria-selected="true"]'))?.focus();
  };
  const onkeydown = (event) => {
    const i = sides.indexOf(ui.side);
    const next = { ArrowRight: sides[(i + 1) % 2], ArrowLeft: sides[(i + 1) % 2], Home: sides[0], End: sides[1] }[event.key];
    if (!next) return;
    event.preventDefault();
    go(next);
  };
  const tab = (side, label, total) =>
    h(
      'button',
      {
        type: 'button',
        role: 'tab',
        class: 'side-tab',
        'aria-selected': String(ui.side === side),
        tabindex: ui.side === side ? '0' : '-1',
        onclick: () => go(side),
        onkeydown,
      },
      ui.side === side &&
        h('img', { class: `tab-dog${hop ? ' hop' : ''}`, src: 'icons/brand.png', alt: '', width: '32', height: '32', style: { '--from': side === 'notes' ? '-28px' : '28px' } }),
      h('span', { class: 'side-label' }, label),
      total > 0 && h('span', { class: 'count' }, total, h('span', { class: 'visually-hidden' }, side === 'tasks' ? ' open tasks' : ' notes')),
    );
  const all = (side) => viewsOf(store.data, side)[0].config;
  fill(el,
    h(
      'div',
      { class: 'side-tabs', role: 'tablist', 'aria-label': 'Tasks or notes' },
      tab('tasks', 'Tasks', countTasks(store.data, all('tasks'), today)),
      tab('notes', 'Notes', meetingsOf(ctx).listed().length),
    ),
  );
}

/** @type {string | null} Side the tabs last showed, so the dog hops only on a real switch. */
let shownSide = null;

/** The view's name as a button that opens the list of views. @param {HTMLElement} el */
export function renderViewTitle(el, ctx) {
  const name = ctx.activeView().name;
  fill(el,
    h(
      'button',
      {
        type: 'button',
        class: 'view-picker',
        ...menuButtonAttrs('views'),
        'aria-label': `${name}. Change view`,
        onclick: (event) => openViews(event.currentTarget, ctx),
      },
      h('span', { class: 'view-name' }, name),
      icon('chevron', 18),
    ),
  );
}

/** Built-in view, then "My views", each with its count; saved views can be deleted. */
function openViews(anchor, ctx) {
  const { store, ui } = ctx;
  const today = ctx.today();
  const notes = ui.side === 'notes';
  // Notes: a meeting counts once, and Filters › Type applies (see meeting.js).
  const count = (config) => countTasks(store.data, config, today, notes ? listedNotes(ctx, config) : store.data.tasks);
  const [builtin, ...saved] = viewsOf(store.data, ui.side);
  const pick = (id) => {
    closePopover();
    ctx.selectView(id);
    /** @type {HTMLElement | null} */ (document.querySelector('#view-title .view-picker'))?.focus();
  };

  const row = (view, iconName, removable) =>
    h(
      'li',
      { class: 'nav-item' },
      h(
        'button',
        { type: 'button', class: 'nav-link', 'aria-current': ui.viewId === view.id ? 'page' : null, onclick: () => pick(view.id) },
        icon(iconName, 16),
        h('span', { class: 'nav-label' }, view.name),
        h('span', { class: 'count' }, count(view.config) || ''),
      ),
      removable &&
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn nav-remove',
            'aria-label': `Delete view ${view.name}`,
            onclick: () => {
              if (!confirm(`Delete the view “${view.name}”? Your ${notes ? 'notes' : 'tasks'} are not affected.`)) return;
              store.update((data) => removeView(data, view.id));
              if (ui.viewId === view.id) ctx.selectView(builtin.id);
              closePopover();
              /** @type {HTMLElement | null} */ (document.querySelector('#view-title .view-picker'))?.focus();
            },
          },
          icon('x', 14),
        ),
    );

  openPopover(anchor, 'views', [
    h(
      'nav',
      { class: 'views-menu', 'aria-label': notes ? 'Note views' : 'Task views' },
      h('ul', { class: 'nav' }, row(builtin, builtin.icon, false)),
      h('p', { class: 'popover-title views-heading' }, 'My views'),
      saved.length
        ? h('ul', { class: 'nav' }, saved.map((v) => row(v, 'view', true)))
        : h('p', { class: 'muted small popover-note' }, 'Set filters, grouping or layout, then “Save view”.'),
    ),
  ]);
  /** @type {HTMLElement | null} */ (document.querySelector('#popover .nav-link[aria-current="page"]'))?.focus();
}

// ---- Top bar actions: Settings ----------------------------------------------------------

/**
 * Settings. When the data isn't safe in a folder (only in this browser, the folder needs a click,
 * or saving failed) a dot on it asks for attention, and Settings opens on Storage & backup.
 * Built once, then updated in place so focus stays put while saving.
 * @param {HTMLElement} el
 */
export function renderAppbarActions(el, ctx) {
  const { store } = ctx;
  if (!el.firstChild) {
    fill(el,
      h(
        'button',
        { type: 'button', class: 'icon-btn appbar-btn settings-btn', onclick: () => ctx.openSettings(storageNeedsAttention(store) ? 'storage' : 'fields') },
        icon('settings', 19),
        h('span', { class: 'attention-dot', 'aria-hidden': 'true' }),
      ),
    );
  }
  const settings = /** @type {HTMLElement} */ (el.querySelector('.settings-btn'));
  const attention = storageNeedsAttention(store);
  const label = attention ? `Settings: ${storageLabel(store)}` : 'Settings';
  settings.setAttribute('aria-label', label);
  settings.setAttribute('data-tip', label);
  /** @type {HTMLElement} */ (settings.querySelector('.attention-dot')).className = `attention-dot${attention ? ` status-${storageTone(store)}` : ''}`;
}

// ---- Banner -----------------------------------------------------------------

/** Top-of-page prompt to connect a folder, shown until the data is safely in one. */
export function renderBanner(el, ctx) {
  const { store } = ctx;
  if (store.status === 'needs-permission') {
    return fill(el,
      h(
        'div',
        { class: 'banner' },
        h('p', null, h('strong', null, 'Reconnect your folder. '), `Your browser needs one click to keep saving to “${store.folderName}”.`),
        h('button', { type: 'button', class: 'btn primary', onclick: () => store.reconnect() }, 'Reconnect'),
      ),
    );
  }
  if (store.status === 'error') {
    return fill(el,
      h(
        'div',
        { class: 'banner banner-error', role: 'alert' },
        h('p', null, h('strong', null, 'Couldn’t save to your folder. '), store.errorMessage, ' Your changes are kept in this browser for now.'),
        h('button', { type: 'button', class: 'btn', onclick: () => store.chooseFolder() }, 'Choose folder'),
      ),
    );
  }
  if (store.status === 'local' && !isDismissed(FOLDER_TIP)) {
    const dismiss = () => {
      dismissForGood(FOLDER_TIP);
      el.replaceChildren();
      ctx.toast(folderSupported ? 'You can choose a folder anytime in Settings.' : 'Use Export in Settings to back up your tasks.');
    };
    return fill(el,
      h(
        'div',
        // A suggestion, not a problem: focus mode (styles.css) leaves it out while a note is open.
        { class: 'banner banner-tip' },
        folderSupported
          ? h('p', null, h('strong', null, 'Keep your tasks and notes safe. '), 'Pick a folder on your Mac (e.g. Documents/Todos): tasks save there as todos.json, notes as Markdown files in notes/.')
          : h('p', null, 'This browser can’t save to a folder. Tasks and notes are kept in the browser; use ', h('strong', null, 'Export'), ' in Settings for backups, or open the app in Chrome, Edge, Arc or Brave.'),
        h(
          'div',
          { class: 'banner-actions' },
          h('button', { type: 'button', class: 'btn ghost', onclick: dismiss }, 'Dismiss'),
          folderSupported && h('button', { type: 'button', class: 'btn primary', onclick: () => store.chooseFolder() }, icon('folder', 16), 'Choose folder'),
        ),
      ),
    );
  }
  el.replaceChildren();
}

// Dismissed tips are remembered in this browser (a per-browser preference, not task data).
const FOLDER_TIP = 'simple-todo:dismissed:folder-tip';

/** @param {string} key */
function isDismissed(key) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/** @param {string} key */
function dismissForGood(key) {
  try {
    localStorage.setItem(key, '1');
  } catch {
    // Storage blocked: the tip just comes back next time.
  }
}
