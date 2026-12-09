// The MCP server's read tools: what they return for the data in the folder.
// Pure functions: they take the loaded data and return plain objects (sent as JSON).

import { valuesOf } from '../src/model.js';
import { getNote, noteToFile, sortNotes } from '../src/notes.js';
import { buildGroups, sortTasks, viewsOf } from '../src/query.js';
import { normalize, parseQuery, rankItems, snippets } from '../src/search.js';
import { UserError, clip, fieldFilter, missingFilter, taskOut, tokens, valuesOut } from './common.js';

/** @typedef {import('../src/model.js').Data} Data */
/** @typedef {import('../src/notes.js').Note} Note */

export const MAX_NOTES_PER_READ = 5;
export const SEARCH_LIMIT = 10;
export const SEARCH_MAX = 25;

/**
 * @param {Data} data @param {string} today
 * @param {{ query?: string, fields?: Record<string, string | string[]>, missing?: string[], include_completed?: boolean,
 *   completed_since?: string, ids?: string[], detail?: boolean, limit?: number }} args
 */
export function listTasks(data, today, args = {}) {
  const query = parseQuery(args.query ?? '', today);
  const byFields = fieldFilter(data, args.fields, today);
  const missing = missingFilter(data, args.missing);
  const since = args.completed_since;
  let tasks = sortTasks(data.tasks);
  if (args.ids?.length) {
    const unknown = args.ids.filter((id) => !data.tasks.some((t) => t.id === id));
    if (unknown.length) throw new UserError(`No task with id ${unknown.join(', ')}.`);
    tasks = tasks.filter((t) => args.ids?.includes(t.id));
  } else if (since) {
    tasks = tasks.filter((t) => t.done && t.completedAt && t.completedAt.slice(0, 10) >= since);
  } else if (!args.include_completed) tasks = tasks.filter((t) => !t.done);
  tasks = tasks.filter((t) => byFields(t) && missing(t));
  const ranked = rankItems(tasks, query, data).map((r) => r.item);
  const limit = args.limit && args.limit > 0 ? args.limit : ranked.length;
  return { total: ranked.length, tasks: ranked.slice(0, limit).map((t) => taskOut(data, t, Boolean(args.detail || args.ids?.length))) };
}

/** Every field, its type and its values with how many tasks and notes use each. @param {Data} data */
export function listFields(data) {
  const count = (items, field, id) => items.filter((i) => valuesOf(i, field.id).includes(id)).length;
  const open = data.tasks.filter((t) => !t.done);
  return {
    fields: data.fields.map((field) => ({
      name: field.name,
      type: field.type === 'select' ? 'pick-list' : field.type,
      ...(field.multiple ? { multiple: true } : {}),
      ...(field.type === 'select'
        ? {
            values: field.options.map((o) => ({
              label: o.label,
              ...(o.shortcut ? { shortcut: o.shortcut } : {}),
              openTasks: count(open, field, o.id),
              notes: count(data.notes, field, o.id),
            })),
          }
        : {}),
    })),
    quickAdd: '#Project @Owner !Importance ^Deadline (underscores for spaces: #Client_X)',
  };
}

/** A note as listed (no body). @param {Data} data @param {Note} note */
function noteOut(data, note) {
  return {
    id: note.id,
    title: note.title,
    fields: valuesOut(data, note),
    ...(note.pinned ? { pinned: true } : {}),
    created: note.created,
    edited: note.updated,
    tokens: tokens(noteToFile(data, note)),
  };
}

/**
 * A saved view's items, grouped as the view groups them.
 * @param {Data} data @param {string} today @param {{ name: string }} args
 */
export function runView(data, today, { name }) {
  const all = [...viewsOf(data, 'tasks').map((v) => ({ ...v, side: 'tasks' })), ...viewsOf(data, 'notes').map((v) => ({ ...v, side: 'notes' }))];
  const wanted = normalize(String(name ?? '').trim());
  const view = all.find((v) => normalize(v.name) === wanted);
  if (!view) throw new UserError(`There is no view “${name}”. Views: ${all.map((v) => `${v.name} (${v.side})`).join(', ')}.`);
  const notes = view.side === 'notes';
  const groups = buildGroups(data, view.config, today, notes ? { items: data.notes, sort: (items) => sortNotes(items, view.config.sortBy) } : {});
  return {
    view: view.name,
    side: view.side,
    groups: groups.map((g) => ({
      ...(g.label ? { group: g.label } : {}),
      items: g.tasks.map((item) => (notes ? noteOut(data, /** @type {any} */ (item)) : taskOut(data, item, false))),
    })),
  };
}

/**
 * Finds notes without returning their text: totals, counts per Project and Owner, and for each
 * result its fields, dates, a few short snippets and its size in tokens.
 * @param {Data} data @param {string} today
 * @param {{ query?: string, fields?: Record<string, string | string[]>, missing?: string[], since?: string, until?: string,
 *   pinned?: boolean, limit?: number }} args
 */
export function searchNotes(data, today, args = {}) {
  const query = parseQuery(args.query ?? '', today);
  const byFields = fieldFilter(data, args.fields, today);
  const missing = missingFilter(data, args.missing);
  const notes = [...data.notes]
    .filter((n) => !n.draft)
    .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0))
    .filter((n) => byFields(n) && missing(n))
    .filter((n) => (args.since ? n.updated.slice(0, 10) >= args.since : true))
    .filter((n) => (args.until ? n.updated.slice(0, 10) <= args.until : true))
    .filter((n) => (args.pinned === undefined ? true : n.pinned === args.pinned));
  const ranked = rankItems(notes, query, data).map((r) => r.item);
  const limit = Math.min(Math.max(1, args.limit ?? SEARCH_LIMIT), SEARCH_MAX);

  /** @type {Record<string, Record<string, number>>} */
  const facets = {};
  for (const fieldId of ['project', 'owner']) {
    const field = data.fields.find((f) => f.id === fieldId);
    if (!field) continue;
    const counts = {};
    for (const note of ranked) {
      const labels = valuesOf(note, fieldId).map((id) => field.options.find((o) => o.id === id)?.label ?? '');
      for (const label of labels.length ? labels : [`(no ${field.name.toLowerCase()})`]) counts[label] = (counts[label] ?? 0) + 1;
    }
    facets[field.name] = counts;
  }

  return {
    total: ranked.length,
    totalTokens: ranked.reduce((sum, n) => sum + tokens(noteToFile(data, n)), 0),
    facets,
    notes: ranked.slice(0, limit).map((note) => {
      const found = snippets(note.body, query, { max: 3, width: 200 });
      return { ...noteOut(data, note), ...(found.length ? { snippets: found } : { excerpt: clip(firstLine(note.body), 160) }) };
    }),
    ...(ranked.length > limit ? { more: ranked.length - limit } : {}),
  };
}

/** The first non-empty line of a body, without Markdown marks. @param {string} body */
function firstLine(body) {
  const line = body.split('\n').find((l) => l.trim() && !/^#{1,6}\s/.test(l)) ?? '';
  return line.replace(/^\s*([-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, '').trim();
}

/**
 * Up to 5 notes: whole (Markdown) or only the sections that match a query.
 * @param {Data} data @param {string} today
 * @param {{ ids: string[], mode?: 'full' | 'sections', query?: string }} args
 */
export function getNotes(data, today, { ids, mode = 'full', query }) {
  if (!Array.isArray(ids) || !ids.length) throw new UserError('Give the ids of the notes to read (from search_notes).');
  if (ids.length > MAX_NOTES_PER_READ) {
    throw new UserError(`At most ${MAX_NOTES_PER_READ} notes per call. Ask the user which notes they want read (or read them in batches they agree to).`);
  }
  const parsed = parseQuery(query ?? '', today);
  if (mode === 'sections' && !parsed.terms.length) throw new UserError('mode "sections" needs a query with words to look for.');
  return {
    notes: ids.map((id) => {
      const note = getNote(data, id);
      if (!note) throw new UserError(`No note with id ${id}.`);
      const head = { id: note.id, title: note.title, fields: valuesOut(data, note), created: note.created, edited: note.updated };
      if (mode !== 'sections') return { ...head, markdown: note.body };
      const found = sectionsOf(note.body).filter((s) => parsed.terms.some((t) => normalize(s).includes(t)));
      return { ...head, sections: found, ...(found.length ? {} : { note: 'No section matches.' }) };
    }),
  };
}

/**
 * A body split into sections: from each heading to the next one. Text before the first heading is
 * a section too. Without headings, paragraphs (separated by a blank line) are the sections.
 * @param {string} body
 */
export function sectionsOf(body) {
  const lines = body.split('\n');
  const headings = lines.some((l) => /^#{1,6}\s/.test(l));
  /** @type {string[][]} */
  const sections = [[]];
  for (const line of lines) {
    const starts = headings ? /^#{1,6}\s/.test(line) : !line.trim();
    if (starts && sections.at(-1)?.some((l) => l.trim())) sections.push([]);
    if (headings || line.trim()) sections.at(-1)?.push(line);
  }
  return sections.map((s) => s.join('\n').trim()).filter(Boolean);
}

