// Notes: one Markdown file per note, with a YAML header holding its fields.
// Pure functions: turn files into notes and back, name files, sort. No DOM, no file access.
//
//   ---
//   id: 7f3a…
//   title: Kickoff
//   created: 2026-11-28T10:14:00.000Z
//   updated: 2026-11-28T10:20:00.000Z
//   pinned: false
//   project: [ClientX]        ← pick-list values by label (a list when the field allows several)
//   owner: Ana
//   aliases: [kick]           ← keys TuDú doesn't use are kept as they were
//   meeting: 6c1f…            ← joined to a meeting recorded by Yogurt (see meetings.js)
//   summary: attachments/…    ← the user's own copy of its summary (transcript: likewise)
//   summary-by: tudu-mcp      ← the summary was written by AI (summary-of: which transcript; summary-at: when)
//   ---
//
//   ## Decisions …

import { isISODate } from './dates.js';
import { buildHeader, parseHeader, splitFrontmatter } from './frontmatter.js';
import { ensureOption, getField, uid, valuesOf } from './model.js';

/**
 * @typedef {import('./frontmatter.js').Entry & { fieldId?: string, readValue?: unknown }} HeaderEntry
 *   (`fieldId` marks an entry read into a field, so a renamed or deleted field updates the file;
 *   `readValue` is what TuDú would write for it, so an unchanged value keeps its original lines.)
 * @typedef {{ id: string, title: string, body: string, created: string, updated: string, pinned: boolean,
 *   values: Record<string, string | string[]>, file: string | null, fileTitle: string | null,
 *   header: HeaderEntry[], draft?: boolean, meeting?: string, summary?: string, summaryMark?: SummaryMark, transcript?: string, yogurtNotesAdded?: string,
 *   notMeeting?: string[] }} Note
 *   (`file`: its file name in notes/, null until first saved. `fileTitle`: the title the file was named
 *   after, so only a title the user changes renames the file. `header`: the header as read.
 *   `draft`: a new note nothing was written in yet; it isn't saved, and is dropped if closed empty.
 *   `meeting`: the Yogurt meeting it's joined to; `summary` / `transcript`: the user's own copy of
 *   the meeting's summary or transcript (edited, or a transcript pasted), used instead of Yogurt's
 *   (a path like "attachments/x-transcript.md"); `summaryMark`: the summary was written by AI
 *   (by whom, of which transcript, when); `notMeeting`: meetings never to suggest for it. See
 *   meetings.js.)
 * @typedef {{ by: string, of: string, at: string }} SummaryMark
 */

export const NOTES_DIR = 'notes';
export const ATTACHMENTS_DIR = 'attachments';
const NOTE_KEYS = ['id', 'title', 'created', 'updated', 'pinned', 'meeting', 'summary', 'summary-by', 'summary-of', 'summary-at', 'transcript', 'yogurt-notes-added', 'not-meeting'];

/** Fields notes use: exactly the same as tasks. @param {import('./model.js').Data} data */
export function noteFields(data) {
  return data.fields;
}

/** The header key for a field: its name in lower case ("Project" → "project"). */
const keyOf = (field) => field.name.trim().toLowerCase();

/** Fields stored in the header: a field named like one of TuDú's own keys (Title, Id…) is left out. */
const headerFields = (data) => noteFields(data).filter((f) => !NOTE_KEYS.includes(keyOf(f)));

/**
 * Reads a note file. Unknown pick-list labels in the header are added to the field (this changes `data`).
 * @param {import('./model.js').Data} data
 * @param {string} fileName e.g. "Kickoff.md"
 * @param {string} text
 * @param {string} [fallbackDate] for files without dates, e.g. the file's modified time
 * @returns {Note}
 */
export function noteFromFile(data, fileName, text, fallbackDate = new Date(0).toISOString()) {
  const { header, body } = splitFrontmatter(text);
  /** @type {HeaderEntry[]} */
  const entries = header ? parseHeader(header) : [];
  const get = (key) => entries.find((e) => e.key.toLowerCase() === key)?.value;
  const str = (v) => (typeof v === 'string' && v ? v : null);
  const baseName = fileName.replace(/\.md$/i, '');

  /** @type {Record<string, string | string[]>} */
  const values = {};
  for (const field of headerFields(data)) {
    const entry = entries.find((e) => e.key.toLowerCase() === keyOf(field) && e.value !== undefined);
    if (!entry) continue;
    const list = (Array.isArray(entry.value) ? entry.value : [entry.value]).filter((v) => typeof v === 'string' && v.trim());
    if (!list.length) continue;
    // Several values in a field that holds one: TuDú shows the first and leaves the line as it is.
    if (field.type === 'select') {
      const ids = list.map((label) => ensureOption(data, field.id, label)?.id).filter(Boolean);
      if (!ids.length) continue;
      values[field.id] = field.multiple ? [...new Set(ids)] : ids[0];
    } else if (field.type === 'date') {
      const date = list[0].slice(0, 10);
      if (!isISODate(date)) continue;
      values[field.id] = date;
    } else {
      values[field.id] = list[0];
    }
    entry.fieldId = field.id;
    entry.readValue = headerValue(field, { values });
  }

  const title = str(get('title')) ?? baseName;
  const created = str(get('created')) ?? fallbackDate;
  const meeting = str(get('meeting'));
  const summary = str(get('summary'));
  const summaryBy = str(get('summary-by'));
  const summaryOf = str(get('summary-of'));
  const transcript = str(get('transcript'));
  const yogurtNotesAdded = str(get('yogurt-notes-added'));
  const declined = get('not-meeting');
  const notMeeting = (Array.isArray(declined) ? declined : [declined]).filter((v) => typeof v === 'string' && v.trim());
  return {
    id: str(get('id')) ?? uid(),
    title,
    body,
    created,
    updated: str(get('updated')) ?? created,
    pinned: get('pinned') === true,
    values,
    file: fileName,
    fileTitle: title,
    header: entries,
    ...(meeting ? { meeting } : {}),
    ...(summary ? { summary } : {}),
    ...(summaryBy && summaryOf ? { summaryMark: { by: summaryBy, of: summaryOf, at: str(get('summary-at')) ?? '' } } : {}),
    ...(transcript ? { transcript } : {}),
    ...(yogurtNotesAdded ? { yogurtNotesAdded } : {}),
    ...(notMeeting.length ? { notMeeting } : {}),
  };
}

/**
 * The file text for a note: its header (unknown keys kept) and body.
 * @param {import('./model.js').Data} data @param {Note} note
 */
export function noteToFile(data, note) {
  const fields = headerFields(data);
  /** @type {Array<[string, string | boolean | string[] | null]>} */
  const owned = [
    ['id', note.id],
    ['title', note.title],
    ['created', note.created],
    ['updated', note.updated],
    ['pinned', note.pinned],
    ['meeting', note.meeting ?? null],
    ['summary', note.summary ?? null],
    ['summary-by', note.summaryMark?.by ?? null],
    ['summary-of', note.summaryMark?.of ?? null],
    ['summary-at', note.summaryMark?.at || null],
    ['transcript', note.transcript ?? null],
    ['yogurt-notes-added', note.yogurtNotesAdded ?? null],
    ['not-meeting', note.notMeeting?.length ? note.notMeeting : null],
  ];
  const kept = new Set();
  for (const field of fields) {
    const key = keyOf(field);
    const value = headerValue(field, note);
    const entry = note.header.find((e) => e.key.toLowerCase() === key);
    // A value TuDú couldn't read (a nested list, "next week" in a date field…) stays as written
    // until the user sets one; a value read and not changed keeps its original lines.
    if (entry && !entry.fieldId && value === null) kept.add(key);
    else if (entry?.fieldId === field.id && JSON.stringify(entry.readValue) === JSON.stringify(value)) kept.add(key);
    else owned.push([key, value]);
  }
  // Entries read into a field that was since renamed or deleted are rewritten under the new name, or dropped.
  const ownedKeys = new Set(owned.map(([k]) => k.toLowerCase()));
  const drop = (entry) => Boolean(entry.fieldId) && !ownedKeys.has(entry.key.toLowerCase()) && !kept.has(entry.key.toLowerCase());
  const header = buildHeader(note.header, owned, drop);
  const body = note.body.replace(/\s+$/, '');
  return `---\n${header.join('\n')}\n---\n\n${body}${body ? '\n' : ''}`;
}

/** @param {import('./model.js').Field} field @param {{ values: Note['values'] }} note */
function headerValue(field, note) {
  const ids = valuesOf(note, field.id);
  if (!ids.length) return null;
  if (field.type !== 'select') return ids[0];
  const labels = ids.map((id) => field.options.find((o) => o.id === id)?.label).filter(Boolean);
  if (!labels.length) return null;
  return field.multiple ? labels : labels[0];
}

// ---- Notes in the data ----------------------------------------------------

/** @param {import('./model.js').Data} data @param {{ title: string, values?: Record<string, string | string[]> }} input */
export function addNote(data, { title, values = {} }) {
  const now = new Date().toISOString();
  /** @type {Note} */
  const note = { id: uid(), title: title.trim(), body: '', created: now, updated: now, pinned: false, values: {}, file: null, fileTitle: null, header: [] };
  for (const [fieldId, value] of Object.entries(values)) {
    const field = getField(data, fieldId);
    if (field) note.values[fieldId] = value;
  }
  data.notes.push(note);
  return note;
}

/** @param {import('./model.js').Data} data @param {string} id */
export function getNote(data, id) {
  return data.notes.find((n) => n.id === id);
}

/** @param {import('./model.js').Data} data @param {string} id */
export function removeNote(data, id) {
  data.notes = data.notes.filter((n) => n.id !== id);
}

/** The title of a note started without one: "2026-11-28 14:05" (local time). @param {Date} date */
export function defaultNoteTitle(date) {
  const two = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * Pinned first, then newest first: most recently edited, or most recently created.
 * @param {Note[]} notes @param {'updated' | 'created'} [by]
 */
export function sortNotes(notes, by = 'updated') {
  const key = by === 'created' ? 'created' : 'updated';
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0));
}

/**
 * First line of text for a list row: skips headings that repeat the title, strips Markdown marks.
 * @param {Note} note
 */
export function excerpt(note) {
  for (const raw of note.body.split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) continue; // a Monostyled block's fence; its text comes next
    const line = raw
      .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_~`]{1,3}([^*_~`]+)[*_~`]{1,3}/g, '$1')
      .replace(/(?<!\\)==(?=\S)([^=\n]*?[^\s\\])==/g, '$1')
      .replace(/<\/?u>/gi, '')
      .replace(/\\([\\`*_[\]~#>+\-.!&<=])/g, '$1')
      .trim();
    if (line && line !== '---' && line.toLowerCase() !== note.title.trim().toLowerCase()) return line;
  }
  return '';
}

// ---- File names -------------------------------------------------------------

/** A title as a file name: characters not allowed on Mac/Windows/iCloud replaced. @param {string} title */
export function safeFileBase(title) {
  const clean = title
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s]+$/g, '')
    .slice(0, 120)
    .trim();
  return clean || 'Untitled';
}

/**
 * A free file name for a title: "Kickoff.md", or "Kickoff 2.md" when taken (case-insensitive).
 * @param {string} title @param {Iterable<string>} taken existing file names
 */
export function uniqueFileName(title, taken) {
  const used = new Set([...taken].map((n) => n.toLowerCase()));
  const base = safeFileBase(title);
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${base}.md` : `${base} ${n}.md`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** True when a note's title was changed since its file was named, so the file should be renamed. @param {Note} note */
export function needsRename(note) {
  return Boolean(note.file) && note.fileTitle !== null && safeFileBase(note.title) !== safeFileBase(note.fileTitle);
}

/** "Kickoff ClientX.md" → "kickoff-clientx": safe in Markdown links without escaping. @param {string} text */
export function slug(text) {
  return (
    text
      .replace(/\.md$/i, '')
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'note'
  );
}

const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/heic': 'heic', 'image/avif': 'avif' };

/**
 * A free name for an image added to a note: "kickoff-clientx-1.png", "-2"…
 * @param {Note} note @param {{ type: string, name?: string }} file @param {(name: string) => boolean} exists
 */
export function attachmentName(note, file, exists) {
  const fromName = /\.([a-z0-9]{2,5})$/i.exec(file.name ?? '')?.[1]?.toLowerCase();
  const ext = IMAGE_EXTENSIONS[file.type] ?? fromName ?? 'png';
  const base = slug(note.file ?? note.title);
  for (let n = 1; ; n++) {
    const name = `${base}-${n}.${ext}`;
    if (!exists(name)) return name;
  }
}

/** The image files a note's body links to inside attachments/. @param {string} body */
export function attachmentsIn(body) {
  return [...body.matchAll(/!\[[^\]]*\]\(<?attachments\/([^)\s>]+)>?\)/g)].map((m) => {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1]; // a stray "%": use the name as written
    }
  });
}
