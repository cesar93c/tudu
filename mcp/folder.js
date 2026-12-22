// The MCP server's access to the TuDú folder: read todos.json and notes/*.md, and write changes
// safely (backup first, atomic writes, nothing outside the folder).

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BACKUPS_DIR, backupName, backupsToRemove } from '../src/backups.js';
import { normalizeData, uid } from '../src/model.js';
import { yogurtId } from '../src/meetings.js';
import { ATTACHMENTS_DIR, NOTES_DIR, getNote, needsRename, noteFromFile, noteToFile, uniqueFileName } from '../src/notes.js';
import { UserError } from './common.js';
import { isOwnPath, ownFile } from './meetings.js';

const TODOS = 'todos.json';

/** todos.json content: everything but the notes (as the app writes it). @param {import('../src/model.js').Data} data */
export const tasksJson = (data) => JSON.stringify({ ...data, notes: undefined }, null, 2);

/**
 * The folder's data as the app would load it.
 * @param {string} root
 * @returns {{ root: string, data: import('../src/model.js').Data, json: string, times: Record<string, number | null>, texts: Record<string, string>,
 *   own: import('./meetings.js').OwnTexts, attachments: Set<string> }}
 *   times/texts: by relative path ("todos.json", "notes/Kickoff.md"). own: the user's copies of
 *   meeting summaries and transcripts the notes point to. attachments: the file names in
 *   notes/attachments/.
 */
export function loadFolder(root) {
  const file = join(root, TODOS);
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new UserError(`No todos.json in ${root}. Set TUDU_DIR to the folder you chose in TuDú.`);
  }
  const data = normalizeData(JSON.parse(raw));
  const times = { [TODOS]: statSync(file).mtimeMs };
  const texts = { [TODOS]: raw };
  data.notes = [];
  const seen = new Set();
  for (const name of noteFileNames(root)) {
    const path = `${NOTES_DIR}/${name}`;
    let text;
    let mtime;
    try {
      text = readFileSync(join(root, path), 'utf8');
      mtime = statSync(join(root, path)).mtimeMs;
    } catch {
      continue; // removed while reading
    }
    const note = noteFromFile(data, name, text, new Date(mtime).toISOString());
    // A file with no id (written by another app, or Yogurt's meeting files): one from its name, so
    // the id search_notes gives still finds it in the next call.
    if (!note.header.some((e) => e.key.toLowerCase() === 'id')) note.id = fileId(name);
    if (seen.has(note.id)) note.id = uid(); // a copy of a file: its own note, as in the app
    seen.add(note.id);
    data.notes.push(note);
    times[path] = mtime;
    texts[path] = text;
  }
  // The user's own copies of meeting summaries and transcripts (see meetings.js).
  /** @type {import('./meetings.js').OwnTexts} */
  const own = {};
  for (const note of data.notes) {
    for (const kind of /** @type {const} */ (['summary', 'transcript'])) {
      const pointer = note[kind];
      if (!isOwnPath(pointer) || pointer in own) continue;
      const path = ownFile(/** @type {string} */ (pointer));
      try {
        own[/** @type {string} */ (pointer)] = readFileSync(join(root, path), 'utf8');
        times[path] = statSync(join(root, path)).mtimeMs;
      } catch {
        own[/** @type {string} */ (pointer)] = null; // missing: Yogurt's is shown
      }
    }
  }
  return { root, data, json: tasksJson(data), times, texts, own, attachments: attachmentNames(root) };
}

/** The file names in notes/attachments/. @param {string} root */
function attachmentNames(root) {
  try {
    return new Set(readdirSync(join(root, NOTES_DIR, ATTACHMENTS_DIR)));
  } catch {
    return new Set();
  }
}

/** A stable id for a note file that has none: "file-" and a hash of its name (FNV-1a). @param {string} name */
export function fileId(name) {
  let hash = 0x811c9dc5;
  for (const char of name.toLowerCase()) hash = Math.imul(hash ^ /** @type {number} */ (char.codePointAt(0)), 0x01000193) >>> 0;
  return `file-${hash.toString(16).padStart(8, '0')}`;
}

/** @param {string} root */
function noteFileNames(root) {
  try {
    return readdirSync(join(root, NOTES_DIR), { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md') && !e.name.startsWith('.'))
      .map((e) => e.name);
  } catch {
    return [];
  }
}

/** Modified time of a file in the folder, or null. @param {string} root @param {string} path */
export function modifiedTime(root, path) {
  try {
    return statSync(inside(root, path)).mtimeMs;
  } catch {
    return null;
  }
}

/** An absolute path for `path`, refusing anything outside the folder. @param {string} root @param {string} path */
function inside(root, path) {
  const full = resolve(root, path);
  const rel = relative(resolve(root), full);
  if (!rel || isAbsolute(rel) || rel.split(sep).includes('..')) throw new UserError(`Refusing to touch ${path}: it's outside the TuDú folder.`);
  return full;
}

/** Writes through a temporary file in the same folder, then renames it into place. @param {string} full @param {string} text */
function writeAtomic(full, text) {
  mkdirSync(dirname(full), { recursive: true });
  const tmp = join(dirname(full), `.${Date.now()}-${process.pid}.tudu-tmp`);
  writeFileSync(tmp, text);
  renameSync(tmp, full);
}

/**
 * The files a changed `data` needs written: todos.json if it changed, and the given notes (named,
 * or renamed, as the app would). Doesn't write anything.
 * @param {ReturnType<typeof loadFolder>} loaded @param {string[]} noteIds
 * @returns {{ path: string, text: string, replaces?: string }[]}
 */
export function plannedWrites(loaded, noteIds) {
  const { data } = loaded;
  const writes = [];
  if (tasksJson(data) !== loaded.json) writes.push({ path: TODOS, text: tasksJson(data) });
  const taken = new Set(Object.keys(loaded.times).filter((p) => p.startsWith(`${NOTES_DIR}/`)).map((p) => p.slice(NOTES_DIR.length + 1).toLowerCase()));
  for (const id of new Set(noteIds)) {
    const note = getNote(data, id);
    if (!note) continue;
    // Yogurt rewrites its meeting files: changes go to the user's note instead (meetings.js).
    if (yogurtId(note)) throw new UserError(`Refusing to write ${NOTES_DIR}/${note.file}: it's Yogurt's meeting file. Nothing was written.`);
    let file = note.file;
    if (!file || needsRename(note)) {
      const others = new Set([...taken].filter((n) => n !== note.file?.toLowerCase()));
      file = uniqueFileName(note.title, others);
      taken.add(file.toLowerCase());
    }
    const replaces = note.file && note.file.toLowerCase() !== file.toLowerCase() ? `${NOTES_DIR}/${note.file}` : undefined;
    writes.push({ path: `${NOTES_DIR}/${file}`, text: noteToFile(data, { ...note, file, fileTitle: note.title }), ...(replaces ? { replaces } : {}) });
  }
  return writes;
}

/**
 * Backs up every file about to change (and todos.json), writes the new files, removes renamed
 * notes' old files, and prunes old backups. Returns the backup folder's name.
 * @param {string} root @param {{ path: string, text: string, replaces?: string }[]} writes @param {Date} [now]
 */
export function commit(root, writes, now = new Date()) {
  const paths = new Set([TODOS, ...writes.flatMap((w) => [w.path, w.replaces].filter((p) => p !== undefined))]);
  for (const path of paths) inside(root, path); // refuse before touching anything
  const existing = listBackups(root);
  const name = backupName(now, (n) => existing.includes(n));
  for (const path of paths) {
    let text;
    try {
      text = readFileSync(inside(root, path));
    } catch {
      continue; // a new file: nothing to back up
    }
    const target = join(root, BACKUPS_DIR, name, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  for (const write of writes) writeAtomic(inside(root, write.path), write.text);
  for (const write of writes) if (write.replaces) unlinkSync(inside(root, write.replaces));
  for (const old of backupsToRemove(listBackups(root), now)) rmSync(join(root, BACKUPS_DIR, old), { recursive: true, force: true });
  return name;
}

/** @param {string} root */
function listBackups(root) {
  try {
    return readdirSync(join(root, BACKUPS_DIR), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}
