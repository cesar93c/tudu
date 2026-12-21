// Search for tasks and notes. Pure functions, used by the app's search box and the MCP server.
//
//   budget "kickoff deck" -draft #ClientX @Ana !high ^week
//
//   words          all must appear somewhere (title, field values, description, body, subtasks, comments)
//   "a phrase"     must appear as written
//   -word -"…"     must not appear
//   #project @owner !importance ^deadline   filters, as in quick add (underscores for spaces)
//     ^ accepts today, tomorrow, a weekday, YYYY-MM-DD, overdue, week (today to 7 days ahead), none
//
// Case and accents are ignored: "reunion" finds "Reunión".

import { addDays, isISODate, parseDateWord } from './dates.js';
import { getField, valuesOf } from './model.js';
import { parseImportance } from './quickadd.js';

/** @typedef {import('./model.js').Data} Data */
/**
 * @typedef {{ terms: string[], excluded: string[], projects: string[], owners: string[],
 *   importance: string[], deadline: { from?: string, to?: string, none?: boolean } | null }} Query
 *   (`terms` are words and phrases, normalized. `deadline` is an inclusive date range, or "no date".)
 */

/** Weights for where a term is found. */
const WEIGHT = { title: 3, value: 2, text: 1 };

/** Lower case without accents or other marks: "Reunión" → "reunion". @param {string} text */
export function normalize(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

/**
 * @param {string} text
 * @param {string} today YYYY-MM-DD
 * @returns {Query}
 */
export function parseQuery(text, today) {
  /** @type {Query} */
  const query = { terms: [], excluded: [], projects: [], owners: [], importance: [], deadline: null };
  for (const [, minus, quoted, token] of String(text ?? '').matchAll(/(-?)"([^"]*)"?|(\S+)/g)) {
    if (quoted !== undefined) {
      const phrase = normalize(quoted).replace(/\s+/g, ' ').trim();
      if (phrase) (minus ? query.excluded : query.terms).push(phrase);
      continue;
    }
    const sigil = token[0];
    const word = token.slice(1).replace(/_/g, ' ');
    if (token.length > 1 && sigil === '#') query.projects.push(normalize(word));
    else if (token.length > 1 && sigil === '@') query.owners.push(normalize(word));
    else if (token.length > 1 && sigil === '!' && parseImportance(word)) query.importance.push(normalize(word));
    else if (token.length > 1 && sigil === '^' && deadlineRange(word, today)) query.deadline = deadlineRange(word, today);
    else if (token.length > 1 && sigil === '-') query.excluded.push(normalize(token.slice(1)));
    else query.terms.push(normalize(token));
  }
  return query;
}

/** @param {string} word @param {string} today */
function deadlineRange(word, today) {
  const w = word.toLowerCase();
  if (w === 'overdue') return { to: addDays(today, -1) };
  if (w === 'week') return { from: today, to: addDays(today, 7) };
  if (w === 'none') return { none: true };
  const date = parseDateWord(w, today);
  return date ? { from: date, to: date } : null;
}

/** True when the query has nothing in it (everything matches). @param {Query} query */
export function isEmptyQuery(query) {
  return !query.terms.length && !query.excluded.length && !query.projects.length && !query.owners.length && !query.importance.length && !query.deadline;
}

/** Normalized labels of an item's values for a pick-list field. @param {any} item @param {Data} data @param {string} fieldId */
function labelsOf(item, data, fieldId) {
  const field = getField(data, fieldId);
  if (!field) return [];
  return valuesOf(item, fieldId).map((id) => normalize(field.options.find((o) => o.id === id)?.label ?? ''));
}

/**
 * The searchable text of a task or a note, normalized, by weight.
 * @param {any} item a task, or a note (body, no description, subtasks or comments)
 * @param {Data} data
 */
function textsOf(item, data) {
  const values = data.fields.flatMap((f) =>
    f.type === 'select' ? labelsOf(item, data, f.id) : f.type === 'text' ? [normalize(String(item.values?.[f.id] ?? ''))] : [],
  );
  // `searchText`: more text found with the item that isn't part of it (a meeting's summary and
  // transcript, for the note joined to it; set by the notes list, never saved).
  const text = [item.description ?? '', item.body ?? '', item.searchText ?? '', ...(item.subtasks ?? []).map((s) => s.title), ...(item.comments ?? []).map((c) => c.text)];
  return { title: normalize(item.title), values, text: text.map(normalize) };
}

/**
 * Whether an item matches, and how well: null if it doesn't, else a score (higher is better).
 * Each word or phrase scores by the best place it's found: title, then field values, then the rest.
 * @param {any} item a task or a note
 * @param {Query} query
 * @param {Data} data
 * @returns {number | null}
 */
export function scoreItem(item, query, data) {
  if (query.projects.some((p) => !labelsOf(item, data, 'project').includes(p))) return null;
  if (query.owners.some((o) => !labelsOf(item, data, 'owner').includes(o))) return null;
  if (query.importance.length) {
    const ids = valuesOf(item, 'importance');
    const labels = labelsOf(item, data, 'importance');
    if (query.importance.some((w) => !ids.includes(/** @type {string} */ (parseImportance(w))) && !labels.includes(w))) return null;
  }
  if (query.deadline) {
    const date = item.values?.deadline;
    const { from, to, none } = query.deadline;
    if (none ? isISODate(date) : !isISODate(date) || (from && date < from) || (to && date > to)) return null;
  }
  if (!query.terms.length && !query.excluded.length) return 0;
  const texts = textsOf(item, data);
  const all = [texts.title, ...texts.values, ...texts.text];
  if (query.excluded.some((term) => all.some((t) => t.includes(term)))) return null;
  let score = 0;
  for (const term of query.terms) {
    const weight = texts.title.includes(term)
      ? WEIGHT.title
      : texts.values.some((t) => t.includes(term))
        ? WEIGHT.value
        : texts.text.some((t) => t.includes(term))
          ? WEIGHT.text
          : 0;
    if (!weight) return null;
    score += weight;
  }
  return score;
}

/** The last query parsed, so filtering a long list parses it once. */
let cached = { text: '', today: '', query: parseQuery('', '') };

/**
 * True if the item matches the search text (used by the app's search box).
 * @param {any} item @param {string} text @param {Data} data @param {string} today
 */
export function matchesSearch(item, text, data, today) {
  if (!text?.trim()) return true;
  if (cached.text !== text || cached.today !== today) cached = { text, today, query: parseQuery(text, today) };
  return scoreItem(item, cached.query, data) !== null;
}

/**
 * The items that match, best first. Items with the same score keep the order given
 * (pass tasks in list order, notes most recently edited first).
 * @template T
 * @param {T[]} items @param {Query} query @param {Data} data
 * @returns {{ item: T, score: number }[]}
 */
export function rankItems(items, query, data) {
  return items
    .map((item) => ({ item, score: scoreItem(item, query, data) }))
    .filter((r) => r.score !== null)
    .sort((a, b) => /** @type {number} */ (b.score) - /** @type {number} */ (a.score));
}

/**
 * Short passages of `text` around the query's words: each matching line with up to one non-empty
 * line on each side, cut to about `width` characters. Lines already shown aren't repeated.
 * @param {string} text @param {Query} query
 * @param {{ max?: number, width?: number }} [options]
 * @returns {string[]}
 */
export function snippets(text, query, { max = 3, width = 200 } = {}) {
  if (!query.terms.length || !text) return [];
  const lines = text.split('\n');
  const normalized = lines.map(normalize);
  const used = new Set();
  /** @type {string[]} */
  const result = [];
  for (let i = 0; i < lines.length && result.length < max; i++) {
    if (used.has(i)) continue;
    const term = query.terms.find((t) => normalized[i].includes(t));
    if (!term) continue;
    const at = normalized[i].indexOf(term);
    const line = cut(lines[i].trim(), at - (lines[i].length - lines[i].trimStart().length), term.length, width);
    used.add(i);
    let budget = width - line.length;
    const prev = nearest(lines, i, -1);
    const next = nearest(lines, i, 1);
    const parts = [line];
    if (prev >= 0 && !used.has(prev) && budget > 20) {
      const t = tail(lines[prev].trim(), Math.floor(budget / 2));
      parts.unshift(t);
      used.add(prev);
      budget -= t.length;
    }
    if (next >= 0 && !used.has(next) && budget > 20) {
      parts.push(head(lines[next].trim(), budget));
      used.add(next);
    }
    result.push(parts.join('\n'));
  }
  return result;
}

/** Index of the nearest non-empty line before (-1) or after (1) line i, or -1. */
function nearest(lines, i, step) {
  for (let j = i + step; j >= 0 && j < lines.length; j += step) if (lines[j].trim()) return j;
  return -1;
}

/** A window of `width` characters around position `at` (length `len`), with … where it was cut. */
function cut(line, at, len, width) {
  if (line.length <= width) return line;
  const start = Math.max(0, Math.min(at - Math.floor((width - len) / 2), line.length - width));
  return `${start > 0 ? '…' : ''}${line.slice(start, start + width)}${start + width < line.length ? '…' : ''}`;
}

const head = (line, width) => (line.length <= width ? line : `${line.slice(0, width)}…`);
const tail = (line, width) => (line.length <= width ? line : `…${line.slice(line.length - width)}`);
