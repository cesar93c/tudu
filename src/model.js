// Data model and the operations that change it.
// Every function mutates the `data` object passed in; the store handles notification and saving.

import { BUCKETS, isISODate } from './dates.js';

export const SCHEMA_VERSION = 1;

/** Suggested emojis for value shortcuts (any emoji or short text works). */
export const SHORTCUT_EMOJIS = ['🚩', '⭐', '🔥', '⚡', '❤️', '📌', '👀', '⏰', '✅', '❗', '💡', '🎯', '🚀', '🐞', '💬', '📞', '📧', '🏠', '💼', '💰', '🧪', '🔒', '⏳', '🎉'];

/** Longest text shortcut, in characters (an emoji counts as one). */
export const SHORTCUT_MAX_LENGTH = 12;

/**
 * A valid shortcut is an emoji or a short text like "P1" or "Urgent".
 * Returns it trimmed (inner spaces collapsed), or null if empty or too long.
 * @param {unknown} value
 */
export function cleanShortcut(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\s+/g, ' ');
  const length = [...new Intl.Segmenter().segment(v)].length;
  return v && length <= SHORTCUT_MAX_LENGTH ? v : null;
}

/** True for an emoji-only shortcut (shown as an emoji); false for text (shown as a pill). @param {string} value */
export function isEmojiShortcut(value) {
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(value) && !/[\p{L}\p{N}]/u.test(value);
}

/** Accessible tag colors that read well in light and dark mode. */
export const PALETTE = ['#4073ff', '#299438', '#884dff', '#14aaf5', '#eb96eb', '#e0b000', '#158fad', '#ff9933', '#db4035', '#808080'];

/**
 * @typedef {{ id: string, label: string, color: string, shortcut?: string }} Option
 *   (`shortcut` is an emoji or short text: shows a one-click toggle for this value on every task.)
 * @typedef {{ id: string, name: string, type: 'select' | 'date' | 'text', builtin?: boolean, multiple?: boolean, options: Option[],
 *   noneIndex?: number, groupOrder?: string[] }} Field
 *   (Groups follow the order of `options`; `noneIndex` is where the "No value" group sits among
 *   them, last when absent. A date field's `groupOrder` lists its deadline buckets in order,
 *   the default order when absent. See docs/specs/group-order.md.)
 * @typedef {{ id: string, title: string, description: string, done: boolean }} Subtask
 * @typedef {{ id: string, text: string, createdAt: string }} Comment
 * @typedef {{ id: string, title: string, description: string, done: boolean, completedAt: string | null,
 *   createdAt: string, order: number, values: Record<string, string | string[]>, subtasks: Subtask[],
 *   comments: Comment[] }} Task
 *   (`comments` are dated updates, oldest first.)
 *   (A pick-list field with `multiple` stores an array of option ids; every other field stores a string.)
 * @typedef {{ layout: 'list' | 'board', groupBy: string, showCompleted: boolean,
 *   filters: Record<string, string[]>, exclude: string[], search: string, sortBy?: NoteSort, noteType?: NoteType }} ViewConfig
 *   (`exclude` lists the field ids whose filter hides matching tasks instead of keeping them.)
 *   (`sortBy` only orders notes; tasks keep their manual order. Stored only when not the default.)
 *   (`noteType` shows only plain notes or only meetings (Filters › Type); absent: both.)
 * @typedef {'notes' | 'meetings'} NoteType
 * @typedef {'updated' | 'created'} NoteSort
 * @typedef {{ id: string, name: string, config: ViewConfig, kind?: 'notes' }} SavedView
 *   (`kind: 'notes'` for a view on the Notes side; task views have no kind.)
 * @typedef {{ version: number, updatedAt: string, fields: Field[], tasks: Task[], views: SavedView[],
 *   notes: import('./notes.js').Note[] }} Data
 *   (`notes` live in their own files, never in todos.json: see store.js.)
 */

export const FIELD_TYPES = /** @type {const} */ (['select', 'date', 'text']);

export function uid() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** @returns {Data} */
export function createDefaultData() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: new Date(0).toISOString(),
    fields: [
      { id: 'project', name: 'Project', type: 'select', builtin: true, options: [] },
      { id: 'deadline', name: 'Deadline', type: 'date', builtin: true, options: [] },
      { id: 'owner', name: 'Owner', type: 'select', builtin: true, options: [] },
      {
        id: 'importance',
        name: 'Importance',
        type: 'select',
        builtin: true,
        options: [
          { id: 'high', label: 'High', color: '#db4035' },
          { id: 'medium', label: 'Medium', color: '#ff9933' },
          { id: 'low', label: 'Low', color: '#4073ff' },
        ],
      },
    ],
    tasks: [],
    views: [],
    notes: [],
  };
}

/** @returns {ViewConfig} */
export function defaultViewConfig() {
  return { layout: 'list', groupBy: 'none', showCompleted: false, filters: {}, exclude: [], search: '' };
}

const str = (v, fallback = '') => (typeof v === 'string' ? v : fallback);

/**
 * Validates data loaded from disk and fills in anything missing, so a hand-edited or
 * older file never crashes the app.
 * @param {unknown} raw
 * @returns {Data}
 */
export function normalizeData(raw) {
  const base = createDefaultData();
  if (!raw || typeof raw !== 'object') return base;
  const input = /** @type {any} */ (raw);

  const fields = Array.isArray(input.fields)
    ? input.fields
        .filter((f) => f && typeof f.id === 'string' && FIELD_TYPES.includes(f.type))
        .map((f) => ({
          id: f.id,
          name: str(f.name, 'Field'),
          type: f.type,
          ...(f.builtin ? { builtin: true } : {}),
          ...(f.type === 'select' && f.multiple && f.id !== 'importance' ? { multiple: true } : {}),
          options: Array.isArray(f.options)
            ? f.options
                .filter((o) => o && typeof o.id === 'string')
                .map((o, i) => ({
                  id: o.id,
                  label: str(o.label, 'Option'),
                  color: str(o.color, PALETTE[i % PALETTE.length]),
                  ...(cleanShortcut(o.shortcut) ? { shortcut: cleanShortcut(o.shortcut) } : {}),
                }))
            : [],
        }))
        .map((f) => ({ ...f, ...groupOrderOf(f, input.fields.find((raw) => raw?.id === f.id)) }))
    : [];
  // Built-in fields always exist, even if a file lost them.
  for (const builtin of base.fields) {
    if (!fields.some((f) => f.id === builtin.id)) fields.push(builtin);
  }

  const tasks = Array.isArray(input.tasks)
    ? input.tasks
        .filter((t) => t && typeof t.id === 'string')
        .map((t, i) => ({
          id: t.id,
          title: str(t.title),
          description: str(t.description),
          done: Boolean(t.done),
          completedAt: t.done ? str(t.completedAt, null) : null,
          createdAt: str(t.createdAt, new Date(0).toISOString()),
          order: Number.isFinite(t.order) ? t.order : i,
          values: normalizeValues(t.values, fields),
          subtasks: Array.isArray(t.subtasks)
            ? t.subtasks
                .filter((s) => s && typeof s.id === 'string')
                .map((s) => ({ id: s.id, title: str(s.title), description: str(s.description), done: Boolean(s.done) }))
            : [],
          comments: Array.isArray(t.comments)
            ? t.comments
                .filter((c) => c && typeof c.id === 'string')
                .map((c) => ({ id: c.id, text: str(c.text), createdAt: str(c.createdAt, new Date(0).toISOString()) }))
            : [],
        }))
    : [];

  const views = Array.isArray(input.views)
    ? input.views
        .filter((v) => v && typeof v.id === 'string')
        .map((v) => ({ id: v.id, name: str(v.name, 'View'), config: normalizeViewConfig(v.config), ...(v.kind === 'notes' ? { kind: 'notes' } : {}) }))
    : [];

  return { version: SCHEMA_VERSION, updatedAt: str(input.updatedAt, base.updatedAt), fields, tasks, views, notes: [] };
}

/**
 * The valid group order settings of a field read from disk (none when they're the default).
 * @param {Field} field @param {any} raw
 * @returns {{ noneIndex?: number, groupOrder?: string[] }}
 */
function groupOrderOf(field, raw) {
  if (field.type === 'select') {
    const i = raw.noneIndex;
    return Number.isInteger(i) && i >= 0 && i < field.options.length ? { noneIndex: i } : {};
  }
  if (field.type === 'date' && Array.isArray(raw.groupOrder)) {
    const keys = BUCKETS.map((b) => b.key);
    const order = [...new Set(raw.groupOrder.filter((k) => keys.includes(k)))];
    for (const k of keys) if (!order.includes(k)) order.push(k);
    return order.join() === keys.join() ? {} : { groupOrder: order };
  }
  return {};
}

/**
 * Fills in a view configuration and drops settings that no longer exist (like the tasks' old sortBy).
 * @param {unknown} raw
 * @returns {ViewConfig}
 */
export function normalizeViewConfig(raw) {
  const input = raw && typeof raw === 'object' ? /** @type {any} */ (raw) : {};
  const base = defaultViewConfig();
  return {
    layout: input.layout === 'board' ? 'board' : 'list',
    groupBy: str(input.groupBy, base.groupBy),
    showCompleted: Boolean(input.showCompleted),
    filters: input.filters && typeof input.filters === 'object' ? input.filters : {},
    exclude: Array.isArray(input.exclude) ? input.exclude.filter((id) => typeof id === 'string') : [],
    search: str(input.search),
    // Notes sort by last edit unless the view says otherwise. Older values (the tasks' removed
    // sortBy: 'manual', 'deadline'…) fall back to the default.
    ...(input.sortBy === 'created' ? { sortBy: /** @type {const} */ ('created') } : {}),
    ...(input.noteType === 'notes' || input.noteType === 'meetings' ? { noteType: /** @type {NoteType} */ (input.noteType) } : {}),
  };
}

/**
 * Keeps known value shapes and converts between single and multiple to match each field.
 * @param {unknown} raw @param {Field[]} fields
 */
function normalizeValues(raw, fields) {
  /** @type {Record<string, string | string[]>} */
  const values = {};
  if (!raw || typeof raw !== 'object') return values;
  for (const [fieldId, value] of Object.entries(raw)) {
    const list = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string' && v !== '');
    if (!list.length) continue;
    const field = fields.find((f) => f.id === fieldId);
    values[fieldId] = field?.multiple ? [...new Set(list)] : list[0];
  }
  return values;
}

// ---- Fields -------------------------------------------------------------

/** Everything that has field values: tasks and notes. @param {Data} data */
const itemsOf = (data) => [...data.tasks, ...(data.notes ?? [])];

/** @param {Data} data @param {string} id */
export function getField(data, id) {
  return data.fields.find((f) => f.id === id);
}

/** Fields that can hold several values. Importance stays single: it's used for sorting. @param {Field} field */
export function canBeMultiple(field) {
  return field.type === 'select' && field.id !== 'importance';
}

/** @param {Data} data @param {string} name @param {Field['type']} type @param {{ multiple?: boolean }} [options] */
export function addField(data, name, type, { multiple = false } = {}) {
  /** @type {Field} */
  const field = { id: uid(), name: name.trim() || 'New field', type, options: [] };
  if (multiple && canBeMultiple(field)) field.multiple = true;
  data.fields.push(field);
  return field;
}

/**
 * Switches a pick-list between one and several values, converting existing task values.
 * Going back to single keeps each task's first value.
 * @param {Data} data @param {string} fieldId @param {boolean} multiple
 */
export function setFieldMultiple(data, fieldId, multiple) {
  const field = getField(data, fieldId);
  if (!field || !canBeMultiple(field)) return;
  if (multiple) field.multiple = true;
  else delete field.multiple;
  for (const task of itemsOf(data)) {
    const current = valuesOf(task, fieldId);
    if (!current.length) continue;
    task.values[fieldId] = multiple ? current : current[0];
  }
}

/** @param {Data} data @param {string} fieldId */
export function removeField(data, fieldId) {
  const field = getField(data, fieldId);
  if (!field || field.builtin) return false;
  data.fields = data.fields.filter((f) => f.id !== fieldId);
  for (const task of itemsOf(data)) delete task.values[fieldId];
  return true;
}

/**
 * Adds an option to a pick-list field, or returns the existing one with the same label.
 * @param {Data} data @param {string} fieldId @param {string} label
 */
export function ensureOption(data, fieldId, label) {
  const field = getField(data, fieldId);
  const clean = label.trim();
  if (!field || field.type !== 'select' || !clean) return null;
  const existing = field.options.find((o) => o.label.toLowerCase() === clean.toLowerCase());
  if (existing) return existing;
  const option = { id: uid(), label: clean, color: PALETTE[field.options.length % PALETTE.length] };
  field.options.push(option);
  return option;
}

/**
 * Sets (or clears, with null or an invalid value) the shortcut of a pick-list value: an emoji or short text.
 * @param {Data} data @param {string} fieldId @param {string} optionId @param {string | null} shortcut
 */
export function setOptionShortcut(data, fieldId, optionId, shortcut) {
  const option = getField(data, fieldId)?.options.find((o) => o.id === optionId);
  if (!option) return;
  const clean = cleanShortcut(shortcut);
  if (clean) option.shortcut = clean;
  else delete option.shortcut;
}

/**
 * Every value with a shortcut, in field order: what the task rows show as one-click toggles.
 * @param {Data} data
 * @returns {{ field: Field, option: Option }[]}
 */
export function shortcutsOf(data) {
  return data.fields
    .filter((f) => f.type === 'select')
    .flatMap((field) => field.options.filter((o) => o.shortcut).map((option) => ({ field, option })));
}

/** @param {Data} data @param {string} fieldId @param {string} optionId */
export function removeOption(data, fieldId, optionId) {
  const field = getField(data, fieldId);
  if (!field) return;
  // "No value" keeps its place among the values left.
  const index = field.options.findIndex((o) => o.id === optionId);
  if (field.noneIndex !== undefined && index >= 0 && index < field.noneIndex) field.noneIndex--;
  field.options = field.options.filter((o) => o.id !== optionId);
  if (field.noneIndex !== undefined && field.noneIndex >= field.options.length) delete field.noneIndex;
  for (const task of itemsOf(data)) {
    if (valuesOf(task, fieldId).includes(optionId)) setValue(data, task, fieldId, valuesOf(task, fieldId).filter((v) => v !== optionId));
  }
}

// ---- Tasks --------------------------------------------------------------

/** @param {Data} data @param {string} id */
export function getTask(data, id) {
  return data.tasks.find((t) => t.id === id);
}

/**
 * @param {Data} data
 * @param {{ title: string, description?: string, values?: Record<string, string> }} input
 */
export function addTask(data, { title, description = '', values = {} }) {
  // New tasks go to the top of the list.
  const minOrder = data.tasks.reduce((min, t) => Math.min(min, t.order), 0);
  /** @type {Task} */
  const task = {
    id: uid(),
    title: title.trim(),
    description,
    done: false,
    completedAt: null,
    createdAt: new Date().toISOString(),
    order: minOrder - 1,
    values: {},
    subtasks: [],
    comments: [],
  };
  for (const [fieldId, value] of Object.entries(values)) setValue(data, task, fieldId, value);
  data.tasks.push(task);
  return task;
}

/** @param {Data} data @param {string} id */
export function removeTask(data, id) {
  data.tasks = data.tasks.filter((t) => t.id !== id);
}

/** @param {Task} task @param {boolean} done */
export function setDone(task, done) {
  task.done = done;
  task.completedAt = done ? new Date().toISOString() : null;
}

/**
 * A task's values for a field as a list, whether the field holds one value or several.
 * @param {Task} task @param {string} fieldId
 * @returns {string[]}
 */
export function valuesOf(task, fieldId) {
  const value = task.values[fieldId];
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

/**
 * Sets (or clears, with an empty value) a field value on a task, validating it against the field.
 * Multiple pick-lists accept a list; a single id is treated as a one-item list.
 * @param {Data} data @param {Task} task @param {string} fieldId @param {string | string[] | null | undefined} value
 */
export function setValue(data, task, fieldId, value) {
  const field = getField(data, fieldId);
  if (!field) return;
  const list = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string' && v !== '');
  if (!list.length) {
    delete task.values[fieldId];
    return;
  }
  if (field.type === 'select') {
    const valid = [...new Set(list)].filter((id) => field.options.some((o) => o.id === id));
    if (!valid.length) return;
    task.values[fieldId] = field.multiple ? valid : valid[0];
    return;
  }
  if (field.type === 'date' && !isISODate(list[0])) return;
  task.values[fieldId] = list[0];
}

/**
 * Adds or removes one value of a multiple pick-list (or sets/clears a single one).
 * @param {Data} data @param {Task} task @param {string} fieldId @param {string} optionId @param {boolean} on
 */
export function toggleValue(data, task, fieldId, optionId, on) {
  const current = valuesOf(task, fieldId);
  const next = on ? [...current, optionId] : current.filter((v) => v !== optionId);
  setValue(data, task, fieldId, getField(data, fieldId)?.multiple ? next : on ? optionId : null);
}

/**
 * Moves a task from one value to another, e.g. when dragged between board columns.
 * For a multiple field only `from` is swapped for `to`; the task keeps its other values.
 * @param {Data} data @param {Task} task @param {string} fieldId
 * @param {string | null} from @param {string | null} to  null means "no value"
 */
export function replaceValue(data, task, fieldId, from, to) {
  const field = getField(data, fieldId);
  if (!field?.multiple || to === null) return setValue(data, task, fieldId, to);
  const next = valuesOf(task, fieldId).filter((v) => v !== from);
  setValue(data, task, fieldId, [...next, to]);
}

/**
 * Moves a task to just before another task (or to the end) in manual order,
 * then renumbers so orders stay small and unique.
 * @param {Data} data @param {string} taskId @param {string | null} beforeId
 */
export function moveTask(data, taskId, beforeId) {
  const ordered = [...data.tasks].sort((a, b) => a.order - b.order);
  const moving = ordered.find((t) => t.id === taskId);
  if (!moving || taskId === beforeId) return;
  const rest = ordered.filter((t) => t.id !== taskId);
  const index = beforeId ? rest.findIndex((t) => t.id === beforeId) : -1;
  rest.splice(index < 0 ? rest.length : index, 0, moving);
  rest.forEach((t, i) => (t.order = i));
}

// ---- Subtasks -----------------------------------------------------------

/** @param {Task} task @param {string} title */
export function addSubtask(task, title) {
  const subtask = { id: uid(), title: title.trim(), description: '', done: false };
  task.subtasks.push(subtask);
  return subtask;
}

/** @param {Task} task @param {string} subtaskId */
export function removeSubtask(task, subtaskId) {
  task.subtasks = task.subtasks.filter((s) => s.id !== subtaskId);
}

// ---- Comments -----------------------------------------------------------

/** Adds a dated update to the end of the task's comments. @param {Task} task @param {string} text */
export function addComment(task, text) {
  const comment = { id: uid(), text: text.trim(), createdAt: new Date().toISOString() };
  task.comments.push(comment);
  return comment;
}

/** @param {Task} task @param {string} commentId */
export function removeComment(task, commentId) {
  task.comments = task.comments.filter((c) => c.id !== commentId);
}

// ---- Saved views --------------------------------------------------------

/** @param {Data} data @param {string} name @param {ViewConfig} config @param {'tasks' | 'notes'} [side] */
export function addView(data, name, config, side = 'tasks') {
  /** @type {SavedView} */
  const view = { id: uid(), name: name.trim() || 'My view', config: structuredClone(config) };
  if (side === 'notes') view.kind = 'notes';
  data.views.push(view);
  return view;
}

/** Overwrites a saved view's settings. @param {Data} data @param {string} id @param {ViewConfig} config */
export function updateView(data, id, config) {
  const view = data.views.find((v) => v.id === id);
  if (view) view.config = structuredClone({ ...config, search: '', showCompleted: false });
}

/**
 * True if two view configurations show the same thing. Ignores search and "show completed"
 * (they're not part of a view), empty filters, and the exclude mode of fields with no filter.
 * @param {ViewConfig} a @param {ViewConfig} b
 */
export function sameViewConfig(a, b) {
  const key = (c) => {
    const filters = Object.entries(c.filters ?? {})
      .filter(([, values]) => values?.length)
      .map(([fieldId, values]) => [fieldId, [...values].sort(), Boolean(c.exclude?.includes(fieldId))])
      .sort(([x], [y]) => (x < y ? -1 : 1));
    return JSON.stringify([c.layout, c.groupBy, filters, c.sortBy === 'created' ? 'created' : 'updated', c.noteType ?? 'all']);
  };
  return key(a) === key(b);
}

/** @param {Data} data @param {string} id */
export function removeView(data, id) {
  data.views = data.views.filter((v) => v.id !== id);
}
