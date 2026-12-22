// The MCP server's read tools: what they return for the data in the folder.
// Pure functions: they take the loaded data and return plain objects (sent as JSON).

import { yogurtId } from '../src/meetings.js';
import { valuesOf } from '../src/model.js';
import { getNote, noteToFile, sortNotes } from '../src/notes.js';
import { buildGroups, sortTasks, viewsOf } from '../src/query.js';
import { normalize, parseQuery, rankItems, snippets } from '../src/search.js';
import { UserError, clip, fieldFilter, missingFilter, taskOut, tokens, valuesOut } from './common.js';
import { PARTS, meetingView } from './meetings.js';
import { meFromGlossary, summaryFormat } from './summary-format.js';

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

/** @typedef {ReturnType<typeof meetingView>} View */
/** @typedef {NonNullable<ReturnType<View['meetingOf']>>} Shown */

/**
 * A note as listed (no body). A meeting note: `tokens` is the user's notes, and `meeting` says
 * when it was, who came, and the size of its summary and transcript (and whose they are).
 * @param {Data} data @param {Note} note @param {View} view
 */
function noteOut(data, note, view) {
  const shown = view.meetingOf(note);
  return {
    id: note.id,
    title: (shown && yogurtId(note) ? shown.meeting.title : note.title) || note.title,
    fields: valuesOut(data, note),
    ...(note.pinned ? { pinned: true } : {}),
    created: note.created,
    edited: note.updated,
    tokens: shown ? tokens(shown.notes) : tokens(noteToFile(data, note)),
    ...(shown ? { meeting: meetingOut(shown) } : {}),
  };
}

/** "2026-12-21T14:00" in the meeting's local time, as Yogurt writes it. @param {number | null} ms */
function localTime(ms) {
  if (ms === null) return undefined;
  const d = new Date(ms);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** @param {Shown} shown */
function meetingOut(shown) {
  const { meeting } = shown;
  const from = { ai: 'AI (summary by TuDú MCP)', user: 'the user (edited in TuDú)', yogurt: 'Yogurt' };
  const part = (kind) => ({ from: from[kind === 'summary' ? shown.summaryFrom : shown.yours.transcript ? 'user' : 'yogurt'], tokens: tokens(shown[kind]) });
  return {
    title: meeting.title,
    ...(meeting.start !== null ? { start: localTime(meeting.start) } : {}),
    ...(meeting.end !== null ? { end: localTime(meeting.end) } : {}),
    ...(meeting.attendees.length ? { attendees: meeting.attendees } : {}),
    summary: part('summary'),
    transcript: part('transcript'),
  };
}

/** What a note costs to read by default: the note, or a meeting's notes and summary. @param {Data} data @param {Note} note @param {View} view */
function readTokens(data, note, view) {
  const shown = view.meetingOf(note);
  return shown ? tokens(shown.notes) + tokens(shown.summary) : tokens(noteToFile(data, note));
}

/**
 * A saved view's items, grouped as the view groups them.
 * @param {Data} data @param {string} today @param {{ name: string }} args
 */
export function runView(data, today, { name }, own = {}) {
  const all = [...viewsOf(data, 'tasks').map((v) => ({ ...v, side: 'tasks' })), ...viewsOf(data, 'notes').map((v) => ({ ...v, side: 'notes' }))];
  const wanted = normalize(String(name ?? '').trim());
  const view = all.find((v) => normalize(v.name) === wanted);
  if (!view) throw new UserError(`There is no view “${name}”. Views: ${all.map((v) => `${v.name} (${v.side})`).join(', ')}.`);
  const notes = view.side === 'notes';
  const meetings = meetingView(data, own);
  const groups = buildGroups(data, view.config, today, notes ? { items: meetings.listed(), sort: (items) => sortNotes(items, view.config.sortBy) } : {});
  return {
    view: view.name,
    side: view.side,
    groups: groups.map((g) => ({
      ...(g.label ? { group: g.label } : {}),
      items: g.tasks.map((item) => (notes ? noteOut(data, /** @type {any} */ (item), meetings) : taskOut(data, item, false))),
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
export function searchNotes(data, today, args = {}, own = {}) {
  const query = parseQuery(args.query ?? '', today);
  const byFields = fieldFilter(data, args.fields, today);
  const missing = missingFilter(data, args.missing);
  // A meeting once, found also by its summary and transcript (the user's copies when they have them).
  const view = meetingView(data, own);
  const notes = view
    .listed()
    .map((n) => view.searchable(n))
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
    totalTokens: ranked.reduce((sum, n) => sum + readTokens(data, n, view), 0),
    facets,
    notes: ranked.slice(0, limit).map((note) => {
      const shown = view.meetingOf(note);
      const found = shown
        ? [
            ...snippets(shown.notes, query, { max: 3, width: 200 }),
            ...snippets(shown.yogurtNotes, query, { max: 3, width: 200 }).map((t) => `[Typed in Yogurt] ${t}`),
            ...snippets(shown.summary, query, { max: 3, width: 200 }).map((t) => `[Summary] ${t}`),
            ...snippets(shown.transcript, query, { max: 3, width: 200 }).map((t) => `[Transcript] ${t}`),
          ].slice(0, 3)
        : snippets(note.body, query, { max: 3, width: 200 });
      const excerpt = shown ? firstLine(shown.notes) || firstLine(shown.summary) : firstLine(note.body);
      return { ...noteOut(data, note, view), ...(found.length ? { snippets: found } : { excerpt: clip(excerpt, 160) }) };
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
 * Up to 5 notes: whole (Markdown) or only the sections that match a query. A meeting note also has
 * what was typed in Yogurt (with the user's notes), its Summary and Transcript (`parts`): by default the user's notes and the summary when whole (the
 * transcript is long: only when asked for), all three when looking for sections.
 * @param {Data} data @param {string} today
 * @param {{ ids: string[], mode?: 'full' | 'sections', query?: string, parts?: string[] }} args
 * @param {import('./meetings.js').OwnTexts} [own]
 */
export function getNotes(data, today, { ids, mode = 'full', query, parts }, own = {}) {
  if (!Array.isArray(ids) || !ids.length) throw new UserError('Give the ids of the notes to read (from search_notes).');
  if (ids.length > MAX_NOTES_PER_READ) {
    throw new UserError(`At most ${MAX_NOTES_PER_READ} notes per call. Ask the user which notes they want read (or read them in batches they agree to).`);
  }
  const parsed = parseQuery(query ?? '', today);
  if (mode === 'sections' && !parsed.terms.length) throw new UserError('mode "sections" needs a query with words to look for.');
  const unknown = (parts ?? []).filter((p) => !PARTS.includes(/** @type {any} */ (p)));
  if (unknown.length) throw new UserError(`Unknown part ${unknown.join(', ')}: use ${PARTS.join(', ')}.`);
  const view = meetingView(data, own);
  const matches = (text) => sectionsOf(text).filter((s) => parsed.terms.some((t) => normalize(s).includes(t)));
  return {
    notes: ids.map((id) => {
      const found = getNote(data, id);
      if (!found) throw new UserError(`No note with id ${id}.`);
      const note = view.resolve(found); // Yogurt's file of a joined meeting: the user's note
      const shown = view.meetingOf(note);
      const { tokens: _size, ...out } = noteOut(data, note, view);
      const head = { ...out, created: note.created, edited: note.updated };
      if (!shown) {
        if (mode !== 'sections') return { ...head, markdown: note.body };
        const sections = matches(note.body);
        return { ...head, sections, ...(sections.length ? {} : { note: 'No section matches.' }) };
      }
      const wanted = parts?.length ? parts : mode === 'sections' ? [...PARTS] : ['notes', 'summary'];
      const typed = wanted.includes('notes'); // what was typed in Yogurt, when not in the notes yet
      const text = { notes: shown.notes, summary: shown.summary, transcript: shown.transcript };
      if (mode === 'sections') {
        const sections = [
          ...wanted.flatMap((part) => matches(text[part]).map((t) => ({ part, text: t }))),
          ...(typed ? matches(shown.yogurtNotes).map((t) => ({ part: 'typed in Yogurt', text: t })) : []),
        ];
        return { ...head, sections, ...(sections.length ? {} : { note: 'No section matches.' }) };
      }
      return {
        ...head,
        ...(wanted.includes('notes') ? { markdown: shown.notes } : {}),
        ...(typed && shown.yogurtNotes ? { typedInYogurt: shown.yogurtNotes } : {}),
        ...(wanted.includes('summary') ? { summary: shown.summary } : {}),
        ...(wanted.includes('transcript') ? { transcript: shown.transcript } : {}),
        ...(!wanted.includes('transcript') && shown.transcript.trim()
          ? { transcriptLeftOut: `The transcript (about ${tokens(shown.transcript)} tokens) wasn't included. Read it with parts ["transcript"] if the user wants it.` }
          : {}),
      };
    }),
  };
}

export const GLOSSARY_TITLE = 'Glosario de reuniones';

/**
 * The meetings waiting for an AI summary (see docs/specs/meeting-summaries.md): their transcript
 * has never been summarized by TuDú MCP, or changed since. No text, only sizes. Also the user's
 * glossary note (names and terms as they write them), whole, so every summary can use it, and the
 * format to write them in, with the user's name (`me`, else the glossary's "Yo:" line).
 * @param {Data} data @param {string} _today
 * @param {{ glossary?: string, me?: string, limit?: number }} args
 * @param {import('./meetings.js').OwnTexts} [own]
 */
export function listMeetingsToSummarize(data, _today, { glossary, me, limit } = {}, own = {}) {
  const view = meetingView(data, own);
  const waiting = view
    .listed()
    .map((note) => ({ note, shown: view.meetingOf(note) }))
    .filter((m) => m.shown?.wanted)
    .sort((a, b) => (a.shown?.meeting.start ?? 0) - (b.shown?.meeting.start ?? 0)); // oldest first
  const max = limit && limit > 0 ? limit : waiting.length;
  const title = normalize(String(glossary ?? GLOSSARY_TITLE).trim());
  const glossaryNote = view.listed().find((n) => !view.meetingOf(n) && normalize(n.title) === title);
  const name = String(me ?? '').trim() || (glossaryNote ? meFromGlossary(glossaryNote.body) : null);
  return {
    total: waiting.length,
    transcriptTokens: waiting.reduce((sum, m) => sum + tokens(m.shown?.transcript ?? ''), 0),
    meetings: waiting.slice(0, max).map(({ note, shown }) => {
      const s = /** @type {Shown} */ (shown);
      const { tokens: _size, meeting: _meeting, ...out } = noteOut(data, note, view);
      return {
        ...out,
        ...meetingOut(s),
        title: (yogurtId(note) ? s.meeting.title : note.title) || s.meeting.title,
        why: s.wanted === 'changed' ? 'the transcript changed since its AI summary' : 'no AI summary yet',
        summaryNow: s.summaryFrom === 'ai' ? 'an earlier AI summary' : s.summaryFrom === 'user' ? 'one edited by the user' : 'Yogurt’s',
        transcriptTokens: tokens(s.transcript),
      };
    }),
    ...(waiting.length > max ? { more: waiting.length - max } : {}),
    glossary: glossaryNote
      ? { title: glossaryNote.title, markdown: glossaryNote.body }
      : `No glossary: the user can keep one as a TuDú note titled “${glossary ?? GLOSSARY_TITLE}” (names, terms and how they’re written).`,
    me: name ?? `Unknown: the user's action items get no @Name. They can add a line “Yo: Name” to the glossary note.`,
    format: summaryFormat(name),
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

