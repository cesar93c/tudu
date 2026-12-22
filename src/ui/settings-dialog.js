// Settings: one dialog for everything occasional, in tabs. Fields & tags (where it opens, unless
// the data needs a folder: then Storage & backup), Storage & backup (folder, Export/Import),
// MCP Connector (connecting an AI app), Notes (focus mode), Celebrations and About (the signature).

import { exportFile, folderSupported, importFile } from '../storage.js';
import { celebrate, celebrationOn, setCelebration } from './celebrate.js';
import { clickedBackdrop, fill, h, icon } from './dom.js';
import { focusMode, setFocusModeOn } from './focus-mode.js';
import { renderFieldsPane } from './settings-fields.js';
import { mcpPaneKey, renderMcpPane } from './settings-mcp.js';
import { getTheme, setTheme } from './theme.js';

/** @typedef {'fields' | 'storage' | 'ai' | 'notes' | 'celebrations' | 'about'} Section */
const SECTIONS = /** @type {const} */ ([
  { id: 'fields', label: 'Fields & tags', about: 'Describe tasks with fields. Pick-list values work as tags for filters and groups.' },
  { id: 'storage', label: 'Storage & backup', about: 'Where your tasks and notes are saved, and copies of them.' },
  { id: 'ai', label: 'MCP Connector', about: 'Let an AI app that supports MCP (Claude Code, Claude Desktop, Cursor…) read and change your tasks and notes.' },
  { id: 'notes', label: 'Notes', about: 'How a note looks while you write in it. Remembered in this browser.' },
  { id: 'celebrations', label: 'Celebrations', about: 'When you complete a task, the dog from the logo celebrates. Remembered in this browser.' },
  { id: 'about', label: 'About', about: '' },
]);

const REPO_URL = 'https://github.com/cesar93c/tudu';
const AUTHOR = 'Cesar Requena';
const AUTHOR_URL = 'https://www.linkedin.com/in/cesar-requena-dalessio/';

/** @type {Section} */
let current = 'fields';

/**
 * Opens Settings on a section (Fields & tags unless another is asked for, e.g. Storage from the
 * status chip). @param {HTMLDialogElement} dialog @param {Section} [section]
 */
export function openSettings(dialog, ctx, section = 'fields') {
  current = section;
  build(dialog, ctx);
  if (!dialog.open) {
    dialog.showModal();
    dialog.onclick = (event) => {
      // (Block body on purpose: an on-handler that returns false would cancel every click inside.)
      if (clickedBackdrop(event, dialog)) dialog.close();
    };
  }
  /** @type {HTMLElement | null} */ (dialog.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
}

/** Redraws the Storage section when the saving status changes while it's on screen. */
export function refreshSettings(dialog, ctx) {
  if (!dialog.open) return;
  // The tab's attention dot.
  const tab = dialog.querySelector('#settings-tab-storage');
  const dot = tab?.querySelector('.attention-dot');
  if (tab && storageNeedsAttention(ctx.store) !== Boolean(dot)) {
    if (dot) dot.remove();
    else tab.append(h('span', { class: `attention-dot status-${storageTone(ctx.store)}`, 'aria-hidden': 'true' }));
  }
  const panel = /** @type {HTMLElement | null} */ (dialog.querySelector('.settings-panel'));
  // MCP Connector: only when the folder (or access to it) changed, e.g. reconnected from the banner.
  if (current === 'ai' && panel && panel.dataset.mcpKey !== mcpPaneKey(ctx.store)) return renderPanel(panel, ctx);
  if (current !== 'storage') return;
  if (panel && !panel.contains(document.activeElement)) renderPanel(panel, ctx);
}

/** On a phone the tab row scrolls sideways: fade whichever edge has more tabs past it. */
function fadeEdges(tabs) {
  const end = tabs.scrollWidth - tabs.clientWidth;
  tabs.classList.toggle('more-left', tabs.scrollLeft > 2);
  tabs.classList.toggle('more-right', tabs.scrollLeft < end - 2);
}

function build(dialog, ctx) {
  const panel = h('div', { class: 'settings-panel', id: 'settings-panel', role: 'tabpanel', 'aria-labelledby': `settings-tab-${current}` });
  const info = SECTIONS.find((s) => s.id === current);
  const select = (/** @type {Section} */ id) => {
    current = id;
    build(dialog, ctx);
    /** @type {HTMLElement | null} */ (dialog.querySelector('[role="tab"][aria-selected="true"]'))?.focus();
  };

  const tabs = h(
    'div',
    {
      class: 'settings-tabs',
      role: 'tablist',
      'aria-label': 'Settings sections',
      onscroll: (event) => fadeEdges(event.currentTarget),
      // Arrow keys move between tabs (the tab list is one stop for Tab).
      onkeydown: (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const i = SECTIONS.findIndex((s) => s.id === current);
        select(SECTIONS[(i + step + SECTIONS.length) % SECTIONS.length].id);
      },
    },
    SECTIONS.map((s) =>
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: `settings-tab-${s.id}`,
          class: 'settings-tab',
          'aria-selected': String(s.id === current),
          'aria-controls': 'settings-panel',
          tabindex: s.id === current ? '0' : '-1',
          onclick: () => select(s.id),
        },
        s.label,
        // The same dot as on the Settings button: the data needs a folder.
        s.id === 'storage' && storageNeedsAttention(ctx.store) && h('span', { class: `attention-dot status-${storageTone(ctx.store)}`, 'aria-hidden': 'true' }),
      ),
    ),
  );

  // Once it's on screen: bring the open tab into view and fade the edges that hide more tabs.
  requestAnimationFrame(() => {
    tabs.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    fadeEdges(tabs);
  });

  fill(dialog,
    h(
      'header',
      { class: 'settings-header' },
      h(
        'div',
        { class: 'settings-title-row' },
        h('h2', { id: 'settings-dialog-title' }, 'Settings'),
        themeSwitch(),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('x')),
      ),
      tabs,
    ),
    info?.about ? h('p', { class: 'settings-about muted small' }, info.about) : null,
    panel,
  );
  renderPanel(panel, ctx);
}

/** System / Light / Dark, in the header so it's one click from any tab. */
function themeSwitch() {
  const current = getTheme();
  const options = /** @type {const} */ ([
    ['system', 'monitor', 'System'],
    ['light', 'sun', 'Light'],
    ['dark', 'moon', 'Dark'],
  ]);
  return h(
    'div',
    { class: 'seg theme-switch', role: 'group', 'aria-label': 'Appearance' },
    options.map(([value, iconName, label]) =>
      h(
        'button',
        {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(current === value),
          'aria-label': `${label} theme`,
          'data-tip': label,
          onclick: (event) => {
            setTheme(value);
            event.currentTarget.parentElement.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b === event.currentTarget)));
          },
        },
        icon(iconName, 16),
      ),
    ),
  );
}

/** @param {HTMLElement} panel */
function renderPanel(panel, ctx) {
  panel.className = `settings-panel settings-${current}`;
  if (current === 'fields') return renderFieldsPane(panel, ctx);
  if (current === 'ai') return renderMcpPane(panel, ctx);
  if (current === 'storage') return renderStoragePane(panel, ctx);
  if (current === 'notes') return renderNotesPane(panel);
  if (current === 'celebrations') return renderCelebrationsPane(panel);
  renderAboutPane(panel);
}

// ---- Notes ------------------------------------------------------------------------

/** Focus mode (docs/specs/focus-mode.md), on or off. @param {HTMLElement} panel */
function renderNotesPane(panel) {
  fill(panel,
    h(
      'section',
      { class: 'settings-section', 'aria-labelledby': 'notes-title' },
      h('h3', { id: 'notes-title' }, 'While you write'),
      h(
        'label',
        { class: 'switch settings-switch' },
        h('input', {
          type: 'checkbox',
          role: 'switch',
          checked: focusMode(),
          'aria-describedby': 'focus-mode-detail',
          onchange: (e) => setFocusModeOn(e.target.checked),
        }),
        h('span', { class: 'switch-track', 'aria-hidden': 'true' }),
        h(
          'span',
          { class: 'settings-switch-text' },
          h('span', null, 'Focus mode'),
          h(
            'span',
            { class: 'muted small', id: 'focus-mode-detail' },
            'An open note is all you see: the list, top bar and filters go away until you close it (Esc). While you type, the note’s own buttons fade too; move the mouse to bring them back.',
          ),
        ),
      ),
    ),
  );
}

// ---- Celebrations -----------------------------------------------------------------

/** Animation and sound, each on or off on its own, and a button to try them. @param {HTMLElement} panel */
function renderCelebrationsPane(panel) {
  /** @param {import('./celebrate.js').CelebrationPart} part @param {string} label @param {string} detail */
  const toggle = (part, label, detail) =>
    h(
      'label',
      { class: 'switch settings-switch' },
      h('input', {
        type: 'checkbox',
        role: 'switch',
        checked: celebrationOn(part),
        'aria-describedby': `celebration-${part}-detail`,
        onchange: (e) => setCelebration(part, e.target.checked),
      }),
      h('span', { class: 'switch-track', 'aria-hidden': 'true' }),
      h('span', { class: 'settings-switch-text' }, h('span', null, label), h('span', { class: 'muted small', id: `celebration-${part}-detail` }, detail)),
    );
  fill(panel,
    h(
      'section',
      { class: 'settings-section', 'aria-labelledby': 'celebrations-title' },
      h('h3', { id: 'celebrations-title' }, 'When you complete a task'),
      toggle('animation', 'Animation', 'The dog wags its tail, tilts its head, jumps or runs across the window, or bones fly out of the checkbox. A different one each time.'),
      toggle('sound', 'Sound', 'A short bark, a different one each time.'),
      h(
        'div',
        { class: 'settings-actions' },
        h('button', { type: 'button', class: 'btn', onclick: (e) => celebrate(e.currentTarget) }, icon('paw', 16), 'Try it'),
      ),
    ),
  );
}

// ---- Storage & backup -------------------------------------------------------------

/** Where the data is saved, in a few words. */
export function storageLabel(store) {
  return {
    local: folderSupported ? 'Saved in this browser only' : 'Saved in this browser',
    connected: `Saved to “${store.folderName}”`,
    saving: 'Saving…',
    'needs-permission': `“${store.folderName}” needs access`,
    error: `Not saved: ${store.errorMessage}`,
  }[store.status];
}

/** ok: saved to the folder · warn: only in the browser, or the folder needs a click · error. */
export function storageTone(store) {
  if (store.status === 'connected' || store.status === 'saving') return 'ok';
  if (store.status === 'error') return 'error';
  if (store.status === 'local' && !folderSupported) return 'ok';
  return 'warn';
}

/** True when the data isn't safely in a folder and the user can do something about it. */
export function storageNeedsAttention(store) {
  return storageTone(store) !== 'ok';
}

/** One hidden file picker for Import, kept outside the dialog so redrawing it can't remove it. */
let importInput = /** @type {HTMLInputElement | null} */ (null);
function importPicker(ctx) {
  if (importInput) return importInput;
  importInput = /** @type {HTMLInputElement} */ (
    h('input', {
      type: 'file',
      accept: 'application/json,.json',
      hidden: true,
      onchange: async (event) => {
        const input = /** @type {HTMLInputElement} */ (event.target);
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (!confirm('Replace all current tasks (and notes, if the file has them) with the imported file?')) return;
        try {
          ctx.store.replace(await importFile(file));
          ctx.toast('Imported');
        } catch {
          ctx.toast('That file could not be read');
        }
      },
    })
  );
  document.body.append(importInput);
  return importInput;
}

/** iPhone or iPad (iPadOS reports itself as a Mac, but with touch). */
const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Opened from the Home Screen (or installed as an app), where Safari keeps the data. */
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || /** @type {any} */ (navigator).standalone === true;

/** @param {HTMLElement} panel */
function renderStoragePane(panel, ctx) {
  const { store } = ctx;
  const detail = {
    connected: 'Saved',
    saving: 'Saving…',
    'needs-permission': 'Needs one click to keep saving',
    error: `Not saved: ${store.errorMessage}`,
    local: folderSupported ? 'Only in this browser: choose a folder to keep them safe' : 'This browser can’t save to a folder',
  }[store.status];
  const action =
    store.status === 'needs-permission'
      ? h('button', { type: 'button', class: 'btn primary', onclick: () => store.reconnect() }, 'Reconnect')
      : folderSupported &&
        h('button', { type: 'button', class: `btn${store.folderName ? '' : ' primary'}`, onclick: () => store.chooseFolder() }, icon('folder', 16), store.folderName ? 'Change folder' : 'Choose folder');

  fill(panel,
    h(
      'section',
      { class: 'settings-section', 'aria-labelledby': 'storage-where' },
      h('h3', { id: 'storage-where' }, 'Where they’re saved'),
      h(
        'div',
        { class: `storage-card storage-${storageTone(store)}` },
        icon(store.status === 'connected' || store.status === 'saving' ? 'check' : 'folder', 20),
        h('div', { class: 'storage-text' }, h('span', { class: 'storage-name' }, store.folderName ? `“${store.folderName}”` : 'This browser'), h('span', { class: 'storage-detail' }, detail)),
        action,
      ),
      h(
        'p',
        { class: 'muted small' },
        folderSupported
          ? 'Tasks are saved in the folder as todos.json and notes as Markdown files in notes/, so Time Machine and iCloud can back them up. A copy of your tasks also stays in this browser.'
          : isAppleMobile()
            ? 'iPhone and iPad can’t save to a folder: your tasks and notes stay in this browser. Export them now and then.'
            : 'To save to a folder, open TuDú in Chrome, Edge, Arc or Brave. Here your tasks and notes stay in this browser: export them now and then.',
      ),
      !folderSupported && isAppleMobile() && !isInstalled() &&
        h(
          'p',
          { class: 'banner small storage-ios' },
          'On iPhone and iPad, Safari can clear a website’s data if you don’t open it for a few weeks. To keep your tasks and notes, add TuDú to your Home Screen: tap Share, then “Add to Home Screen”.',
        ),
    ),
    h(
      'section',
      { class: 'settings-section', 'aria-labelledby': 'storage-backup' },
      h('h3', { id: 'storage-backup' }, 'Backup'),
      h('p', { class: 'muted small' }, 'Export downloads everything as one file. Import replaces your current tasks (and notes, if the file has them) with one.'),
      h(
        'div',
        { class: 'settings-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => exportFile(store.exportData()) }, icon('download', 16), 'Export'),
        h('button', { type: 'button', class: 'btn', onclick: () => importPicker(ctx).click() }, icon('upload', 16), 'Import…'),
      ),
    ),
  );
}

// ---- About --------------------------------------------------------------------------

/** @param {HTMLElement} panel */
function renderAboutPane(panel) {
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  fill(panel,
    h(
      'div',
      { class: 'about' },
      h('img', { src: 'icons/icon.svg', alt: '', width: 64, height: 64 }),
      h('h3', null, 'TuDú'),
      h('p', null, 'A simple to-do list with notes that saves to a folder on your computer. No account, no server, no tracking.'),
      h('p', { class: 'signature' }, 'TuDú is an ', link(REPO_URL, 'open source'), ', local tool made by ', link(AUTHOR_URL, AUTHOR), '.'),
      h(
        'p',
        { class: 'muted small' },
        'Keyboard: ',
        h('kbd', null, 't'), ' add a task (', h('kbd', null, 'n'), ' a note) · ',
        h('kbd', null, '/'), ' search · ',
        h('kbd', null, 'Esc'), ' close · ',
        h('kbd', null, '⌘Z'), ' undo',
      ),
    ),
  );
}
