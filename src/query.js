// Turns data + a view configuration into the groups of tasks the UI shows.
// Pure functions only: easy to test, no DOM.

import { BUCKETS, addDays, bucketOf } from './dates.js';
import { defaultViewConfig, getField, getTask, moveTask, replaceValue, valuesOf } from './model.js';
import { matchesSearch } from './search.js';

/** @typedef {import('./model.js').Data} Data */
/** @typedef {import('./model.js').Task} Task */
/** @typedef {import('./model.js').ViewConfig} ViewConfig */
/** @typedef {{ key: string, label: string, color?: string, tasks: Task[] }} Group */

/** Marker for "this field has no value" in filters and group keys. */
export const NONE = '__none__';

/** Views that always exist (first in the views menu). */
export const BUILTIN_VIEWS = [{ id: 'all', name: 'All tasks', icon: 'inbox', config: defaultViewConfig() }];
export const BUILTIN_NOTE_VIEWS = [{ id: 'all-notes', name: 'All notes', icon: 'note', config: defaultViewConfig() }];

/** @typedef {'tasks' | 'notes'} Side */

/** The built-in and saved views of one side. @param {Data} data @param {Side} side */
export function viewsOf(data, side) {
  return side === 'notes'
    ? [...BUILTIN_NOTE_VIEWS, ...data.views.filter((v) => v.kind === 'notes')]
    : [...BUILTIN_VIEWS, ...data.views.filter((v) => v.kind !== 'notes')];
}

/** Fields a view can group or filter by: pick-lists and dates (the same on both sides). @param {Data} data */
export function groupableFields(data) {
  return data.fields.filter((f) => f.type === 'select' || f.type === 'date');
}

/**
 * True if the task passes every active filter. Within one field the selected values are OR-ed
 * (a task with several values matches if any of them is selected); across fields they are AND-ed.
 * A field in `config.exclude` works the other way round: matching tasks are hidden.
 * @param {Task} task @param {ViewConfig} config @param {Data} data @param {string} today
 */
export function matchesView(task, config, data, today) {
  if (task.done && !config.showCompleted) return false;
  for (const [fieldId, selected] of Object.entries(config.filters ?? {})) {
    if (!selected?.length) continue;
    const field = getField(data, fieldId);
    if (!field) continue;
    const hit = groupKeysOf(task, field, today).some((key) => selected.includes(key));
    const exclude = config.exclude?.includes(fieldId);
    if (exclude ? hit : !hit) return false;
  }
  return matchesSearch(task, config.search ?? '', data, today);
}

/**
 * The group keys a task belongs to for a field: a date bucket, its option ids, or NONE.
 * A task with several values belongs to several groups.
 * @param {Task} task @param {import('./model.js').Field} field @param {string} today
 * @returns {string[]}
 */
export function groupKeysOf(task, field, today) {
  if (field.type === 'date') return [bucketOf(/** @type {string} */ (task.values[field.id]), today)];
  const values = valuesOf(task, field.id);
  return values.length ? values : [NONE];
}

/**
 * Manual order (drag and drop), with completed tasks at the bottom.
 * @param {Task[]} tasks
 * @returns {Task[]}
 */
export function sortTasks(tasks) {
  return [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || a.order - b.order);
}

/**
 * Empty groups for a field, in display order.
 * @param {Data} data @param {string} groupBy
 * @returns {Group[]}
 */
export function groupSkeleton(data, groupBy) {
  const field = groupBy === 'none' ? null : getField(data, groupBy);
  if (!field) return [{ key: 'all', label: '', tasks: [] }];
  if (field.type === 'date') {
    const order = field.groupOrder ?? [];
    const rank = (key) => (order.includes(key) ? order.indexOf(key) : order.length);
    return BUCKETS.map((b) => ({ key: b.key, label: b.label, tasks: [] })).sort((a, b) => rank(a.key) - rank(b.key));
  }
  /** @type {Group[]} */
  const groups = field.options.map((o) => ({ key: o.id, label: o.label, color: o.color, tasks: [] }));
  groups.splice(Math.min(field.noneIndex ?? groups.length, groups.length), 0, { key: NONE, label: `No ${field.name.toLowerCase()}`, tasks: [] });
  return groups;
}

/**
 * Moves a field's group next to another one: before `target`, or after it when `after` is set.
 * The order is the field's (its values, or a date field's buckets), so it holds everywhere: tasks
 * and notes, list and board, every view. Returns false when nothing changed.
 * @param {Data} data @param {string} fieldId @param {string} key @param {string} target @param {boolean} [after]
 */
export function moveGroup(data, fieldId, key, target, after = false) {
  const field = getField(data, fieldId);
  if (!field || key === target) return false;
  const keys = groupSkeleton(data, fieldId).map((g) => g.key);
  if (!keys.includes(key) || !keys.includes(target)) return false;
  const order = keys.filter((k) => k !== key);
  order.splice(order.indexOf(target) + (after ? 1 : 0), 0, key);
  if (order.join('\n') === keys.join('\n')) return false;
  if (field.type === 'date') {
    if (order.join() === BUCKETS.map((b) => b.key).join()) delete field.groupOrder;
    else field.groupOrder = order;
  } else {
    const byId = new Map(field.options.map((o) => [o.id, o]));
    field.options = order.filter((k) => k !== NONE).map((k) => /** @type {any} */ (byId.get(k)));
    const none = order.indexOf(NONE);
    if (none === order.length - 1) delete field.noneIndex;
    else field.noneIndex = none;
  }
  return true;
}

/**
 * The main query: filter, group and sort.
 * @param {Data} data @param {ViewConfig} config @param {string} today
 * @param {{ keepEmpty?: boolean, items?: any[], sort?: (items: any[]) => any[] }} [options]
 *   keepEmpty is used by the board so every column shows. items/sort default to tasks; notes pass their own.
 * @returns {Group[]}
 */
export function buildGroups(data, config, today, { keepEmpty = false, items = data.tasks, sort = sortTasks } = {}) {
  const groups = groupSkeleton(data, config.groupBy);
  const field = getField(data, config.groupBy);
  const visible = items.filter((t) => matchesView(t, config, data, today));
  for (const task of visible) {
    const keys = field ? groupKeysOf(task, field, today) : ['all'];
    for (const key of keys) (groups.find((g) => g.key === key) ?? groups[groups.length - 1]).tasks.push(task);
  }
  for (const group of groups) group.tasks = sort(group.tasks);
  return keepEmpty ? groups : groups.filter((g) => g.tasks.length > 0);
}

/**
 * What value a task should get when it is dropped into a group.
 * Returns undefined when the drop can't be expressed as a value (e.g. "Overdue").
 * @param {Data} data @param {string} groupBy @param {string} groupKey @param {string} today
 * @returns {{ fieldId: string, value: string | null } | undefined}
 */
export function valueForGroup(data, groupBy, groupKey, today) {
  const field = getField(data, groupBy);
  if (!field) return undefined;
  if (field.type === 'select') return { fieldId: field.id, value: groupKey === NONE ? null : groupKey };
  const dates = { today, tomorrow: addDays(today, 1), week: addDays(today, 7), later: addDays(today, 14), none: null };
  return groupKey in dates ? { fieldId: field.id, value: dates[groupKey] } : undefined;
}

/** Number of open tasks (or notes) a view shows (each once, even if it's in several groups).
 * @param {Data} data @param {ViewConfig} config @param {string} today @param {any[]} [items] */
export function countTasks(data, config, today, items = data.tasks) {
  const open = { ...config, showCompleted: false, search: '' };
  return items.filter((t) => matchesView(t, open, data, today)).length;
}

/** Number of filter values currently selected (Filters › Type counts as one). @param {ViewConfig} config */
export function activeFilterCount(config) {
  return Object.values(config.filters ?? {}).reduce((n, values) => n + (values?.length ?? 0), 0) + (config.noteType ? 1 : 0);
}

/**
 * Moves a task as the result of a drag (or keyboard move) in the current view.
 * Takes the target group's value when it changes group (for a multiple field, only the value of
 * the group it was dragged from is swapped), then places it before `beforeId`, or at the end of
 * the target group when `beforeId` is null.
 * @param {Data} data @param {ViewConfig} config @param {string} today
 * @param {{ taskId: string, fromKey: string, toKey: string, beforeId: string | null }} move
 * @returns {boolean} false if the move isn't possible (e.g. into "Overdue")
 */
export function applyMove(data, config, today, { taskId, fromKey, toKey, beforeId }) {
  const task = getTask(data, taskId);
  if (!task) return false;
  if (fromKey !== toKey) {
    const target = valueForGroup(data, config.groupBy, toKey, today);
    if (!target) return false;
    const from = valueForGroup(data, config.groupBy, fromKey, today);
    replaceValue(data, task, target.fieldId, from?.value ?? null, target.value);
  }
  if (beforeId === taskId) return true;
  if (!beforeId) {
    // End of the target group: just after its current last task.
    const group = buildGroups(data, config, today, { keepEmpty: true }).find((g) => g.key === toKey);
    const last = group?.tasks.filter((t) => t.id !== taskId).at(-1);
    if (last) {
      const ordered = [...data.tasks].sort((a, b) => a.order - b.order);
      const after = ordered[ordered.indexOf(last) + 1];
      beforeId = after && after.id !== taskId ? after.id : null;
      if (after?.id === taskId) return true; // already right after it
    }
  }
  moveTask(data, taskId, beforeId);
  return true;
}
