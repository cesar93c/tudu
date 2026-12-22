// The store against an in-memory folder: how note files are written, renamed, deleted and re-read.
// The fake folder can ignore case in names, as macOS and Windows do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as storage from '../src/storage.js';
import { addTask } from '../src/model.js';
import { createStore } from '../src/store.js';
import { addNote, removeNote } from '../src/notes.js';

let clock = 1;
const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });

/** A directory handle with just what storage.js uses. */
class FakeDir {
  constructor(name = 'Folder', { caseInsensitive = true } = {}) {
    this.name = name;
    this.kind = 'directory';
    this.ci = caseInsensitive;
    /** @type {Map<string, { name: string, kind: string, dir?: FakeDir, content?: any, lastModified?: number }>} */
    this.items = new Map();
  }
  key(name) {
    return this.ci ? name.toLowerCase() : name;
  }
  async getDirectoryHandle(name, { create = false } = {}) {
    let item = this.items.get(this.key(name));
    if (!item) {
      if (!create) throw notFound();
      item = { name, kind: 'directory', dir: new FakeDir(name, { caseInsensitive: this.ci }) };
      this.items.set(this.key(name), item);
    }
    return item.dir;
  }
  async getFileHandle(name, { create = false } = {}) {
    let item = this.items.get(this.key(name));
    if (!item) {
      if (!create) throw notFound();
      item = { name, kind: 'file', content: '', lastModified: clock++ };
      this.items.set(this.key(name), item);
    }
    return fileHandle(item);
  }
  async removeEntry(name) {
    if (!this.items.delete(this.key(name))) throw notFound();
  }
  async *entries() {
    for (const item of this.items.values()) yield [item.name, item.kind === 'file' ? fileHandle(item) : item.dir];
  }
  async *keys() {
    for (const item of this.items.values()) yield item.name;
  }
  // Test helpers
  async read(path) {
    const parts = path.split('/');
    let dir = /** @type {FakeDir} */ (this);
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    const item = dir.items.get(dir.key(parts.at(-1)));
    return item ? (typeof item.content === 'string' ? item.content : item.content) : null;
  }
  async write(path, content) {
    const parts = path.split('/');
    let dir = /** @type {FakeDir} */ (this);
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const handle = await dir.getFileHandle(parts.at(-1), { create: true });
    const w = await handle.createWritable();
    await w.write(content);
    await w.close();
  }
  async remove(path) {
    const parts = path.split('/');
    let dir = /** @type {FakeDir} */ (this);
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    await dir.removeEntry(parts.at(-1));
  }
  async list(path = 'notes') {
    try {
      let dir = /** @type {FakeDir} */ (this);
      for (const p of path.split('/')) dir = await dir.getDirectoryHandle(p);
      return [...dir.items.values()].filter((i) => i.kind === 'file').map((i) => i.name).sort();
    } catch {
      return [];
    }
  }
}

function fileHandle(item) {
  return {
    kind: 'file',
    name: item.name,
    async createWritable() {
      let next = '';
      return {
        async write(data) {
          next = data;
        },
        async close() {
          item.content = next;
          item.lastModified = clock++;
        },
      };
    },
    async getFile() {
      const content = item.content;
      return {
        name: item.name,
        lastModified: item.lastModified,
        size: typeof content === 'string' ? content.length : content.size,
        text: async () => (typeof content === 'string' ? content : await content.text()),
      };
    },
  };
}

/** A store connected to `folder`, with browser storage faked in memory. */
async function connected(folder, { localNotes = [], permission = async () => true } = {}) {
  let local = localNotes;
  const io = {
    ...storage,
    readLocal: () => null,
    writeLocal: () => {},
    readLocalNotes: () => local,
    writeLocalNotes: (files) => (local = files),
    getSavedFolder: async () => folder,
    hasPermission: permission,
    getLocalAttachment: async () => null,
    listLocalAttachments: async () => new Set(),
    // Windows of one browser share this record (localStorage in the app).
    markTasksWritten: (modified) => (folder.tasksWritten = modified),
    tasksWrittenMark: () => folder.tasksWritten ?? null,
  };
  const store = createStore(io);
  await store.init();
  return store;
}

const note = (id, title, body = 'Body') => `---\nid: ${id}\ntitle: ${title}\n---\n\n${body}\n`;

test('two files with the same id (a copy made in Finder) both survive a save', async () => {
  const folder = new FakeDir();
  await folder.write('notes/Kickoff.md', note('same', 'Kickoff', 'Original'));
  await folder.write('notes/Kickoff copy.md', note('same', 'Kickoff', 'Copy'));
  const store = await connected(folder);
  assert.equal(new Set(store.data.notes.map((n) => n.id)).size, 2);
  store.update((data) => (data.notes[0].pinned = true)); // any save
  await store.settled();
  assert.deepEqual(await folder.list(), ['Kickoff copy.md', 'Kickoff.md']);
  assert.match(await folder.read('notes/Kickoff copy.md'), /Copy/);
  assert.match(await folder.read('notes/Kickoff.md'), /Original/);
});

test('changing only the case of a title keeps the file on a case-insensitive disk', async () => {
  const folder = new FakeDir('F', { caseInsensitive: true });
  await folder.write('notes/meeting notes.md', note('m1', 'meeting notes'));
  const store = await connected(folder);
  store.update(() => (store.data.notes[0].title = 'Meeting notes'));
  await store.settled();
  const text = await folder.read('notes/Meeting notes.md');
  assert.ok(text, 'the file still exists');
  assert.match(text, /title: Meeting notes/);
  // Another save doesn't delete it either.
  store.update(() => (store.data.notes[0].body = 'Changed'));
  await store.settled();
  assert.match(await folder.read('notes/meeting notes.md'), /Changed/);
});

test('renaming writes the new file before removing the old one', async () => {
  const folder = new FakeDir();
  await folder.write('notes/Plan.md', note('p1', 'Plan'));
  const store = await connected(folder);
  store.update(() => (store.data.notes[0].title = 'Plan Q1'));
  await store.settled();
  assert.deepEqual(await folder.list(), ['Plan Q1.md']);
});

test('deleting a note and creating one with the same title keeps the new file', async () => {
  const folder = new FakeDir();
  await folder.write('notes/X.md', note('x1', 'X', 'Old'));
  const store = await connected(folder);
  store.update((data) => {
    removeNote(data, 'x1');
    addNote(data, { title: 'X' }).body = 'New';
  });
  await store.settled();
  assert.deepEqual(await folder.list(), ['X.md']);
  assert.match(await folder.read('notes/X.md'), /New/);
});

test('a new note never overwrites a file another app just added', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  await folder.write('notes/Plan.md', 'Written by Obsidian');
  store.update((data) => addNote(data, { title: 'Plan' }));
  await store.settled();
  assert.equal(await folder.read('notes/Plan.md'), 'Written by Obsidian');
  assert.deepEqual(await folder.list(), ['Plan 2.md', 'Plan.md']);
});

test('importing a note with the same title as a file without an id keeps the imported file', async () => {
  const folder = new FakeDir();
  await folder.write('notes/Kickoff.md', 'No header here');
  const store = await connected(folder);
  store.replace({ ...store.exportData(), noteFiles: [{ name: 'Kickoff.md', text: '---\ntitle: Kickoff\n---\n\nImported' }] });
  await store.settled();
  assert.deepEqual(await folder.list(), ['Kickoff.md']);
  assert.match(await folder.read('notes/Kickoff.md'), /Imported/);
});

test('Undo after a delete writes the file back', async () => {
  const folder = new FakeDir();
  await folder.write('notes/Keep.md', note('k1', 'Keep'));
  const store = await connected(folder);
  const copy = structuredClone(store.data.notes[0]);
  store.update((data) => removeNote(data, 'k1'));
  await store.settled();
  assert.deepEqual(await folder.list(), []);
  store.update((data) => data.notes.push(copy));
  await store.settled();
  assert.deepEqual(await folder.list(), ['Keep.md']);
});

test('several images added at once get different names', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  let n;
  store.update((data) => (n = addNote(data, { title: 'Shots' })));
  const files = [1, 2, 3].map((i) => new File([`img${i}`], `s${i}.png`, { type: 'image/png' }));
  const paths = await Promise.all(files.map((f) => store.saveImage(n, f)));
  assert.equal(new Set(paths).size, 3);
  assert.deepEqual(await folder.list('notes/attachments'), ['shots-1.png', 'shots-2.png', 'shots-3.png']);
});

test('rescan: other apps’ edits, renames, copies and deletes', async () => {
  const folder = new FakeDir();
  await folder.write('notes/A.md', note('a1', 'A', 'First'));
  await folder.write('notes/B.md', note('b1', 'B'));
  const store = await connected(folder);

  // An edit to the open note, which has no unsaved edits here: reloaded, with a 'reloaded' event.
  const events = [];
  store.subscribe((reason, detail) => events.push([reason, detail]));
  await folder.write('notes/A.md', note('a1', 'A', 'Edited elsewhere'));
  await store.rescanNotes('a1');
  assert.equal(store.data.notes.find((x) => x.id === 'a1').body, 'Edited elsewhere\n');
  assert.deepEqual(events.at(-1), ['reloaded', 'a1']);

  // Renamed in another app (same id, old file gone): the same note, not a second one.
  await folder.write('notes/B renamed.md', await folder.read('notes/B.md'));
  await folder.remove('notes/B.md');
  await store.rescanNotes(null);
  assert.deepEqual(store.data.notes.filter((x) => x.id === 'b1').map((x) => x.file), ['B renamed.md']);

  // A copy (both files there): a second note with its own id.
  await folder.write('notes/A copy.md', await folder.read('notes/A.md'));
  await store.rescanNotes(null);
  assert.equal(store.data.notes.length, 3);
  assert.equal(new Set(store.data.notes.map((x) => x.id)).size, 3);

  // Deleted in another app.
  await folder.remove('notes/A copy.md');
  await store.rescanNotes(null);
  assert.equal(store.data.notes.length, 2);

  // None of this rewrote anything.
  store.update(() => {});
  await store.settled();
  assert.deepEqual(await folder.list(), ['A.md', 'B renamed.md']);
});

test('notes kept in the browser move into the folder; todos.json never holds notes', async () => {
  const folder = new FakeDir();
  const store = await connected(folder, { localNotes: [{ name: 'Local.md', text: note('l1', 'Local', 'From the browser') }] });
  await store.settled();
  assert.deepEqual(await folder.list(), ['Local.md']);
  const json = JSON.parse(await folder.read('todos.json'));
  assert.equal('notes' in json, false);
});

test('a draft note (nothing written yet) gets no file until it is edited', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  let n;
  store.update((data) => {
    n = addNote(data, { title: '2026-11-28 10:42' });
    n.draft = true;
  });
  await store.settled();
  assert.deepEqual(await folder.list(), []);
  store.update(() => {
    n.body = 'Hello';
    delete n.draft;
  });
  await store.settled();
  assert.deepEqual(await folder.list(), ['2026-11-28 10-42.md']);
});

test('Reconnect says so when the browser refuses access without asking', async () => {
  const folder = new FakeDir('Todos');
  const store = await connected(folder, { permission: async () => false });
  assert.equal(store.status, 'needs-permission');
  await store.reconnect();
  assert.equal(store.status, 'error');
  assert.match(store.errorMessage, /Todos/);
});

test('Reconnect, once the browser allows it, saves to the folder again', async () => {
  const folder = new FakeDir('Todos');
  let allowed = false;
  const store = await connected(folder, { permission: async (_handle, ask) => (allowed ||= ask) });
  assert.equal(store.status, 'needs-permission');
  await store.reconnect();
  await store.settled();
  assert.equal(store.status, 'connected');
  store.update((data) => addTask(data, { title: 'After reconnecting' }));
  await store.flush();
  await store.settled();
  assert.match(await folder.read('todos.json'), /After reconnecting/);
});

// ---- Other apps changing the same files (e.g. the MCP server) ---------------------

/** Records 'conflict' and 'reloaded' events. */
/** What the store said, but saving status, data changes and (unless asked) files written. */
function events(store, { written = false } = {}) {
  const list = [];
  store.subscribe((reason, detail) => !['status', 'data', ...(written ? [] : ['written'])].includes(reason) && list.push([reason, detail]));
  return list;
}
const backups = (folder) => storage.listBackups(folder);

test('todos.json changed by another app is loaded when TuDú gets focus back', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  store.update((data) => addTask(data, { title: 'Mine' }));
  await store.settled();
  const json = JSON.parse(await folder.read('todos.json'));
  json.tasks.push({ ...json.tasks[0], id: 't-mcp', title: 'From the assistant' });
  await folder.write('todos.json', JSON.stringify(json));
  await store.refreshFromFolder(null);
  assert.deepEqual(store.data.tasks.map((t) => t.title).sort(), ['From the assistant', 'Mine']);
  // Nothing is written back just for loading it, and the next change keeps both.
  store.update((data) => addTask(data, { title: 'Later' }));
  await store.settled();
  assert.equal(JSON.parse(await folder.read('todos.json')).tasks.length, 3);
  assert.deepEqual(await backups(folder), []);
});

test('a save never overwrites todos.json changed by another app: the file wins, TuDú’s version is backed up', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  const seen = events(store);
  store.update((data) => addTask(data, { title: 'Base' }));
  await store.settled();
  // The other app writes while TuDú still has the old copy (no focus change in between)…
  const json = JSON.parse(await folder.read('todos.json'));
  json.tasks[0].title = 'Renamed by the assistant';
  await folder.write('todos.json', JSON.stringify(json));
  // …and then TuDú saves a change of its own.
  store.update((data) => addTask(data, { title: 'Typed in TuDú' }));
  await store.settled();
  assert.deepEqual(JSON.parse(await folder.read('todos.json')).tasks.map((t) => t.title), ['Renamed by the assistant']);
  assert.deepEqual(store.data.tasks.map((t) => t.title), ['Renamed by the assistant']);
  const [name] = await backups(folder);
  const kept = JSON.parse(await folder.read(`.tudu-backups/${name}/todos.json`));
  assert.deepEqual(kept.tasks.map((t) => t.title).sort(), ['Base', 'Typed in TuDú']);
  assert.equal(seen.filter(([r]) => r === 'conflict').length, 1);
});

test('the open note with unsaved edits keeps TuDú’s version; the other app’s goes to a backup', async () => {
  const folder = new FakeDir();
  await folder.write('notes/A.md', note('a1', 'A', 'First'));
  const store = await connected(folder);
  const seen = events(store);
  store.update(() => (store.data.notes[0].body = 'Typed in TuDú'));
  await folder.write('notes/A.md', note('a1', 'A', 'Written by the assistant'));
  await store.rescanNotes('a1');
  await store.settled();
  assert.match(await folder.read('notes/A.md'), /Typed in TuDú/);
  const names = await backups(folder);
  assert.equal(names.length, 1, 'one backup, not one per check');
  assert.match(await folder.read(`.tudu-backups/${names[0]}/notes/A.md`), /Written by the assistant/);
  assert.deepEqual(seen.map(([r]) => r), ['conflict']);
});

test('a note changed on disk before TuDú noticed is backed up before TuDú overwrites it', async () => {
  const folder = new FakeDir();
  await folder.write('notes/B.md', note('b1', 'B', 'First'));
  const store = await connected(folder);
  await folder.write('notes/B.md', note('b1', 'B', 'Appended by the assistant'));
  store.update(() => (store.data.notes[0].pinned = true));
  await store.settled();
  assert.match(await folder.read('notes/B.md'), /pinned: true/);
  const [name] = await backups(folder);
  assert.match(await folder.read(`.tudu-backups/${name}/notes/B.md`), /Appended by the assistant/);
});

test('the open note renamed by another app (no unsaved edits) is the same note, reloaded', async () => {
  const folder = new FakeDir();
  await folder.write('notes/Kickoff.md', note('k1', 'Kickoff', 'Body'));
  const store = await connected(folder);
  const seen = events(store);
  await folder.write('notes/Kickoff ClientX.md', note('k1', 'Kickoff ClientX', 'Body'));
  await folder.remove('notes/Kickoff.md');
  await store.rescanNotes('k1');
  assert.deepEqual(store.data.notes.map((n) => [n.id, n.file]), [['k1', 'Kickoff ClientX.md']]);
  assert.deepEqual(seen, [['reloaded', 'k1']]);
  store.update(() => {});
  await store.settled();
  assert.deepEqual(await folder.list(), ['Kickoff ClientX.md']);
});

test('the MCP connector: created only when asked, then kept identical to the app’s copy', async () => {
  const folder = new FakeDir();
  await folder.write('todos.json', '{"tasks":[]}');
  const store = await connected(folder);
  let fetched = 0;
  const text = (t) => async () => (fetched++, t);
  assert.equal(await store.putFolderFile('tudu-mcp.mjs', text('v1'), { create: false }), 'absent');
  assert.equal(fetched, 0, 'nothing fetched when there is nothing to update');
  assert.equal(await folder.read('tudu-mcp.mjs'), null);
  assert.equal(await store.putFolderFile('tudu-mcp.mjs', text('v1'), { create: true }), 'written');
  assert.equal(await folder.read('tudu-mcp.mjs'), 'v1');
  assert.equal(await store.putFolderFile('tudu-mcp.mjs', text('v1'), { create: false }), 'current');
  assert.equal(await store.putFolderFile('tudu-mcp.mjs', text('v2'), { create: false }), 'written');
  assert.equal(await folder.read('tudu-mcp.mjs'), 'v2');
  const locked = await connected(folder, { permission: async () => false });
  assert.equal(await locked.putFolderFile('tudu-mcp.mjs', text('v3'), { create: true }), 'no-folder');
});

// ---- Two TuDú windows on one folder (a note open in its own window) --------------------------

test('two TuDú windows: a task made in one and a task added in the other are both kept', async () => {
  const folder = new FakeDir();
  const main = await connected(folder);
  main.update((data) => addTask(data, { title: 'Base' }));
  await main.settled();
  const noteWindow = await connected(folder);
  const seen = [...[main, noteWindow].map(events)];
  main.update((data) => addTask(data, { title: 'Typed in the main window' })); // not saved yet…
  noteWindow.update((data) => addTask(data, { title: 'Made from the note' }));
  await noteWindow.settled(); // …when the note window saves
  await main.settled();
  const titles = JSON.parse(await folder.read('todos.json')).tasks.map((t) => t.title);
  assert.deepEqual(titles.sort(), ['Base', 'Made from the note', 'Typed in the main window']);
  assert.deepEqual(main.data.tasks.map((t) => t.title).sort(), titles);
  assert.deepEqual(await backups(folder), []);
  assert.deepEqual(seen.flat().filter(([r]) => r === 'conflict'), []);
  // The other window picks it up when it looks again, without writing anything back.
  await noteWindow.refreshFromFolder(null);
  assert.deepEqual(noteWindow.data.tasks.map((t) => t.title).sort(), titles);
});

test('a change from another app is still the file-wins case, even with two windows open', async () => {
  const folder = new FakeDir();
  const main = await connected(folder);
  main.update((data) => addTask(data, { title: 'Base' }));
  await main.settled();
  const json = JSON.parse(await folder.read('todos.json'));
  json.tasks[0].title = 'Renamed by the assistant';
  await folder.write('todos.json', JSON.stringify(json));
  main.update((data) => addTask(data, { title: 'Typed in TuDú' }));
  await main.settled();
  assert.deepEqual(main.data.tasks.map((t) => t.title), ['Renamed by the assistant']);
  assert.equal((await backups(folder)).length, 1);
});

test('a note window writes only its own note’s file', async () => {
  const folder = new FakeDir();
  await folder.write('notes/A.md', note('a1', 'A', 'First'));
  await folder.write('notes/B.md', note('b1', 'B', 'Second'));
  const noteWindow = await connected(folder);
  noteWindow.limitNotesTo('a1');
  const before = await folder.read('notes/B.md');
  noteWindow.update((data) => {
    for (const n of data.notes) n.body = `${n.body.trim()} edited`;
  });
  noteWindow.update((data) => removeNote(data, 'b1')); // even a delete of another note is left to the main window
  await noteWindow.settled();
  assert.match(await folder.read('notes/A.md'), /First edited/);
  assert.equal(await folder.read('notes/B.md'), before);
});

test('saving says files were written, so other windows look again', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  const seen = events(store, { written: true });
  store.update((data) => addTask(data, { title: 'One' }));
  await store.settled();
  assert.deepEqual(seen, [['written', undefined]]);
  await store.refreshFromFolder(null); // reading, and a save with nothing new, say nothing
  await store.settled();
  assert.equal(seen.length, 1);
});

test('the open note deleted elsewhere is reported once and kept; forgetNote drops it without writing', async () => {
  const folder = new FakeDir();
  await folder.write('notes/A.md', note('a1', 'A', 'First'));
  const store = await connected(folder);
  const seen = events(store);
  await folder.remove('notes/A.md');
  await store.rescanNotes('a1');
  await store.rescanNotes('a1');
  assert.deepEqual(seen, [['deleted', 'a1']]);
  assert.equal(store.data.notes.length, 1);
  store.forgetNote('a1');
  store.update(() => {});
  await store.settled();
  assert.deepEqual(store.data.notes, []);
  assert.deepEqual(await folder.list(), []);
});

// ---- Meetings recorded by Yogurt (meetings.js) -----------------------------------

const yogurtMeeting = `---\nyogurt-id: mtg-1\ndate: 2026-12-21T14:00\nend: 2026-12-21T14:45\n---\n\n# Kickoff\n\nDecember 21, 2026\n\n## Summary\n\n- Brief on Friday\n\n## Transcript\n\n**Ana** (00:01)\n\nHi.\n`;

test('a Yogurt meeting file is never rewritten, even when fields it uses change', async () => {
  const folder = new FakeDir();
  const withProject = yogurtMeeting.replace('end: 2026-12-21T14:45', 'end: 2026-12-21T14:45\nproject: ClientX');
  await folder.write('notes/2026-12-21 1400 Kickoff.md', withProject);
  const store = await connected(folder);
  store.update((data) => {
    const project = data.fields.find((f) => f.id === 'project');
    project.options[0].label = 'Client X renamed'; // would rewrite every note using it
    data.notes[0].pinned = true;
    addNote(data, { title: 'Other' }).body = 'x';
  });
  await store.settled();
  assert.equal(await folder.read('notes/2026-12-21 1400 Kickoff.md'), withProject);
  assert.deepEqual(await folder.list(), ['2026-12-21 1400 Kickoff.md', 'Other.md']);
});

test('deleting a Yogurt meeting file removes it, and Undo writes it back', async () => {
  const folder = new FakeDir();
  await folder.write('notes/2026-12-21 1400 Kickoff.md', yogurtMeeting);
  const store = await connected(folder);
  const copy = structuredClone(store.data.notes[0]);
  store.update((data) => removeNote(data, copy.id));
  await store.settled();
  assert.deepEqual(await folder.list(), []);
  store.update((data) => data.notes.push(copy));
  await store.settled();
  assert.equal(await folder.read('notes/2026-12-21 1400 Kickoff.md'), yogurtMeeting, 'exactly as Yogurt wrote it');
});

test('a pasted transcript is saved next to the note’s images and read back', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  let note;
  store.update((data) => {
    note = addNote(data, { title: 'Kickoff ClientX' });
    note.body = 'mine';
  });
  await store.settled();
  const path = await store.saveTranscript(note, '**Ana** (00:01)\n\nHola\n');
  assert.equal(path, 'attachments/kickoff-clientx-transcript.md');
  assert.equal(await store.readAttachmentText(path), '**Ana** (00:01)\n\nHola\n');
  // Replacing it again keeps the same file; a second note gets a name of its own.
  note.transcript = path;
  assert.equal(await store.saveTranscript(note, 'v2'), path);
  assert.equal(await (await folder.read('notes/attachments/kickoff-clientx-transcript.md')).text(), 'v2');
  let other;
  store.update((data) => (other = addNote(data, { title: 'Kickoff ClientX' })));
  await store.settled();
  assert.equal(await store.saveTranscript({ ...other, file: null }, 'x'), 'attachments/kickoff-clientx-transcript-2.md');
  assert.equal(await store.readAttachmentText('attachments/missing.md'), null);
  assert.equal(await store.readAttachmentText('../todos.json'), null);
});

test('an edited summary is saved next to the note’s images, apart from the transcript', async () => {
  const folder = new FakeDir();
  const store = await connected(folder);
  let note;
  store.update((data) => {
    note = addNote(data, { title: 'Kickoff ClientX' });
    note.body = 'mine';
  });
  await store.settled();
  const path = await store.saveMeetingText(note, 'summary', '## Presupuesto\n\n- Brief el lunes\n');
  assert.equal(path, 'attachments/kickoff-clientx-summary.md');
  assert.equal(await store.readAttachmentText(path), '## Presupuesto\n\n- Brief el lunes\n');
  note.summary = path;
  assert.equal(await store.saveMeetingText(note, 'summary', 'v2'), path, 'edits keep the same file');
  assert.equal(await store.saveMeetingText(note, 'transcript', 't'), 'attachments/kickoff-clientx-transcript.md');
  assert.equal(await store.readAttachmentText(path), 'v2');
});
