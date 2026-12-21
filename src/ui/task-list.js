// Renders tasks as a list or a board, with drag and drop.

import { bucketOf, formatDate } from '../dates.js';
import { getField, isEmojiShortcut, removeTask, setDone, shortcutsOf, toggleValue, valuesOf } from '../model.js';
import { activeFilterCount, buildGroups, valueForGroup } from '../query.js';
import { celebrate } from './celebrate.js';
import { fill, h, icon, isTouch, linkText } from './dom.js';
import { groupHandle } from './group-drag.js';
import { createTask } from './quick-add.js';

/** Groups the user collapsed, and tasks whose subtasks are hidden (kept for the session). */
const collapsedGroups = new Set();
const collapsedSubtasks = new Set();

/** @param {HTMLElement} el */
export function renderTasks(el, ctx) {
  const { store, ui } = ctx;
  const config = ui.config;
  const today = ctx.today();
  const board = config.layout === 'board';
  const groups = buildGroups(store.data, config, today, { keepEmpty: board });
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);

  el.className = board ? 'board' : 'list';

  if (!board && total === 0) {
    const filtered = activeFilterCount(config) > 0 || config.search;
    fill(el,
      h(
        'div',
        { class: 'empty' },
        h('p', { class: 'empty-title' }, filtered ? 'No tasks match' : 'All clear'),
        h('p', { class: 'muted' }, filtered ? 'Try removing a filter or changing the search.' : isTouch() ? 'Add a task above.' : 'Add a task above. Press q anytime to jump there.'),
      ),
    );
    return;
  }

  const showHeaders = config.groupBy !== 'none';
  fill(el, ...groups.map((group) => (board ? renderColumn(group, ctx, showHeaders) : renderGroup(group, ctx, showHeaders))));
}

// ---- Groups and columns ----------------------------------------------------

function renderGroup(group, ctx, showHeader) {
  const key = `${ctx.ui.config.groupBy}:${group.key}`;
  const collapsed = showHeader && collapsedGroups.has(key);
  const list = h('ul', { class: 'task-list' }, collapsed ? [] : group.tasks.map((t) => renderTask(t, ctx, group.key)));
  const section = h(
    'section',
    { class: 'group', dataset: { group: group.key }, 'aria-label': showHeader ? group.label : null },
    showHeader &&
      h(
        'h2',
        { class: 'group-header' },
        groupHandle(group, false),
        h(
          'button',
          {
            type: 'button',
            class: 'group-toggle',
            'aria-expanded': String(!collapsed),
            onclick: () => {
              collapsedGroups[collapsed ? 'delete' : 'add'](key);
              ctx.render();
            },
          },
          h('span', { class: `caret${collapsed ? ' closed' : ''}` }, icon('chevron', 14)),
          group.color && h('span', { class: 'dot', style: { background: group.color } }),
          group.label,
          h('span', { class: 'count' }, group.tasks.length),
        ),
      ),
    list,
    showHeader && !collapsed && groupAddForm(group, ctx),
  );
  return section;
}

/**
 * "+ Add task" box at the end of a group or column. The new task gets that group's value,
 * and the quick-add shortcuts work here too.
 */
function groupAddForm(group, ctx) {
  const target = valueForGroup(ctx.store.data, ctx.ui.config.groupBy, group.key, ctx.today());
  if (!target) return null; // e.g. "Overdue" can't be turned into a date
  const id = `add-${ctx.ui.config.layout}-${group.key}`;
  return h(
    'form',
    {
      class: 'group-add',
      onsubmit: (event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.title;
        if (!input.value.trim()) return;
        createTask(input.value, ctx, target.value ? { [target.fieldId]: target.value } : {});
        // The list re-renders; put the cursor back in the same box to keep adding.
        document.getElementById(id)?.focus();
      },
    },
    h('label', { class: 'visually-hidden', for: id }, `Add task to ${group.label}`),
    h('input', { id, name: 'title', placeholder: '+ Add task', autocomplete: 'off' }),
  );
}

function renderColumn(group, ctx, movable) {
  const column = h(
    'section',
    { class: 'column', dataset: { group: group.key }, 'aria-label': group.label },
    h(
      'h2',
      { class: 'column-header' },
      group.color && h('span', { class: 'dot', style: { background: group.color } }),
      group.label,
      h('span', { class: 'count' }, group.tasks.length),
      movable && groupHandle(group, true),
    ),
    h('ul', { class: 'task-list' }, group.tasks.map((t) => renderTask(t, ctx, group.key))),
    groupAddForm(group, ctx),
  );
  return column;
}

// ---- A task ----------------------------------------------------------------

function renderTask(task, ctx, groupKey) {
  const { store, ui } = ctx;
  const data = store.data;
  const today = ctx.today();
  const importance = getField(data, 'importance')?.options.find((o) => o.id === task.values.importance);
  const board = ui.config.layout === 'board';

  const subDone = task.subtasks.filter((s) => s.done).length;
  const showSubs = !board && task.subtasks.length > 0 && !collapsedSubtasks.has(task.id);
  const visibleSubs = task.subtasks.filter((s) => ui.config.showCompleted || !s.done);

  const li = h(
    'li',
    {
      class: `task${task.done ? ' done' : ''}${board ? ' card' : ''}`,
      dataset: { id: task.id },
    },
    h(
      'div',
      // A click anywhere on the row opens the task (the title button stays the keyboard way in).
      { class: 'task-row', onclick: (event) => openFromRow(event, () => ctx.openTask(task.id)) },
      h(
        'button',
        {
          type: 'button',
          class: 'drag-handle',
          'aria-label': `Move “${task.title}”. Use arrow keys: up and down to reorder, left and right to change group.`,
          'data-tip': 'Drag to move',
        },
        icon('grip', 16),
      ),
      checkbox(task.done, task.title, importance?.color, () => completeTask(task, li, ctx)),
      h(
        'div',
        { class: 'task-main' },
        h('button', { type: 'button', class: 'task-title', onclick: () => ctx.openTask(task.id) }, task.title || 'Untitled'),
        task.description && h('p', { class: 'task-desc' }, linkText(task.description.split('\n')[0])),
        renderMeta(task, ctx, today, subDone, groupKey),
      ),
      h(
        'button',
        { type: 'button', class: 'icon-btn task-delete', 'aria-label': `Delete “${task.title}”`, 'data-tip': 'Delete task', onclick: () => deleteTask(task, ctx) },
        icon('trash', 16),
      ),
      // Last, so an active shortcut (like 🚩) sits flush right even when delete is hidden.
      shortcutButtons(task, ctx),
    ),
    showSubs &&
      visibleSubs.length > 0 &&
      h(
        'ul',
        { class: 'subtasks' },
        visibleSubs.map((sub) =>
          h(
            'li',
            { class: `subtask${sub.done ? ' done' : ''}`, onclick: (event) => openFromRow(event, () => ctx.openTask(task.id)) },
            checkbox(sub.done, sub.title, null, () => store.update(() => (sub.done = !sub.done)), true),
            h('button', { type: 'button', class: 'task-title', onclick: () => ctx.openTask(task.id) }, sub.title || 'Untitled'),
          ),
        ),
      ),
  );
  return li;
}

/** Runs open() for a click, but not when the click ended a text selection. @param {() => void} open */
export function openUnlessSelecting(open) {
  if (!window.getSelection()?.isCollapsed) return;
  open();
}

/**
 * A click on a task or note row opens it, unless it landed on one of the row's own controls
 * (checkbox, delete, pin, shortcuts, links…) or ended a text selection. The title button opens it
 * by itself, so it's skipped here too. @param {MouseEvent} event @param {() => void} open
 */
export function openFromRow(event, open) {
  if (/** @type {HTMLElement} */ (event.target).closest('button, a, input, textarea, select, label')) return;
  openUnlessSelecting(open);
}

function renderMeta(task, ctx, today, subDone, groupKey) {
  const data = ctx.store.data;
  const groupBy = ctx.ui.config.groupBy;
  // Built-in fields first in a fixed order, then custom fields as they're defined.
  const order = ['deadline', 'project', 'owner', 'importance'];
  const fields = [...data.fields].sort((a, b) => rankOf(order, a.id) - rankOf(order, b.id));

  const parts = fields
    .filter((field) => task.values[field.id])
    .flatMap((field) => {
      if (field.type !== 'select') return [task.values[field.id]].map((value) => fieldTag(field, value, today));
      // The group header already shows the grouped-by value; show only the task's other values.
      const values = valuesOf(task, field.id).filter((id) => !(field.id === groupBy && id === groupKey));
      return values.map((value) => fieldTag(field, value, today));
    })
    .filter(Boolean);

  if (task.subtasks.length) {
    parts.push(
      h(
        'button',
        {
          type: 'button',
          class: 'meta-item meta-btn',
          'aria-label': `${subDone} of ${task.subtasks.length} subtasks done. Toggle subtasks`,
          onclick: () => {
            collapsedSubtasks[collapsedSubtasks.has(task.id) ? 'delete' : 'add'](task.id);
            ctx.render();
          },
        },
        icon('subtasks', 14),
        `${subDone}/${task.subtasks.length}`,
      ),
    );
  }
  return parts.length ? h('div', { class: 'task-meta' }, parts) : null;
}

const rankOf = (order, id) => (order.includes(id) ? order.indexOf(id) : order.length);

/**
 * One value, styled by which field it belongs to so each is recognizable at a glance.
 * @param {import('../model.js').Field} field @param {string} value @param {string} today
 */
export function fieldTag(field, value, today) {
  if (field.type === 'date') {
    return h(
      'span',
      { class: `meta-item date date-${bucketOf(value, today)}`, title: `${field.name}: ${value}` },
      icon('calendar', 14),
      formatDate(value, today),
    );
  }
  if (field.type === 'text') {
    return h('span', { class: 'meta-item tag-custom', title: field.name }, h('span', { class: 'tag-field' }, field.name), value);
  }
  const option = field.options.find((o) => o.id === value);
  if (!option) return null;
  const style = { '--chip': option.color };
  const title = `${field.name}: ${option.label}`;

  if (field.id === 'project') {
    return h('span', { class: 'meta-item tag-project', style, title }, srLabel(field), h('span', { class: 'tag-hash', 'aria-hidden': 'true' }, '#'), option.label);
  }
  if (field.id === 'owner') {
    return h('span', { class: 'meta-item tag-owner', style, title }, srLabel(field), h('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(option.label)), option.label);
  }
  if (field.id === 'importance') {
    return h('span', { class: 'meta-item tag-importance', style, title }, srLabel(field), icon('flag', 14), option.label);
  }
  return h('span', { class: 'meta-item tag-custom', style, title }, h('span', { class: 'tag-field' }, field.name), option.label);
}

/** Field name for screen readers, where the icon alone carries the meaning. */
const srLabel = (field) => h('span', { class: 'visually-hidden' }, `${field.name}: `);

/** "Ana María" → "AM", "cesar" → "C". @param {string} name */
function initials(name) {
  const words = name.trim().split(/[\s_]+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}

function checkbox(checked, label, color, onToggle, small = false) {
  return h(
    'button',
    {
      type: 'button',
      role: 'checkbox',
      'aria-checked': String(checked),
      'aria-label': `${checked ? 'Mark not done' : 'Mark done'}: ${label}`,
      class: `check${small ? ' small' : ''}`,
      style: color ? { '--accent': color } : null,
      onclick: onToggle,
    },
    icon('check', small ? 10 : 12),
  );
}

// ---- Actions ---------------------------------------------------------------

function completeTask(task, li, ctx) {
  const done = !task.done;
  if (done) celebrate(li.querySelector('.check') ?? li);
  const apply = () => ctx.store.update(() => setDone(task, done));
  if (!done || ctx.ui.config.showCompleted) return apply();
  // Let the check animate before the task disappears, then offer undo.
  li.classList.add('completing');
  setTimeout(() => {
    apply();
    ctx.toast('Task completed', { label: 'Undo', onClick: () => ctx.store.update(() => setDone(task, false)) });
  }, 280);
}

/**
 * One-click toggles for every pick-list value that has a shortcut (set in Fields & tags): an emoji
 * like 🚩, or short text like "P1" shown as a pill. Hidden until hover; always visible when active.
 */
function shortcutButtons(task, ctx) {
  return shortcutsOf(ctx.store.data).map(({ field, option }) => {
    const on = valuesOf(task, field.id).includes(option.id);
    const label = `${field.name}: ${option.label}`;
    return h(
      'button',
      {
        type: 'button',
        class: `icon-btn task-shortcut${on ? ' on' : ''}${isEmojiShortcut(option.shortcut) ? '' : ' text'}`,
        style: { '--shortcut': option.color },
        'aria-pressed': String(on),
        'aria-label': on ? `Remove ${label} from “${task.title}”` : `Set ${label} on “${task.title}”`,
        'data-tip': on ? `Remove ${label}` : `Set ${label}`,
        onclick: () => ctx.store.update((data) => toggleValue(data, task, field.id, option.id, !on)),
      },
      h('span', { class: isEmojiShortcut(option.shortcut) ? 'emoji' : 'shortcut-text', 'aria-hidden': 'true' }, option.shortcut),
    );
  });
}

function deleteTask(task, ctx) {
  const copy = structuredClone(task);
  ctx.store.update((data) => removeTask(data, task.id));
  ctx.toast('Task deleted', { label: 'Undo', onClick: () => ctx.store.update((data) => data.tasks.push(copy)) });
}
