// Holds the app state, notifies the UI on change, and saves (debounced) to the folder.
//
// Tasks, fields and views are saved together as todos.json. Notes live in the same `data` object
// in memory (so filters, grouping and field edits treat them like tasks) but are saved as one
// Markdown file each: after every change, each note is turned into its file text and only files
// whose text changed are written. Reading a file records its text the same way, so opening TuDú
// never rewrites a file another app made.
//
// File safety rules (notes are files other apps may own too):
//   - A file is only deleted when its note was deleted, or after its renamed copy was written,
//     and never while another note uses that name. Names are compared ignoring case, as macOS does.
//   - A new file name never takes a name already on disk.
//   - Two files with the same id (a copy made in Finder or Obsidian) become two notes.
//
// Other apps (the MCP server, Obsidian, iCloud) may change the same files while TuDú is open:
//   - On focus, todos.json is reloaded if it changed, and note files are re-read (rescanNotes).
//   - A file that changed on disk since TuDú last read or wrote it is never overwritten blindly.
//     todos.json: the file wins and TuDú's version goes to .tudu-backups/. A note: TuDú's version
//     is written and the other one goes to .tudu-backups/. Either way a 'conflict' event says so.
//   - Except when the change came from another TuDú window (a note open in its own window): each
//     window records when it wrote todos.json (storage.markTasksWritten), and a window that finds
//     the file changed that way merges both windows' changes (merge.js) instead.
//   - A note window (limitNotesTo) writes only its own note's file, besides todos.json.
//   - A meeting file Yogurt wrote (meetings.js) is never rewritten: Yogurt rewrites it whole when the
//     meeting changes, so anything TuDú put in it would be lost. (Deleting it is allowed; Undo
//     writes back the file exactly as it was.)

import { backupName, backupsToRemove } from './backups.js';
import { ownCopyName, yogurtId } from './meetings.js';
import { mergeData } from './merge.js';
import { normalizeData, uid } from './model.js';
import { ATTACHMENTS_DIR, NOTES_DIR, attachmentName, attachmentsIn, needsRename, noteFromFile, noteToFile, uniqueFileName } from './notes.js';
import * as storage from './storage.js';

const SAVE_DELAY_MS = 400;

/**
 * Status values: 'local' (browser only), 'connected', 'needs-permission', 'saving', 'error'.
 * @typedef {'local' | 'connected' | 'needs-permission' | 'saving' | 'error'} SaveStatus
 * @typedef {import('./notes.js').Note} Note
 */

/** todos.json content: everything but the notes. @param {import('./model.js').Data} data */
const tasksJson = (data) => JSON.stringify({ ...data, notes: undefined }, null, 2);
/** File names compare without case: "Kickoff.md" and "kickoff.md" are one file on a Mac. */
const lc = (name) => name.toLowerCase();
const hasIdInFile = (note) => note.header.some((e) => e.key.toLowerCase() === 'id');

/** @param {typeof storage} [io] where data is read and written (tests pass a fake folder) */
export function createStore(io = storage) {
  let data = normalizeData(io.readLocal());
  /** @type {FileSystemDirectoryHandle | null} */
  let folder = null;
  /** True once the folder's notes are loaded: from then on notes are saved there, not in the browser. */
  let notesInFolder = false;
  /** @type {SaveStatus} */
  let status = 'local';
  let errorMessage = '';
  let saveTimer = 0;
  /** todos.json as last written, to skip writes when only notes changed. */
  let lastTasksJson = '';
  /** Modified time of todos.json when last read or written (null: no file), to notice other apps' changes. */
  let tasksModified = /** @type {number | null} */ (null);
  /** Per note id: the file it was saved as and its text, as last written or read. */
  const written = new Map();
  /** Per file name (lower case): modified time when last read or written, to notice changes from other apps. */
  const modified = new Map();
  /** Per note id: the text of a Yogurt meeting file TuDú deleted, written back as it was on Undo. */
  const deletedMeetings = new Map();
  /** Object URLs of images already shown, by path. */
  const imageUrls = new Map();
  /** Writes run one at a time, in order. */
  let queue = Promise.resolve();
  const listeners = new Set();
  /** In a note's own window: the only note whose file this store writes (null: all of them). */
  let onlyNoteId = /** @type {string | null} */ (null);
  /** Open notes already reported deleted by another app (reported once). */
  const reportedGone = new Set();

  /**
   * 'data': something changed. 'status': saving status. 'conflict': another app's change (detail:
   * the message). 'reloaded': the open note was replaced by its file (detail: its id). 'written':
   * files were written (other TuDú windows should look again). 'deleted': the open note's file was
   * deleted elsewhere (detail: its id; the note is kept until the UI says otherwise).
   * @typedef {'data' | 'status' | 'conflict' | 'reloaded' | 'written' | 'deleted'} StoreEvent
   * @param {StoreEvent} reason @param {string} [detail]
   */
  const emit = (reason, detail) => listeners.forEach((fn) => fn(reason, detail));
  const setStatus = (next, message = '') => {
    status = next;
    errorMessage = message;
    emit('status');
  };
  /** @template T @param {() => Promise<T>} job @returns {Promise<T>} */
  const enqueue = (job) => {
    const run = queue.then(job, job);
    queue = run.catch(() => {});
    return run;
  };
  const dir = () => /** @type {FileSystemDirectoryHandle} */ (folder);

  /**
   * Copies files into a new folder in .tudu-backups/, then removes old backups.
   * @param {{ path: string, text: string }[]} files
   */
  async function backup(files) {
    const existing = await io.listBackups(dir());
    await io.writeBackup(dir(), backupName(new Date(), (n) => existing.includes(n)), files);
    for (const name of backupsToRemove(await io.listBackups(dir()), new Date())) await io.removeBackup(dir(), name).catch(() => {});
  }

  /** Takes todos.json from the folder, keeping the notes in memory. @param {{ data: unknown, lastModified: number }} file */
  function useTasksFile(file) {
    const fileData = normalizeData(file.data);
    fileData.notes = data.notes;
    data = fileData;
    tasksModified = file.lastModified;
    lastTasksJson = tasksJson(data);
    io.writeLocal(JSON.parse(lastTasksJson));
  }

  // ---- Notes -----------------------------------------------------------------

  /** Notes saved in this browser (used without a folder, and until a folder's notes are loaded). */
  function loadLocalNotes() {
    data.notes = uniqueIds(io.readLocalNotes().map(({ name, text }) => noteFromFile(data, name, text)));
  }

  function saveLocalNotes() {
    io.writeLocalNotes(noteFiles());
  }

  /** Every note as { name, text }, with distinct names (for the browser copy and Export). Drafts are left out. */
  function noteFiles() {
    const names = new Set();
    return data.notes.filter((note) => !note.draft).map((note) => {
      const name = note.file && !names.has(lc(note.file)) ? note.file : uniqueFileName(note.title, names);
      names.add(lc(name));
      return { name, text: noteToFile(data, note) };
    });
  }

  /** Copies of a note file keep its id: give each copy after the first its own. @param {Note[]} notes */
  function uniqueIds(notes) {
    const seen = new Set();
    for (const note of notes) {
      if (seen.has(note.id)) note.id = uid();
      seen.add(note.id);
    }
    return notes;
  }

  /**
   * Writes the notes whose text changed, renames retitled ones, and removes deleted ones.
   * @returns {Promise<boolean>} whether any file was written or removed
   */
  async function writeNotes() {
    if (!folder) return false;
    let wrote = false;
    const alive = new Set(data.notes.map((n) => n.id));
    // Files of deleted notes can be reused right away (e.g. delete "X", then create a new "X").
    const freed = new Set([...written].filter(([id]) => !alive.has(id)).map(([, w]) => lc(w.file)));
    // Two notes claiming one file (a restored copy, a duplicate): the later one gets a file of its own.
    const claimed = new Set();
    for (const note of data.notes) {
      if (!note.file) continue;
      if (claimed.has(lc(note.file))) {
        note.file = null;
        note.fileTitle = null;
      } else claimed.add(lc(note.file));
    }
    /** @type {Set<string> | null} names in notes/ right now: another app may have added files */
    let onDisk = null;
    const used = new Set(); // files written or kept in this pass

    for (const note of data.notes) {
      if (note.draft) continue; // a new note nothing was written in yet: no file until there is
      if (onlyNoteId && note.id !== onlyNoteId) continue; // another window looks after the others
      if (yogurtId(note) && written.has(note.id)) continue; // Yogurt's file: never rewritten (see top)
      let file = note.file;
      if (!file || needsRename(note)) {
        onDisk ??= new Set((await io.listNoteFiles(dir())).map((f) => lc(f.name)));
        if (file) claimed.delete(lc(file));
        const taken = new Set([...claimed, ...onDisk, ...modified.keys()].filter((n) => !freed.has(n)));
        if (file) taken.delete(lc(file)); // its own file: a change of case only keeps it
        file = uniqueFileName(note.title, taken);
        claimed.add(lc(file));
      }
      used.add(lc(file));
      const original = yogurtId(note) ? deletedMeetings.get(note.id) : undefined;
      deletedMeetings.delete(note.id);
      const text = original ?? noteToFile(data, note);
      const before = written.get(note.id);
      if (before && before.text === text && before.file === file) continue;
      const title = note.title; // the title this file is named after, even if it changes while writing
      if (before && lc(before.file) === lc(file)) await keepOtherVersion(note, file);
      modified.set(lc(file), await io.writeNoteFile(dir(), file, text));
      wrote = true;
      // The old file is removed only once the new one exists, and only if no note uses that name now.
      if (before?.file && lc(before.file) !== lc(file) && !claimed.has(lc(before.file))) {
        await io.deleteNoteFile(dir(), before.file);
        modified.delete(lc(before.file));
      }
      written.set(note.id, { file, text: original === undefined ? text : noteToFile(data, note) });
      note.file = file;
      note.fileTitle = title;
    }
    for (const [id, { file, text }] of written) {
      if (alive.has(id) || (onlyNoteId && id !== onlyNoteId)) continue;
      written.delete(id);
      if (used.has(lc(file)) || claimed.has(lc(file))) continue; // another note took that name
      if (/^yogurt-id:/m.test(text.split(/\n---\n/)[0])) {
        const raw = await io.readNoteFile(dir(), file);
        if (raw !== null) deletedMeetings.set(id, raw);
      }
      await io.deleteNoteFile(dir(), file);
      modified.delete(lc(file));
      wrote = true;
    }
    return wrote;
  }

  /**
   * Before overwriting a note file: if another app changed it since TuDú read or wrote it, that
   * version goes to a backup (TuDú's is about to be written).
   * @param {Note} note @param {string} file
   */
  async function keepOtherVersion(note, file) {
    const known = modified.get(lc(file));
    const onDisk = await io.noteFileModified(dir(), file);
    if (known === undefined || onDisk === null || onDisk === known) return;
    const text = await io.readNoteFile(dir(), file);
    if (text === null) return;
    await backup([{ path: `${NOTES_DIR}/${file}`, text }]);
    emit('conflict', `“${note.title || 'Untitled'}” was also changed by another app. TuDú kept your version; the other one is in .tudu-backups.`);
  }

  /** Remembers a note's current text as saved, so it isn't written again until it changes. @param {Note} note */
  function markSaved(note) {
    if (note.file) written.set(note.id, { file: note.file, text: noteToFile(data, note) });
  }

  /**
   * Loads the folder's notes. Notes kept in this browser that are newer than the folder's copy
   * (or missing from it) are moved into the folder, with their images.
   * @param {{ name: string, text: string }[]} localFiles the browser's notes, as file text
   */
  async function loadFolderNotes(localFiles) {
    const fieldsBefore = JSON.stringify(data.fields);
    // Re-read the browser's notes against the current fields, which may have just come from the folder.
    const local = localFiles.map(({ name, text }) => noteFromFile(data, name, text));
    const files = await io.listNoteFiles(dir());
    written.clear();
    modified.clear();
    const notes = [];
    for (const { name, file } of files) {
      let text;
      try {
        text = await file.text();
      } catch {
        continue; // removed while reading: the next scan sorts it out
      }
      notes.push(noteFromFile(data, name, text, new Date(file.lastModified).toISOString()));
      modified.set(lc(name), file.lastModified);
    }
    uniqueIds(notes);
    for (const note of notes) markSaved(note);

    const moved = [];
    for (const note of local) {
      const existing = notes.find((n) => n.id === note.id);
      if (existing && existing.updated >= note.updated) continue;
      const copy = { ...note, file: existing?.file ?? null, fileTitle: existing?.fileTitle ?? null };
      if (existing) notes.splice(notes.indexOf(existing), 1, copy);
      else notes.push(copy);
      moved.push(copy);
    }
    data.notes = notes;
    notesInFolder = true;
    if (moved.length) {
      await copyLocalImages(moved);
      await writeNotes();
    }
    io.writeLocalNotes([]);
    if (JSON.stringify(data.fields) !== fieldsBefore) scheduleSave();
  }

  /**
   * Copies the images of notes moving from this browser into the folder. An image whose name is
   * taken there by a different file is saved under a new name, and the notes' links follow.
   * @param {Note[]} notes
   */
  async function copyLocalImages(notes) {
    const inFolder = await io.listAttachments(dir());
    for (const name of new Set(notes.flatMap((n) => attachmentsIn(n.body)))) {
      const blob = await io.getLocalAttachment(name);
      if (!blob) continue;
      let target = name;
      if (inFolder.has(name)) {
        const existing = await io.readAttachment(dir(), name);
        if (existing && existing.size === blob.size) continue; // already there
        const dot = name.lastIndexOf('.');
        for (let n = 2; inFolder.has(target); n++) target = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
        for (const note of notes) note.body = note.body.split(`(attachments/${name})`).join(`(attachments/${target})`);
      }
      await io.writeAttachment(dir(), target, blob);
      inFolder.add(target);
    }
  }

  // ---- Saving ----------------------------------------------------------------

  async function writeToFolder() {
    if (!folder || status === 'needs-permission') return;
    setStatus('saving');
    let wrote = false;
    try {
      const json = tasksJson(data);
      if (json !== lastTasksJson) {
        const onDisk = await io.folderModified(folder);
        if (onDisk !== null && onDisk !== tasksModified && lastTasksJson && io.tasksWrittenMark() === onDisk) {
          // Another TuDú window saved since this one read the file: keep both windows' changes.
          const file = await io.readFolder(folder);
          if (file) {
            const base = JSON.parse(lastTasksJson);
            useTasksFile(file);
            const merged = normalizeData(mergeData(base, JSON.parse(json), JSON.parse(lastTasksJson)));
            merged.notes = data.notes;
            data = merged;
            const mergedJson = tasksJson(data);
            io.writeLocal(JSON.parse(mergedJson));
            if (mergedJson !== lastTasksJson) {
              tasksModified = await io.writeFolder(folder, JSON.parse(mergedJson));
              io.markTasksWritten(tasksModified);
              lastTasksJson = mergedJson;
              wrote = true;
            }
            emit('data');
          }
        } else if (onDisk !== null && onDisk !== tasksModified) {
          // Another app changed todos.json since TuDú read it: its version wins, TuDú's is kept aside.
          const file = await io.readFolder(folder);
          if (file) {
            await backup([{ path: 'todos.json', text: json }]);
            useTasksFile(file);
            emit('data');
            emit('conflict', 'Your list was changed by another app, so TuDú reloaded it. Your last change is kept in .tudu-backups.');
          }
        } else {
          tasksModified = await io.writeFolder(folder, JSON.parse(json));
          io.markTasksWritten(tasksModified);
          lastTasksJson = json;
          wrote = true;
        }
      }
      if (notesInFolder && (await writeNotes())) wrote = true;
      setStatus('connected');
    } catch (error) {
      setStatus('error', error?.message ?? 'Could not save');
    }
    if (wrote) emit('written');
  }

  function scheduleSave() {
    io.writeLocal(JSON.parse(tasksJson(data)));
    if (!notesInFolder) {
      try {
        saveLocalNotes();
      } catch (error) {
        setStatus('error', error.message);
      }
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      void enqueue(writeToFolder);
    }, SAVE_DELAY_MS);
  }

  /** Loads from the folder, keeping whichever copy (folder or browser) was changed last. */
  async function syncFromFolder() {
    // Only notes kept in this browser move into the folder; notes of a previous folder stay there.
    const localFiles = notesInFolder ? [] : noteFiles();
    const fromFile = await io.readFolder(folder);
    lastTasksJson = '';
    tasksModified = fromFile?.lastModified ?? null;
    if (fromFile && normalizeData(fromFile.data).updatedAt >= data.updatedAt) useTasksFile(fromFile);
    await enqueue(async () => {
      await loadFolderNotes(localFiles);
      await writeToFolder();
    });
    emit('data');
  }

  loadLocalNotes();

  return {
    get data() {
      return data;
    },
    get status() {
      return status;
    },
    get errorMessage() {
      return errorMessage;
    },
    get folderName() {
      return folder?.name ?? '';
    },
    /** True when notes and images are saved as files in the folder. */
    get notesInFolder() {
      return notesInFolder;
    },

    /** @param {(reason: StoreEvent, detail?: string) => void} fn */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * In a note's own window: write only this note's file (and todos.json). The main window looks
     * after the other notes, so this window never rewrites them from an older copy.
     * @param {string} noteId
     */
    limitNotesTo(noteId) {
      onlyNoteId = noteId;
    },

    /**
     * Drops a note from memory without touching its file (its file is already gone: another window
     * or app deleted it). Nothing is written.
     * @param {string} noteId
     */
    forgetNote(noteId) {
      const index = data.notes.findIndex((n) => n.id === noteId);
      if (index < 0) return;
      const [note] = data.notes.splice(index, 1);
      written.delete(noteId);
      if (note.file) modified.delete(lc(note.file));
      reportedGone.delete(noteId);
      emit('data');
    },

    /**
     * Applies a change and saves it.
     * @param {(data: import('./model.js').Data) => void} mutate
     */
    update(mutate) {
      mutate(data);
      data.updatedAt = new Date().toISOString();
      scheduleSave();
      emit('data');
    },

    /**
     * Replaces everything (used by import). Note files in the import replace the current notes;
     * an export from before notes existed leaves them alone.
     * @param {any} raw
     */
    replace(raw) {
      const notes = data.notes;
      data = normalizeData(raw);
      data.notes = Array.isArray(raw?.noteFiles)
        ? uniqueIds(
            raw.noteFiles
              .filter((n) => typeof n?.name === 'string' && typeof n?.text === 'string')
              // Imported notes are new files here: the save picks their names.
              .map((n) => ({ ...noteFromFile(data, n.name, n.text), file: null, fileTitle: null })),
          )
        : notes;
      data.updatedAt = new Date().toISOString();
      scheduleSave();
      emit('data');
    },

    /** What Export saves: the tasks data and every note's file text (images aren't included). */
    exportData() {
      return { ...JSON.parse(tasksJson(data)), noteFiles: noteFiles() };
    },

    /** On startup: reconnect to a previously chosen folder if the browser still allows it. */
    async init() {
      folder = await io.getSavedFolder();
      if (!folder) return setStatus('local');
      try {
        if (await io.hasPermission(folder, false)) await syncFromFolder();
        else setStatus('needs-permission');
      } catch (error) {
        setStatus('error', error?.message ?? 'Could not open folder');
      }
    },

    /** Re-grants access after a browser restart. Must be called from a click. */
    async reconnect() {
      if (!folder) return;
      try {
        if (await io.hasPermission(folder, true)) {
          // Out of 'needs-permission' first: until then nothing is written to the folder.
          setStatus('saving');
          await syncFromFolder();
        }
        // The browser said no without asking (dismissed before, or blocked in site settings):
        // say so and offer the folder picker, which grants access again.
        else setStatus('error', `The browser didn’t allow access to “${folder.name}”. Choose the folder again to keep saving there.`);
      } catch (error) {
        setStatus('error', error?.message ?? 'Could not open folder');
      }
    },

    /** Lets the user pick a (new) folder. Must be called from a click. */
    async chooseFolder() {
      try {
        folder = await io.chooseFolder();
      } catch (error) {
        if (error?.name === 'AbortError') return; // user cancelled
        return setStatus('error', error?.message ?? 'Could not open folder');
      }
      try {
        await syncFromFolder();
      } catch (error) {
        setStatus('error', error?.message ?? 'Could not read folder');
      }
    },

    /**
     * Keeps a file TuDú provides (the MCP connector) in the folder identical to the app's copy.
     * Only creates it when asked (`create`); otherwise just updates one that's there.
     * @param {string} name @param {() => Promise<string>} getText fetched only when needed
     * @param {{ create: boolean }} options
     * @returns {Promise<'written' | 'current' | 'absent' | 'no-folder'>}
     */
    putFolderFile(name, getText, { create }) {
      return enqueue(async () => {
        if (!folder || status === 'needs-permission') return 'no-folder';
        const before = await io.readFolderText(dir(), name);
        if (before === null && !create) return 'absent';
        const text = await getText();
        if (before === text) return 'current';
        await io.writeFolderText(dir(), name, text);
        return 'written';
      });
    },

    async disconnect() {
      await io.forgetFolder();
      folder = null;
      notesInFolder = false;
      written.clear();
      modified.clear();
      try {
        saveLocalNotes();
        setStatus('local');
      } catch (error) {
        setStatus('error', error.message);
      }
    },

    /** Writes any pending change right away (e.g. when the tab is hidden). */
    flush() {
      if (!saveTimer) return;
      clearTimeout(saveTimer);
      saveTimer = 0;
      void enqueue(writeToFolder);
    },

    /** Writes pending changes and resolves once every queued write is done (used by tests). */
    async settled() {
      this.flush();
      await enqueue(async () => {});
    },

    /**
     * Picks up changes other apps made while TuDú was in the background (called when the window
     * regains focus): todos.json, then the note files.
     * @param {string | null} openNoteId
     */
    async refreshFromFolder(openNoteId) {
      if (!folder || status === 'needs-permission') return;
      await enqueue(async () => {
        if (saveTimer) return; // a change of TuDú's is about to be saved; that save checks the file
        let file = null;
        try {
          if ((await io.folderModified(dir())) !== tasksModified) file = await io.readFolder(dir());
        } catch {
          return;
        }
        if (!file) return;
        useTasksFile(file);
        emit('data');
      });
      await this.rescanNotes(openNoteId);
    },

    /**
     * Picks up note files added, changed, renamed or deleted by other apps. The note open in the
     * editor is reloaded if TuDú has no unsaved edits in it ('reloaded' event); otherwise TuDú's
     * version is kept, the other one goes to a backup, and a 'conflict' event says so.
     * @param {string | null} openNoteId
     */
    async rescanNotes(openNoteId) {
      if (!folder || !notesInFolder || status === 'needs-permission') return;
      await enqueue(async () => {
        let files;
        try {
          files = await io.listNoteFiles(dir());
        } catch {
          return;
        }
        let changed = false;
        let reloaded = '';
        const fieldsBefore = JSON.stringify(data.fields);
        const names = new Set(files.map((f) => lc(f.name)));
        for (const { name, file } of files) {
          const key = lc(name);
          if (modified.get(key) === file.lastModified) continue;
          const current = data.notes.find((n) => n.file && lc(n.file) === key);
          let text;
          try {
            text = await file.text();
          } catch {
            continue;
          }
          if (current && current.id === openNoteId) {
            const saved = written.get(current.id);
            const unsaved = !saved || saved.text !== noteToFile(data, current) || lc(saved.file) !== key;
            if (unsaved) {
              try {
                await backup([{ path: `${NOTES_DIR}/${name}`, text }]);
              } catch {
                continue; // try again on the next scan
              }
              modified.set(key, file.lastModified);
              scheduleSave();
              emit('conflict', `“${current.title || 'Untitled'}” was also changed by another app. TuDú kept your version; the other one is in .tudu-backups.`);
              continue;
            }
          }
          modified.set(key, file.lastModified);
          const note = noteFromFile(data, name, text, new Date(file.lastModified).toISOString());
          // The note this file is: the one saved under that name, or one renamed by another app
          // (same id, its old file gone). A copy of a note (same id, both files there) is a new note.
          let target = current;
          if (!target) {
            const sameId = data.notes.find((n) => n.id === note.id);
            // The open note counts too when it has no unsaved edits (e.g. retitled by the MCP server).
            const openAndEdited = sameId?.id === openNoteId && written.get(sameId.id)?.text !== noteToFile(data, sameId);
            if (sameId && !openAndEdited && !(sameId.file && names.has(lc(sameId.file)))) target = sameId;
          }
          if (target && !hasIdInFile(note)) note.id = target.id;
          if (data.notes.some((n) => n !== target && n.id === note.id)) note.id = uid();
          const saved = noteToFile(data, note);
          const before = target ? written.get(target.id) : undefined;
          if (target && before?.text === saved && lc(before.file) === key) continue;
          if (target) {
            written.delete(target.id);
            data.notes.splice(data.notes.indexOf(target), 1, note);
            if (target.id === openNoteId) reloaded = note.id;
          } else data.notes.push(note);
          written.set(note.id, { file: name, text: saved });
          changed = true;
        }
        let gone = '';
        for (const note of [...data.notes]) {
          if (note.id === openNoteId && note.file && written.has(note.id)) {
            // The open note's file was deleted elsewhere: kept here, and said once.
            if (names.has(lc(note.file))) reportedGone.delete(note.id);
            else if (!reportedGone.has(note.id)) {
              reportedGone.add(note.id);
              gone = note.id;
            }
          }
          if (!note.file || names.has(lc(note.file)) || note.id === openNoteId || !written.has(note.id)) continue;
          data.notes.splice(data.notes.indexOf(note), 1);
          written.delete(note.id);
          modified.delete(lc(note.file));
          changed = true;
        }
        if (JSON.stringify(data.fields) !== fieldsBefore) scheduleSave();
        if (changed) emit('data');
        if (changed && reloaded && data.notes.some((n) => n.id === reloaded)) emit('reloaded', reloaded);
        if (gone) emit('deleted', gone);
      });
    },

    /**
     * Saves an image for a note and returns the path to put in the Markdown. The name is chosen
     * inside the write queue, so several images added at once never share a name.
     * @param {Note} note @param {File} file
     */
    async saveImage(note, file) {
      const name = await enqueue(async () => {
        const inFolder = notesInFolder && folder;
        const taken = inFolder ? await io.listAttachments(dir()) : await io.listLocalAttachments();
        const chosen = attachmentName(note, file, (n) => taken.has(n));
        if (inFolder) await io.writeAttachment(dir(), chosen, file);
        else await io.putLocalAttachment(chosen, file);
        return chosen;
      });
      const path = `attachments/${name}`;
      imageUrls.set(path, URL.createObjectURL(file));
      return path;
    },

    /**
     * Saves the user's own copy of a meeting's summary or transcript (edited, or a transcript
     * pasted), next to the note's images: "attachments/<note>-summary.md" or "…-transcript.md".
     * A note that already has one keeps its file (it's replaced); otherwise a free name is picked.
     * @param {Note} note @param {'summary' | 'transcript'} kind @param {string} text
     * @returns {Promise<string>} the path to store in the note
     */
    async saveMeetingText(note, kind, text) {
      const name = await enqueue(async () => {
        const inFolder = notesInFolder && folder;
        const taken = note[kind] ? new Set() : inFolder ? await io.listAttachments(dir()) : await io.listLocalAttachments();
        const chosen = ownCopyName(note, kind, taken);
        const blob = new Blob([text], { type: 'text/markdown' });
        if (inFolder) await io.writeAttachment(dir(), chosen, blob);
        else await io.putLocalAttachment(chosen, blob);
        return chosen;
      });
      return `${ATTACHMENTS_DIR}/${name}`;
    },

    /** A pasted transcript: saveMeetingText for the transcript. @param {Note} note @param {string} text */
    saveTranscript(note, text) {
      return this.saveMeetingText(note, 'transcript', text);
    },

    /**
     * The text of a file next to the notes' images (the user's summary or transcript), or null if
     * it's missing.
     * @param {string} path "attachments/<name>"
     */
    async readAttachmentText(path) {
      const match = /^(?:\.\/)?attachments\/([^/]+)$/.exec(path);
      if (!match) return null;
      const blob = notesInFolder && folder ? await io.readAttachment(dir(), match[1]) : await io.getLocalAttachment(match[1]);
      return blob ? blob.text() : null;
    },

    /**
     * A URL to show an image from a note: attachments are read from the folder (or this browser).
     * Returns null when it can't be found.
     * @param {string} src
     */
    async imageUrl(src) {
      if (/^(https?:|data:|blob:)/i.test(src)) return src;
      const match = /^(?:\.\/)?attachments\/(.+)$/.exec(src);
      if (!match) return null;
      if (imageUrls.has(src)) return imageUrls.get(src);
      let name = match[1];
      try {
        name = decodeURIComponent(name);
      } catch {
        // a stray "%" in the name: use it as written
      }
      const blob = notesInFolder && folder ? await io.readAttachment(dir(), name) : await io.getLocalAttachment(name);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      imageUrls.set(src, url);
      return url;
    },
  };
}
