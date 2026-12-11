// Where data lives.
//  1. A folder the user picks (File System Access API, Chromium browsers): todos.json in that folder,
//     and notes as Markdown files in its notes/ subfolder (images in notes/attachments/).
//  2. A copy of the tasks in this browser's localStorage, always kept up to date. It is a safety net
//     for the moment between a change and the file write, and the only storage in other browsers.
//     Without a folder, notes are kept in localStorage too, and their images in IndexedDB.

import { BACKUPS_DIR } from './backups.js';
import { ATTACHMENTS_DIR, NOTES_DIR } from './notes.js';
import { TASKS_WRITTEN_KEY } from './windows.js';

const FILE_NAME = 'todos.json';
const LOCAL_KEY = 'simple-todo:data';
const LOCAL_NOTES_KEY = 'simple-todo:notes';
const DB_NAME = 'simple-todo';
const DB_STORE = 'handles';
const DB_IMAGES = 'attachments';
const HANDLE_KEY = 'folder';

export const folderSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

// ---- IndexedDB (the only place a folder handle can be remembered) ----------

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      if (!db.objectStoreNames.contains(DB_IMAGES)) db.createObjectStore(DB_IMAGES);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idb(mode, action, storeName = DB_STORE) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const request = action(db.transaction(storeName, mode).objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** @returns {Promise<FileSystemDirectoryHandle | null>} */
export async function getSavedFolder() {
  if (!folderSupported) return null;
  try {
    return (await idb('readonly', (s) => s.get(HANDLE_KEY))) ?? null;
  } catch {
    return null;
  }
}

/** Asks the user to pick a folder and remembers it. */
export async function chooseFolder() {
  const handle = await window.showDirectoryPicker({ id: 'simple-todo', mode: 'readwrite', startIn: 'documents' });
  await idb('readwrite', (s) => s.put(handle, HANDLE_KEY));
  return handle;
}

export async function forgetFolder() {
  await idb('readwrite', (s) => s.delete(HANDLE_KEY));
}

/**
 * Checks (and optionally asks for) write permission. Asking needs a user click.
 * @param {FileSystemDirectoryHandle} handle @param {boolean} ask
 */
export async function hasPermission(handle, ask) {
  const options = { mode: 'readwrite' };
  if ((await handle.queryPermission(options)) === 'granted') return true;
  return ask && (await handle.requestPermission(options)) === 'granted';
}

/**
 * todos.json and its modified time.
 * @param {FileSystemDirectoryHandle} handle
 * @returns {Promise<{ data: unknown, lastModified: number } | null>} null if no file yet
 */
export async function readFolder(handle) {
  try {
    const file = await (await handle.getFileHandle(FILE_NAME)).getFile();
    return { data: JSON.parse(await file.text()), lastModified: file.lastModified };
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/** The modified time of todos.json, or null if there's none. @param {FileSystemDirectoryHandle} handle */
export async function folderModified(handle) {
  try {
    return (await (await handle.getFileHandle(FILE_NAME)).getFile()).lastModified;
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/**
 * Writes the file and returns its new modified time. createWritable() writes to a temporary file
 * and swaps it in on close(), so a crash mid-write never leaves a half-written todos.json.
 * @param {FileSystemDirectoryHandle} handle @param {object} data
 */
export async function writeFolder(handle, data) {
  const fileHandle = await handle.getFileHandle(FILE_NAME, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(JSON.stringify(data, null, 2));
  await writable.close();
  return (await fileHandle.getFile()).lastModified;
}

// ---- Notes in the folder -------------------------------------------------

/** @param {FileSystemDirectoryHandle} handle @param {boolean} create */
async function notesDir(handle, create) {
  try {
    return await handle.getDirectoryHandle(NOTES_DIR, { create });
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/**
 * The Markdown files in notes/, without reading them yet (the caller reads only what changed).
 * @param {FileSystemDirectoryHandle} handle
 * @returns {Promise<{ name: string, file: File }[]>}
 */
export async function listNoteFiles(handle) {
  const dir = await notesDir(handle, false);
  if (!dir) return [];
  const files = [];
  for await (const [name, entry] of /** @type {any} */ (dir).entries()) {
    if (entry.kind === 'file' && /\.md$/i.test(name) && !name.startsWith('.')) files.push({ name, file: await entry.getFile() });
  }
  return files;
}

/**
 * Writes a note file (atomically, like todos.json). Returns the file's new modified time.
 * @param {FileSystemDirectoryHandle} handle @param {string} name @param {string} text
 */
export async function writeNoteFile(handle, name, text) {
  const dir = /** @type {FileSystemDirectoryHandle} */ (await notesDir(handle, true));
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(text);
  await writable.close();
  return (await fileHandle.getFile()).lastModified;
}

/** A note file's text, or null if it isn't there. @param {FileSystemDirectoryHandle} handle @param {string} name */
export async function readNoteFile(handle, name) {
  try {
    const dir = await notesDir(handle, false);
    return dir ? await (await (await dir.getFileHandle(name)).getFile()).text() : null;
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/** A note file's modified time, or null if it isn't there. @param {FileSystemDirectoryHandle} handle @param {string} name */
export async function noteFileModified(handle, name) {
  try {
    const dir = await notesDir(handle, false);
    return dir ? (await (await dir.getFileHandle(name)).getFile()).lastModified : null;
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/** @param {FileSystemDirectoryHandle} handle @param {string} name */
export async function deleteNoteFile(handle, name) {
  const dir = await notesDir(handle, false);
  try {
    await dir?.removeEntry(name);
  } catch (error) {
    if (error?.name !== 'NotFoundError') throw error;
  }
}

/** @param {FileSystemDirectoryHandle} handle @param {boolean} create */
async function attachmentsDir(handle, create) {
  const dir = await notesDir(handle, create);
  if (!dir) return null;
  try {
    return await dir.getDirectoryHandle(ATTACHMENTS_DIR, { create });
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/** Names of the files in notes/attachments/. @param {FileSystemDirectoryHandle} handle */
export async function listAttachments(handle) {
  const dir = await attachmentsDir(handle, false);
  const names = new Set();
  if (!dir) return names;
  for await (const name of /** @type {any} */ (dir).keys()) names.add(name);
  return names;
}

/** @param {FileSystemDirectoryHandle} handle @param {string} name @param {Blob} blob */
export async function writeAttachment(handle, name, blob) {
  const dir = /** @type {FileSystemDirectoryHandle} */ (await attachmentsDir(handle, true));
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

/** @param {FileSystemDirectoryHandle} handle @param {string} name @returns {Promise<File | null>} */
export async function readAttachment(handle, name) {
  try {
    const dir = await attachmentsDir(handle, false);
    return dir ? await (await dir.getFileHandle(name)).getFile() : null;
  } catch {
    return null;
  }
}

// ---- Files TuDú provides in the folder (the MCP connector, tudu-mcp.mjs) ----------

/** A text file at the folder's top level, or null if it isn't there. @param {FileSystemDirectoryHandle} handle @param {string} name */
export async function readFolderText(handle, name) {
  try {
    return await (await (await handle.getFileHandle(name)).getFile()).text();
  } catch (error) {
    if (error?.name === 'NotFoundError') return null;
    throw error;
  }
}

/** @param {FileSystemDirectoryHandle} handle @param {string} name @param {string} text */
export async function writeFolderText(handle, name, text) {
  const writable = await (await handle.getFileHandle(name, { create: true })).createWritable();
  await writable.write(text);
  await writable.close();
}

// ---- Backups in the folder (.tudu-backups/<name>/) ----------------------------

/**
 * Writes files into one backup folder, keeping their relative paths ("todos.json", "notes/X.md").
 * @param {FileSystemDirectoryHandle} handle @param {string} name the backup folder's name
 * @param {{ path: string, text: string }[]} files
 */
export async function writeBackup(handle, name, files) {
  const root = await (await handle.getDirectoryHandle(BACKUPS_DIR, { create: true })).getDirectoryHandle(name, { create: true });
  for (const { path, text } of files) {
    const parts = path.split('/');
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle(/** @type {string} */ (parts.at(-1)), { create: true })).createWritable();
    await writable.write(text);
    await writable.close();
  }
}

/** Names of the backup folders. @param {FileSystemDirectoryHandle} handle @returns {Promise<string[]>} */
export async function listBackups(handle) {
  try {
    const dir = await handle.getDirectoryHandle(BACKUPS_DIR);
    const names = [];
    for await (const [name, entry] of /** @type {any} */ (dir).entries()) if (entry.kind === 'directory') names.push(name);
    return names;
  } catch (error) {
    if (error?.name === 'NotFoundError') return [];
    throw error;
  }
}

/** Deletes one backup folder and what's in it. @param {FileSystemDirectoryHandle} handle @param {string} name */
export async function removeBackup(handle, name) {
  const dir = await handle.getDirectoryHandle(BACKUPS_DIR);
  await dir.removeEntry(name, { recursive: true });
}

// ---- Notes in this browser (no folder) ---------------------------------------

/** @returns {{ name: string, text: string }[]} */
export function readLocalNotes() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_NOTES_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((n) => n && typeof n.name === 'string' && typeof n.text === 'string') : [];
  } catch {
    return [];
  }
}

/** @param {{ name: string, text: string }[]} files */
export function writeLocalNotes(files) {
  try {
    if (files.length) localStorage.setItem(LOCAL_NOTES_KEY, JSON.stringify(files));
    else localStorage.removeItem(LOCAL_NOTES_KEY);
  } catch (error) {
    throw new Error(error?.name === 'QuotaExceededError' ? 'This browser’s storage is full' : 'Could not save notes in this browser');
  }
}

/** @param {string} name @param {Blob} blob */
export async function putLocalAttachment(name, blob) {
  await idb('readwrite', (s) => s.put(blob, name), DB_IMAGES);
}

/** @param {string} name @returns {Promise<Blob | null>} */
export async function getLocalAttachment(name) {
  try {
    return (await idb('readonly', (s) => s.get(name), DB_IMAGES)) ?? null;
  } catch {
    return null;
  }
}

/** @returns {Promise<Set<string>>} */
export async function listLocalAttachments() {
  try {
    return new Set(await idb('readonly', (s) => s.getAllKeys(), DB_IMAGES));
  } catch {
    return new Set();
  }
}

// ---- localStorage --------------------------------------------------------

export function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** @param {object} data */
export function writeLocal(data) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(data));
  } catch {
    // Storage full or blocked: the folder (if any) still has the data.
  }
}

/**
 * Records that a TuDú window just wrote todos.json (its modified time), for the app's other windows:
 * a todos.json changed by another TuDú window is merged, not treated as another app's change.
 * @param {number} modified
 */
export function markTasksWritten(modified) {
  try {
    localStorage.setItem(TASKS_WRITTEN_KEY, String(modified));
  } catch {
    // Storage blocked: other windows treat the change as another app's (backed up, never lost).
  }
}

/** The modified time of todos.json as a TuDú window last wrote it, or null. */
export function tasksWrittenMark() {
  try {
    const value = Number(localStorage.getItem(TASKS_WRITTEN_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

// ---- Export / import -----------------------------------------------------

/** @param {object} data what to export (tasks data, plus note files as { name, text }) */
export function exportFile(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(blob),
    download: `todos-${new Date().toISOString().slice(0, 10)}.json`,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** @param {File} file */
export async function importFile(file) {
  return JSON.parse(await file.text());
}
