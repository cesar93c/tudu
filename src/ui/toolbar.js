// The view header, one line:
//   Title · unsaved-changes actions ........ Search · Filters · Sort (notes) · Group by · List | Board
// All filters live in one "Filters" menu, so the bar stays short however many fields there are.
// The controls are icons; each names itself with a data-tip tooltip (see installTooltips).

import { BUCKETS } from '../dates.js';
import { sameViewConfig } from '../model.js';
import { NONE, activeFilterCount, groupableFields, viewsOf } from '../query.js';
import { fill, h, icon } from './dom.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';


/** List / Board switch. @param {HTMLElement} el */
export function renderLayoutSwitch(el, ctx) {
  const { config } = ctx.ui;
  const button = (layout, label) =>
    h(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        'aria-pressed': String(config.layout === layout),
        'data-tip': label,
        onclick: () => {
          // A board needs columns: default to grouping by project.
          const groupBy = layout === 'board' && config.groupBy === 'none' ? 'project' : config.groupBy;
          ctx.setConfig({ layout, groupBy });
        },
      },
      icon(layout, 16),
      h('span', { class: 'visually-hidden' }, label),
    );
  fill(el, h('div', { class: 'seg', role: 'group', 'aria-label': 'Layout' }, button('list', 'List'), button('board', 'Board')));
}

/**
 * Shown next to the title only when the current filters/grouping/layout differ from the
 * selected view: offers to save (or update) the view, or to reset it.
 * @param {HTMLElement} el
 */
export function renderViewActions(el, ctx) {
  const view = ctx.activeView();
  if (sameViewConfig(ctx.ui.config, view.config)) return el.replaceChildren();
  const custom = view.id !== viewsOf(ctx.store.data, ctx.ui.side)[0].id;
  const dot = () => h('span', { class: 'sep', 'aria-hidden': 'true' }, '·');
  fill(el,
    custom && h('button', { type: 'button', class: 'quiet-link', onclick: () => ctx.updateCurrentView() }, 'Save'),
    custom && dot(),
    h(
      'button',
      { type: 'button', class: 'quiet-link', ...menuButtonAttrs('save-view'), onclick: (e) => openSaveView(e.currentTarget, ctx) },
      custom ? 'Save as new' : 'Save view',
    ),
    dot(),
    h('button', { type: 'button', class: 'quiet-link', onclick: () => ctx.selectView(view.id) }, 'Reset'),
  );
}

/** One "Filters" button; its menu holds every field's filter. @param {HTMLElement} el */
export function renderFilters(el, ctx) {
  const count = activeFilterCount(ctx.ui.config);
  fill(el,
    h(
      'button',
      {
        type: 'button',
        class: `quiet-btn filters-btn${count ? ' active' : ''}`,
        ...menuButtonAttrs('filters'),
        'aria-label': count ? `Filters, ${count} active` : 'Filters',
        'data-tip': count ? `Filters · ${count} active` : 'Filters',
        onclick: (event) => openFilters(event.currentTarget, ctx),
      },
      icon('filter', 16),
      count > 0 && h('span', { class: 'filter-count', 'aria-hidden': 'true' }, count),
    ),
  );
}

/** "Group: X" chip with a menu. @param {HTMLElement} el */
export function renderGroupControl(el, ctx) {
  const { ui, store } = ctx;
  const fields = groupableFields(store.data);
  const current = fields.find((f) => f.id === ui.config.groupBy);
  const options = [...(ui.config.layout === 'board' ? [] : [{ value: 'none', label: 'None' }]), ...fields.map((f) => ({ value: f.id, label: f.name }))];

  fill(el,
    h(
      'button',
      {
        type: 'button',
        class: `quiet-btn${current ? ' active' : ''}`,
        ...menuButtonAttrs('group'),
        'aria-label': `Group by: ${current?.name ?? 'None'}`,
        'data-tip': current ? `Grouped by ${current.name}` : 'Group',
        onclick: (event) => openRadioMenu(event.currentTarget, 'group', 'Group by', options, ui.config.groupBy, (groupBy) => ctx.setConfig({ groupBy })),
      },
      icon('group', 16),
      icon('chevron', 14),
    ),
  );
}

const NOTE_SORTS = [
  { value: 'updated', label: 'Last edited' },
  { value: 'created', label: 'Date created' },
];

/** "Sort" chip with a menu, on the Notes side only (tasks keep their manual order). @param {HTMLElement} el */
export function renderSortControl(el, ctx) {
  const { ui } = ctx;
  el.hidden = ui.side !== 'notes';
  if (el.hidden) return el.replaceChildren();
  const value = ui.config.sortBy === 'created' ? 'created' : 'updated';
  const label = NOTE_SORTS.find((o) => o.value === value)?.label;

  fill(el,
    h(
      'button',
      {
        type: 'button',
        class: `quiet-btn${value === 'created' ? ' active' : ''}`,
        ...menuButtonAttrs('sort'),
        'aria-label': `Sort by: ${label}`,
        'data-tip': `Sorted by ${label?.toLowerCase()}`,
        onclick: (event) => openRadioMenu(event.currentTarget, 'sort', 'Sort by', NOTE_SORTS, value, (sortBy) => ctx.setConfig({ sortBy })),
      },
      icon('sort', 16),
      icon('chevron', 14),
    ),
  );
}

/**
 * A popover with one-choice menu items (Group by, Sort by).
 * @param {HTMLElement} anchor @param {string} id @param {string} title
 * @param {{ value: string, label: string }[]} options @param {string} current @param {(value: string) => void} pick
 */
function openRadioMenu(anchor, id, title, options, current, pick) {
  openPopover(anchor, id, [
    h('p', { class: 'popover-title' }, title),
    h(
      'ul',
      { class: 'menu', role: 'menu' },
      options.map((o) =>
        h(
          'li',
          { role: 'none' },
          h(
            'button',
            {
              type: 'button',
              role: 'menuitemradio',
              'aria-checked': String(o.value === current),
              onclick: () => {
                closePopover();
                pick(o.value);
              },
            },
            h('span', { class: 'menu-check' }, o.value === current ? icon('check', 14) : null),
            o.label,
          ),
        ),
      ),
    ),
  ]);
}

// ---- Popovers ---------------------------------------------------------------

/** The values a field can be filtered by. */
function filterChoices(field) {
  return field.type === 'date'
    ? BUCKETS.map((b) => ({ value: b.key, label: b.label, color: '' }))
    : [...field.options.map((o) => ({ value: o.id, label: o.label, color: o.color })), { value: NONE, label: `No ${field.name.toLowerCase()}`, color: '' }];
}

/**
 * The Filters menu: one row per field that folds open to its Show only / Hide switch and values.
 * Fields already filtered start open. Changes apply right away, and the menu updates itself in
 * place (rather than re-rendering) so focus stays where it is.
 */
function openFilters(anchor, ctx) {
  const config = () => ctx.ui.config;
  const selected = (field) => config().filters[field.id] ?? [];
  const isExclude = (field) => config().exclude?.includes(field.id) ?? false;
  const fields = groupableFields(ctx.store.data);
  /** @type {Array<() => void>} */
  const refreshers = [];
  const refresh = () => refreshers.forEach((r) => r());

  const clear = h(
    'button',
    {
      type: 'button',
      class: 'quiet-link filters-clear',
      onclick: (event) => {
        ctx.setConfig({ filters: {}, exclude: [], noteType: undefined });
        const menu = event.currentTarget.closest('.filters-menu');
        menu.querySelectorAll('input[type="checkbox"]').forEach((input) => (input.checked = false));
        menu.querySelectorAll('.filter-mode').forEach((g) => g.querySelectorAll('.seg-btn').forEach((b, i) => b.setAttribute('aria-pressed', String(i === 0))));
        refresh();
        /** @type {HTMLElement | null} */ (menu.querySelector('.filter-field-btn'))?.focus();
      },
    },
    'Clear all',
  );
  refreshers.push(() => (clear.hidden = activeFilterCount(config()) === 0));

  const section = (field) => {
    const choices = filterChoices(field);
    const bodyId = `filter-body-${field.id}`;
    const value = h('span', { class: 'filter-field-value' });
    const startOpen = selected(field).length > 0;
    const body = h('div', { id: bodyId, class: 'filter-field-body', hidden: !startOpen });
    const toggleBtn = h(
      'button',
      {
        type: 'button',
        class: 'filter-field-btn',
        'aria-expanded': String(startOpen),
        'aria-controls': bodyId,
        onclick: () => {
          const open = body.hidden;
          body.hidden = !open;
          toggleBtn.setAttribute('aria-expanded', String(open));
        },
      },
      h('span', { class: 'filter-field-name' }, field.name),
      value,
      icon('chevron', 14),
    );
    refreshers.push(() => {
      const sel = selected(field);
      const summary = sel.length === 1 ? choices.find((c) => c.value === sel[0])?.label : sel.length > 1 ? `${sel.length} selected` : '';
      value.textContent = summary ? (isExclude(field) ? `≠ ${summary}` : summary) : '';
    });

    const toggle = (choice, on) => {
      const current = new Set(selected(field));
      if (on) current.add(choice);
      else current.delete(choice);
      ctx.setConfig({ filters: { ...config().filters, [field.id]: [...current] } });
      refresh();
    };
    const modeButton = (exclude, label) =>
      h(
        'button',
        {
          type: 'button',
          class: 'seg-btn',
          'aria-pressed': String(isExclude(field) === exclude),
          onclick: (event) => {
            const others = (config().exclude ?? []).filter((id) => id !== field.id);
            ctx.setConfig({ exclude: exclude ? [...others, field.id] : others });
            event.currentTarget.parentElement.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String(b === event.currentTarget)));
            refresh();
          },
        },
        label,
      );

    fill(body,
      h('div', { class: 'seg filter-mode', role: 'group', 'aria-label': `${field.name} filter mode` }, modeButton(false, 'Show only'), modeButton(true, 'Hide')),
      choices.length === 1 && field.type === 'select' && h('p', { class: 'muted small popover-note' }, 'No values yet. Add them from a task or in Settings › Fields & tags.'),
      h(
        'ul',
        { class: 'check-list', 'aria-label': field.name },
        choices.map((c) =>
          h(
            'li',
            null,
            h(
              'label',
              null,
              h('input', { type: 'checkbox', checked: selected(field).includes(c.value), onchange: (e) => toggle(c.value, e.target.checked) }),
              c.color ? h('span', { class: 'dot', style: { background: c.color } }) : null,
              c.label,
            ),
          ),
        ),
      ),
    );
    return h('div', { class: 'filter-field' }, toggleBtn, body);
  };

  // Notes side: all notes, only plain notes, or only meetings recorded with Yogurt (meetings.js).
  const typeButton = (value, label) =>
    h(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        dataset: { type: value },
        'aria-pressed': String((config().noteType ?? 'all') === value),
        onclick: () => {
          ctx.setConfig({ noteType: value === 'all' ? undefined : /** @type {any} */ (value) });
          refresh();
        },
      },
      label,
    );
  const noteType =
    ctx.ui.side === 'notes' &&
    h(
      'div',
      { class: 'filter-type' },
      h('span', { class: 'filter-field-name', id: 'filter-type-label' }, 'Type'),
      h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'filter-type-label' }, typeButton('all', 'All'), typeButton('notes', 'Notes'), typeButton('meetings', 'Meetings')),
    );
  if (noteType) refreshers.push(() => noteType.querySelectorAll('.seg-btn').forEach((b) => b.setAttribute('aria-pressed', String((config().noteType ?? 'all') === /** @type {HTMLElement} */ (b).dataset.type))));

  const sections = fields.map(section);
  refresh();
  openPopover(anchor, 'filters', [
    h(
      'div',
      { class: 'filters-menu' },
      h('div', { class: 'filters-head' }, h('p', { class: 'popover-title' }, 'Filters'), clear),
      // Completed tasks are hidden by default: showing them is a filter too (Tasks only; "Clear all" leaves it).
      ctx.ui.side === 'tasks' &&
        h(
          'label',
          { class: 'switch menu-switch filters-completed' },
          h('input', { type: 'checkbox', role: 'switch', checked: ctx.showCompleted(), onchange: (e) => ctx.setShowCompleted(e.target.checked) }),
          h('span', { class: 'switch-track', 'aria-hidden': 'true' }),
          h('span', null, 'Show completed tasks'),
        ),
      noteType,
      fields.length ? sections : h('p', { class: 'muted small popover-note' }, 'No fields to filter by yet.'),
    ),
  ]);
  // Start on the first field (the generic focus would pick "Clear all", which may be hidden).
  /** @type {HTMLElement | undefined} */ (sections[0]?.querySelector('.filter-field-btn'))?.focus();
}

/** Small form to name a new view. */
function openSaveView(anchor, ctx) {
  const input = h('input', { id: 'view-name', placeholder: 'e.g. ClientX board', autocomplete: 'off', required: true });
  openPopover(anchor, 'save-view', [
    h(
      'form',
      {
        class: 'save-view-form',
        onsubmit: (event) => {
          event.preventDefault();
          if (!input.value.trim()) return;
          closePopover();
          ctx.saveAsView(input.value);
        },
      },
      h('label', { for: 'view-name', class: 'popover-title' }, 'Name this view'),
      input,
      h('button', { type: 'submit', class: 'btn btn-sm primary' }, 'Save view'),
    ),
  ]);
}

/**
 * Esc hides the [data-tip] tooltip under the pointer or on the focused control (WCAG 1.4.13);
 * it comes back once the pointer moves onto something else or focus moves.
 */
export function installTooltips() {
  const root = document.documentElement;
  document.addEventListener('keydown', (event) => event.key === 'Escape' && root.classList.add('tips-off'), true);
  const reset = () => root.classList.remove('tips-off');
  document.addEventListener('pointerover', reset);
  document.addEventListener('focusin', reset);
}
