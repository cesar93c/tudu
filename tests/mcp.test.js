// The MCP server: read tools, prepared changes, and apply with confirmation, against a real
// temporary folder. The client is simulated: tests answer the server's confirmation requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addComment, addSubtask, addTask, addView, createDefaultData, defaultViewConfig, ensureOption, setDone } from '../src/model.js';
import { addNote } from '../src/notes.js';
import { createServer, folderFrom } from '../mcp/server.js';
import { checklistItems } from '../mcp/changes.js';
import { runView, sectionsOf } from '../mcp/read.js';
import { checkSummary, meFromGlossary, summaryFormat } from '../mcp/summary-format.js';
import { commit, fileId, loadFolder, plannedWrites } from '../mcp/folder.js';

const today = '2026-12-05';

/** A TuDú folder with a few tasks and notes. */
function makeFolder() {
  const root = mkdtempSync(join(tmpdir(), 'tudu-mcp-'));
  const data = createDefaultData();
  const client = ensureOption(data, 'project', 'Client X');
  const home = ensureOption(data, 'project', 'Home');
  const ana = ensureOption(data, 'owner', 'Ana');
  const budget = addTask(data, { title: 'Send budget', description: 'Ask about the cotización', values: { project: client.id, owner: ana.id, deadline: '2026-12-08' } });
  addSubtask(budget, 'Draft numbers');
  addComment(budget, 'Waiting for finance');
  addTask(data, { title: 'Buy milk', values: { project: home.id } });
  addTask(data, { title: 'Untagged thing' });
  const old = addTask(data, { title: 'Old done thing' });
  setDone(old, true);
  old.completedAt = '2026-12-02T10:00:00.000Z';
  data.updatedAt = '2026-12-01T00:00:00.000Z';
  writeFileSync(join(root, 'todos.json'), JSON.stringify({ ...data, notes: undefined }, null, 2));
  mkdirSync(join(root, 'notes'));
  writeFileSync(
    join(root, 'notes', 'Kickoff.md'),
    '---\nid: n-kickoff\ntitle: Kickoff\ncreated: 2026-11-28T10:00:00.000Z\nupdated: 2026-11-28T10:20:00.000Z\npinned: false\nproject: Client X\nobsidian: keep-me\n---\n\n## Decisions\n- Presupuesto aprobado\n- [ ] Send revised brief @Ana\n- [ ] Book room\n\n## Other\nNothing here\n',
  );
  writeFileSync(join(root, 'notes', 'Groceries.md'), '---\nid: n-groc\ntitle: Groceries\nupdated: 2026-12-04T09:00:00.000Z\n---\n\nMilk, eggs, bread.\n');
  writeFileSync(join(root, 'notes', 'Ideas.md'), '---\nid: n-ideas\ntitle: Ideas\nupdated: 2026-12-03T09:00:00.000Z\n---\n\nA budget for the trip.\n');
  return root;
}

/** A server on `root` plus a fake client. `answer` decides how the "user" answers the dialog. */
async function connect(root, { elicitation = true, confirm = 'dialog', answer = () => ({ action: 'accept' }) } = {}) {
  const sent = [];
  const asked = [];
  let server;
  const replies = new Map();
  server = createServer({
    root,
    confirm,
    today: () => today,
    send: (message) => {
      if (message.method === 'elicitation/create') {
        asked.push(message.params.message);
        queueMicrotask(() => server.receive({ jsonrpc: '2.0', id: message.id, result: answer(message.params) }));
        return;
      }
      sent.push(message);
      replies.get(message.id)?.(message);
    },
  });
  let id = 0;
  const call = (method, params) =>
    new Promise((resolve) => {
      const n = ++id;
      replies.set(n, resolve);
      void server.receive({ jsonrpc: '2.0', id: n, method, params });
    });
  const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: elicitation ? { elicitation: {} } : {}, clientInfo: { name: 'test', version: '1' } });
  const tool = async (name, args = {}) => {
    const reply = await call('tools/call', { name, arguments: args });
    const text = reply.result.content[0].text;
    return { text, isError: Boolean(reply.result.isError), json: () => JSON.parse(text) };
  };
  return { call, tool, init, asked, sent };
}

const changeId = (text) => /Change (chg_\w+)/.exec(text)?.[1];
const read = (root, path) => readFileSync(join(root, path), 'utf8');
const backups = (root) => (existsSync(join(root, '.tudu-backups')) ? readdirSync(join(root, '.tudu-backups')) : []);

test('initialize, list tools and prompts', async () => {
  const root = makeFolder();
  const { init, call } = await connect(root);
  assert.equal(init.result.serverInfo.name, 'tudu');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.match(init.result.instructions, /apply_changes/);
  const tools = (await call('tools/list')).result.tools.map((t) => t.name);
  for (const name of ['list_tasks', 'list_fields', 'run_view', 'search_notes', 'get_notes', 'list_meetings_to_summarize', 'set_meeting_summary', 'quick_add', 'update_task', 'complete_task', 'add_subtask', 'add_comment', 'create_note', 'append_to_note', 'update_note', 'note_to_tasks', 'add_field', 'apply_changes']) {
    assert.ok(tools.includes(name), name);
  }
  const prompts = (await call('prompts/list')).result.prompts.map((p) => p.name);
  assert.deepEqual(prompts, ['suggest_tags', 'summarize_meetings', 'capture']);
  const prompt = await call('prompts/get', { name: 'suggest_tags', arguments: { fields: 'Owner' } });
  assert.match(prompt.result.messages[0].content.text, /missing: \["Owner"\]/);
  assert.equal((await call('nope')).error.code, -32601);
  rmSync(root, { recursive: true });
});

test('folderFrom expands ~ and needs a value', () => {
  assert.equal(folderFrom(''), null);
  assert.ok(folderFrom('~/Todos')?.endsWith('/Todos'));
  assert.ok(!folderFrom('~/Todos')?.includes('~'));
});

test('list_tasks: open tasks by default, filters, missing, ids with detail, completed_since', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const open = (await tool('list_tasks')).json();
  assert.equal(open.total, 3);
  const budget = open.tasks.find((t) => t.title === 'Send budget');
  assert.deepEqual(budget.fields, { Project: 'Client X', Deadline: '2026-12-08', Owner: 'Ana' });
  assert.equal(budget.subtasks, '0/1 done');
  assert.equal(budget.description, undefined, 'short form');

  assert.deepEqual((await tool('list_tasks', { query: 'cotizacion' })).json().tasks.map((t) => t.title), ['Send budget']);
  assert.deepEqual((await tool('list_tasks', { fields: { project: 'home' } })).json().tasks.map((t) => t.title), ['Buy milk']);
  assert.deepEqual((await tool('list_tasks', { fields: { Deadline: 'week' } })).json().tasks.map((t) => t.title), ['Send budget']);
  assert.deepEqual((await tool('list_tasks', { missing: ['Project'] })).json().tasks.map((t) => t.title), ['Untagged thing']);
  assert.deepEqual((await tool('list_tasks', { completed_since: '2026-12-01' })).json().tasks.map((t) => t.title), ['Old done thing']);

  const [detail] = (await tool('list_tasks', { ids: [budget.id] })).json().tasks;
  assert.equal(detail.description, 'Ask about the cotización');
  assert.deepEqual(detail.subtasks.map((s) => s.title), ['Draft numbers']);
  assert.equal(detail.comments[0].text, 'Waiting for finance');

  const bad = await tool('list_tasks', { fields: { Project: 'Nope' } });
  assert.ok(bad.isError);
  assert.match(bad.text, /Values: Client X, Home/);
  rmSync(root, { recursive: true });
});

test('list_fields and run_view', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const fields = (await tool('list_fields')).json().fields;
  const project = fields.find((f) => f.name === 'Project');
  assert.deepEqual(project.values.map((v) => [v.label, v.openTasks, v.notes]), [['Client X', 1, 1], ['Home', 1, 0]]);
  const view = (await tool('run_view', { name: 'all tasks' })).json();
  assert.equal(view.groups[0].items.length, 3);
  const notes = (await tool('run_view', { name: 'All notes' })).json();
  assert.equal(notes.side, 'notes');
  assert.equal(notes.groups[0].items[0].markdown, undefined, 'no note text');
  const unknown = await tool('run_view', { name: 'Nope' });
  assert.ok(unknown.isError);
  assert.match(unknown.text, /All tasks \(tasks\)/);
  rmSync(root, { recursive: true });
});

test('run_view orders notes the way the view says', () => {
  const data = createDefaultData();
  const old = addNote(data, { title: 'Old, edited today' });
  const fresh = addNote(data, { title: 'New, not edited' });
  Object.assign(old, { created: '2026-01-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z' });
  Object.assign(fresh, { created: '2026-11-01T00:00:00.000Z', updated: '2026-11-01T00:00:00.000Z' });
  addView(data, 'Newest', { ...defaultViewConfig(), sortBy: 'created' }, 'notes');
  const titles = (name) => runView(data, '2026-12-09', { name }).groups[0].items.map((n) => n.title);
  assert.deepEqual(titles('All notes'), ['Old, edited today', 'New, not edited']);
  assert.deepEqual(titles('Newest'), ['New, not edited', 'Old, edited today']);
});

test('search_notes never returns note text: totals, facets, snippets, tokens', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const all = (await tool('search_notes')).json();
  assert.equal(all.total, 3);
  assert.deepEqual(all.notes.map((n) => n.title), ['Groceries', 'Ideas', 'Kickoff'], 'most recently edited first');
  assert.ok(all.notes.every((n) => n.markdown === undefined && n.tokens > 0));

  const found = (await tool('search_notes', { query: 'presupuesto' })).json();
  assert.equal(found.total, 1);
  assert.deepEqual(found.facets.Project, { 'Client X': 1 });
  assert.equal(found.notes[0].snippets[0], '## Decisions\n- Presupuesto aprobado\n- [ ] Send revised brief @Ana');
  assert.ok(!JSON.stringify(found).includes('Book room'), 'no text beyond the snippets');

  assert.equal((await tool('search_notes', { query: '#client_x' })).json().total, 1);
  assert.equal((await tool('search_notes', { missing: ['Project'] })).json().total, 2);
  assert.equal((await tool('search_notes', { since: '2026-12-04' })).json().total, 1);
  assert.equal((await tool('search_notes', { limit: 1 })).json().more, 2);
  rmSync(root, { recursive: true });
});

test('get_notes: at most 5, whole or only matching sections', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const [full] = (await tool('get_notes', { ids: ['n-kickoff'] })).json().notes;
  assert.match(full.markdown, /Book room/);
  const [part] = (await tool('get_notes', { ids: ['n-kickoff'], mode: 'sections', query: 'presupuesto' })).json().notes;
  assert.equal(part.sections.length, 1);
  assert.ok(!part.sections[0].includes('Nothing here'));
  const many = await tool('get_notes', { ids: ['a', 'b', 'c', 'd', 'e', 'f'] });
  assert.ok(many.isError);
  assert.match(many.text, /Ask the user/);
  rmSync(root, { recursive: true });
});

test('sectionsOf splits by headings, or paragraphs without them', () => {
  assert.deepEqual(sectionsOf('Intro\n## A\none\n### A1\ntwo\n## B\nthree'), ['Intro', '## A\none', '### A1\ntwo', '## B\nthree']);
  assert.deepEqual(sectionsOf('One\nstill one\n\nTwo'), ['One\nstill one', 'Two']);
});

test('preparing writes nothing; apply asks the user, writes, and keeps a backup', async () => {
  const root = makeFolder();
  const before = read(root, 'todos.json');
  const { tool, asked } = await connect(root);
  const prepared = await tool('quick_add', { text: '- Call Ana #Client_X @Ana !high ^2026-12-10\n- Plan offsite #Offsite' });
  assert.ok(!prepared.isError, prepared.text);
  assert.match(prepared.text, /New task: “Call Ana” — Project: Client X, Deadline: 2026-12-10, Owner: Ana, Importance: High/);
  assert.match(prepared.text, /New task: “Plan offsite” — Project: Offsite \(new value: Project Offsite\)/);
  assert.equal(read(root, 'todos.json'), before, 'nothing written yet');

  const applied = await tool('apply_changes', { ids: [changeId(prepared.text)] });
  assert.ok(!applied.isError, applied.text);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /Call Ana/);
  const data = JSON.parse(read(root, 'todos.json'));
  assert.deepEqual(data.tasks.slice().sort((a, b) => a.order - b.order).slice(0, 2).map((t) => t.title), ['Call Ana', 'Plan offsite'], 'in the order given, on top');
  assert.ok(data.updatedAt > '2026-12-01', 'updatedAt moves so the app treats the file as newer');
  assert.equal('notes' in data, false);
  const [backup] = backups(root);
  assert.equal(read(root, `.tudu-backups/${backup}/todos.json`), before);
  // Applied changes are gone.
  assert.ok((await tool('apply_changes', { ids: [changeId(prepared.text)] })).isError);
  rmSync(root, { recursive: true });
});

test('declining writes nothing', async () => {
  const root = makeFolder();
  const before = read(root, 'todos.json');
  const { tool } = await connect(root, { answer: () => ({ action: 'decline' }) });
  const prepared = await tool('complete_task', { ids: [JSON.parse(before).tasks[0].id] });
  const result = await tool('apply_changes', { ids: [changeId(prepared.text)] });
  assert.match(result.text, /declined\. Nothing was written/);
  assert.equal(read(root, 'todos.json'), before);
  assert.deepEqual(backups(root), []);
  rmSync(root, { recursive: true });
});

test('without a confirmation dialog nothing is written, unless TUDU_CONFIRM=client', async () => {
  const root = makeFolder();
  const before = read(root, 'todos.json');
  const plain = await connect(root, { elicitation: false });
  const id = changeId((await plain.tool('add_field', { name: 'Client', type: 'pick-list', values: ['Acme'] })).text);
  const refused = await plain.tool('apply_changes', { ids: [id] });
  assert.ok(refused.isError);
  assert.match(refused.text, /TUDU_CONFIRM=client/);
  assert.equal(read(root, 'todos.json'), before);

  const trusting = await connect(root, { elicitation: false, confirm: 'client' });
  const id2 = changeId((await trusting.tool('add_field', { name: 'Client', type: 'pick-list', values: ['Acme'] })).text);
  assert.ok(!(await trusting.tool('apply_changes', { ids: [id2] })).isError);
  assert.ok(JSON.parse(read(root, 'todos.json')).fields.some((f) => f.name === 'Client'));
  rmSync(root, { recursive: true });
});

test('a change prepared before the file changed is not applied', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const tasks = JSON.parse(read(root, 'todos.json')).tasks;
  const id = changeId((await tool('add_comment', { id: tasks[0].id, text: 'Sent' })).text);
  // TuDú (or another app) saves in between.
  const later = new Date(Date.now() + 5000);
  utimesSync(join(root, 'todos.json'), later, later);
  const result = await tool('apply_changes', { ids: [id] });
  assert.ok(result.isError);
  assert.match(result.text, /files changed/);
  assert.equal(JSON.parse(read(root, 'todos.json')).tasks[0].comments.length, tasks[0].comments.length);
  rmSync(root, { recursive: true });
});

test('several changes apply together with one confirmation', async () => {
  const root = makeFolder();
  const { tool, asked } = await connect(root);
  const tasks = (await tool('list_tasks')).json().tasks;
  const untagged = tasks.find((t) => t.title === 'Untagged thing');
  const milk = tasks.find((t) => t.title === 'Buy milk');
  const a = changeId((await tool('update_task', { id: untagged.id, fields: { Project: 'Home', Importance: 'low' } })).text);
  const b = changeId((await tool('add_subtask', { id: milk.id, titles: ['Oat', 'Almond'] })).text);
  const c = changeId((await tool('update_note', { id: 'n-groc', fields: { Project: 'Home' } })).text);
  const result = await tool('apply_changes', { ids: [a, b, c] });
  assert.ok(!result.isError, result.text);
  assert.equal(asked.length, 1);
  assert.match(asked[0], /these 3 changes/);
  const data = JSON.parse(read(root, 'todos.json'));
  const project = data.fields.find((f) => f.id === 'project');
  const home = project.options.find((o) => o.label === 'Home').id;
  assert.equal(data.tasks.find((t) => t.title === 'Untagged thing').values.project, home);
  assert.equal(data.tasks.find((t) => t.title === 'Buy milk').subtasks.length, 2);
  assert.match(read(root, 'notes/Groceries.md'), /project: Home/);
  rmSync(root, { recursive: true });
});

test('update_task summaries show before and after; bad input is explained', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const budget = (await tool('list_tasks', { query: 'budget' })).json().tasks[0];
  const prepared = await tool('update_task', { id: budget.id, title: 'Send final budget', fields: { Owner: null, Deadline: 'friday' } });
  assert.match(prepared.text, /Title: “Send budget” → “Send final budget”/);
  assert.match(prepared.text, /Owner: Ana → \(none\)/);
  assert.match(prepared.text, /Deadline: 2026-12-08 → 2026-12-11/);
  assert.match((await tool('update_task', { id: budget.id, fields: { Importance: 'urgent' } })).text, /Importance is High, Medium, Low/);
  assert.match((await tool('update_task', { id: budget.id, fields: { Nope: 'x' } })).text, /no field “Nope”/);
  assert.match((await tool('update_task', { id: 'missing' })).text, /No task with id missing/);
  assert.match((await tool('update_task', { id: budget.id, title: 'Send budget' })).text, /Nothing would change/);
  rmSync(root, { recursive: true });
});

test('notes: create, append, replace a passage, rename; other apps’ header keys are kept', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const create = changeId((await tool('create_note', { title: 'Weekly sync', markdown: '## Notes\n- [ ] Follow up', fields: { Project: 'Client X', Owner: 'Ana' } })).text);
  const append = changeId((await tool('append_to_note', { id: 'n-kickoff', markdown: '## Follow-up\nCall Ana' })).text);
  assert.ok(!(await tool('apply_changes', { ids: [create, append] })).isError);
  const weekly = read(root, 'notes/Weekly sync.md');
  assert.match(weekly, /title: Weekly sync/);
  assert.match(weekly, /project: Client X/);
  assert.match(weekly, /- \[ \] Follow up/);
  const kickoff = read(root, 'notes/Kickoff.md');
  assert.match(kickoff, /Nothing here\n\n## Follow-up\nCall Ana\n$/);
  assert.match(kickoff, /obsidian: keep-me/);

  // find must appear exactly once.
  assert.match((await tool('update_note', { id: 'n-kickoff', find: '- [ ]', replace: '-' })).text, /appears 2 times/);
  assert.match((await tool('update_note', { id: 'n-kickoff', find: 'not there', replace: '' })).text, /isn’t in the note/);
  const edit = await tool('update_note', { id: 'n-kickoff', find: 'Presupuesto aprobado', replace: 'Presupuesto aprobado (USD 10k)', title: 'Kickoff Client X' });
  assert.match(edit.text, /- Presupuesto aprobado\n/);
  assert.match(edit.text, /\+ Presupuesto aprobado \(USD 10k\)/);
  assert.ok(!(await tool('apply_changes', { ids: [changeId(edit.text)] })).isError);
  assert.equal(existsSync(join(root, 'notes/Kickoff.md')), false, 'renamed');
  assert.match(read(root, 'notes/Kickoff Client X.md'), /USD 10k/);
  // The backup of that apply has the old file.
  const latest = backups(root).sort().at(-1);
  assert.match(read(root, `.tudu-backups/${latest}/notes/Kickoff.md`), /Presupuesto aprobado\n/);
  rmSync(root, { recursive: true });
});

test('note_to_tasks: checklist items become tasks with the note’s values', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  const all = await tool('note_to_tasks', { id: 'n-kickoff' });
  assert.match(all.text, /New task: “Send revised brief” — Project: Client X, Owner: Ana/);
  assert.match(all.text, /New task: “Book room” — Project: Client X/);
  const one = await tool('note_to_tasks', { id: 'n-kickoff', items: ['book room'] });
  assert.ok(!(await tool('apply_changes', { ids: [changeId(one.text)] })).isError);
  const task = JSON.parse(read(root, 'todos.json')).tasks.find((t) => t.title === 'Book room');
  assert.equal(task.description, 'From note “Kickoff”');
  assert.match((await tool('note_to_tasks', { id: 'n-groc' })).text, /no unchecked checklist items/);
  assert.deepEqual(checklistItems('- [ ] a\n- [x] b\n* [ ] c\n1. [ ] d'), ['a', 'c', 'd']);
  rmSync(root, { recursive: true });
});

test('add_field refuses a name in use and values on non-pick-lists', async () => {
  const root = makeFolder();
  const { tool } = await connect(root);
  assert.match((await tool('add_field', { name: 'project', type: 'text' })).text, /already a field/);
  assert.match((await tool('add_field', { name: 'Due', type: 'date', values: ['x'] })).text, /Only a pick-list/);
  assert.match((await tool('add_field', { name: 'Tags', type: 'pick-list', multiple: true, values: ['a', 'b'] })).text, /several values allowed\) with values a, b/);
  rmSync(root, { recursive: true });
});

test('commit refuses paths outside the folder and prunes old backups', () => {
  const root = makeFolder();
  assert.throws(() => commit(root, [{ path: '../evil.txt', text: 'x' }]), /outside the TuDú folder/);
  assert.equal(existsSync(join(root, '..', 'evil.txt')), false);
  mkdirSync(join(root, '.tudu-backups', '2026-11-01T00-00-00-000Z'), { recursive: true });
  mkdirSync(join(root, '.tudu-backups', 'keep-this-folder'), { recursive: true });
  commit(root, [{ path: 'notes/New.md', text: 'hello' }], new Date('2026-12-05T12:00:00.000Z'));
  const left = backups(root).sort();
  assert.deepEqual(left, ['2026-12-05T12-00-00-000Z', 'keep-this-folder']);
  assert.equal(read(root, 'notes/New.md'), 'hello');
  rmSync(root, { recursive: true });
});

// ---- Meetings recorded by Yogurt ----------------------------------------------------

/** A Yogurt meeting file (made up), as Yogurt's "save a copy to a folder" writes it. */
const yogurtFile = (id, title, words) => `---
yogurt-id: ${id}
date: 2026-12-04T14:00
end: 2026-12-04T14:45
event-title: ${title}
attendees:
  - Ana
---

# ${title}

4 de diciembre de 2026, 14:00

## Presupuesto

- Ana manda el brief el viernes
- [ ] Revisar números

## Transcripción

**Ana** (00:12)

${words}
`;

/**
 * makeFolder plus two meetings: "Kickoff call", joined to the user's note n-mine, which has its
 * own edited summary; and "Retro", which nobody joined yet.
 */
function makeMeetingFolder() {
  const root = makeFolder();
  writeFileSync(join(root, 'notes', '2026-12-04 1400 Kickoff call.md'), yogurtFile('mtg-1', 'Kickoff call', 'Arranquemos con el presupuesto.'));
  writeFileSync(join(root, 'notes', '2026-12-04 1600 Retro.md'), yogurtFile('mtg-2', 'Retro', 'Hablemos de la retro.'));
  writeFileSync(
    join(root, 'notes', 'Kickoff call.md'),
    '---\nid: n-mine\ntitle: Kickoff call\ncreated: 2026-12-04T14:01:00.000Z\nupdated: 2026-12-04T15:00:00.000Z\npinned: false\nmeeting: mtg-1\nsummary: attachments/kickoff-call-summary.md\n---\n\nLlamar a contabilidad\n',
  );
  mkdirSync(join(root, 'notes', 'attachments'));
  writeFileSync(join(root, 'notes', 'attachments', 'kickoff-call-summary.md'), '## Presupuesto\n\n- Ana manda el brief el lunes (corregido)\n');
  return root;
}

test('meetings: listed once, found by their summary and transcript, with the user’s copies', async () => {
  const root = makeMeetingFolder();
  const { tool } = await connect(root);
  const all = (await tool('search_notes')).json();
  assert.equal(all.total, 5, 'the joined meeting is one note (the user’s), the loose one shows on its own');
  const kickoff = all.notes.find((n) => n.id === 'n-mine');
  assert.equal(kickoff.meeting.title, 'Kickoff call');
  assert.equal(kickoff.meeting.start, '2026-12-04T14:00');
  assert.match(kickoff.meeting.summary.from, /the user/);
  assert.equal(kickoff.meeting.transcript.from, 'Yogurt');
  assert.ok(kickoff.meeting.transcript.tokens > 0);
  assert.ok(!all.notes.some((n) => n.id !== 'n-mine' && n.title === 'Kickoff call'));

  const corrected = (await tool('search_notes', { query: 'corregido' })).json();
  assert.deepEqual(corrected.notes.map((n) => n.id), ['n-mine']);
  assert.match(corrected.notes[0].snippets[0], /^\[Summary\] /);
  assert.equal((await tool('search_notes', { query: 'viernes' })).json().notes.filter((n) => n.id === 'n-mine').length, 0, 'the user’s summary replaces Yogurt’s');
  const said = (await tool('search_notes', { query: 'arranquemos' })).json();
  assert.deepEqual(said.notes.map((n) => n.id), ['n-mine']);
  assert.match(said.notes[0].snippets[0], /^\[Transcript\] /);
  rmSync(root, { recursive: true });
});

test('meetings: get_notes gives the notes and summary, the transcript only when asked', async () => {
  const root = makeMeetingFolder();
  const { tool } = await connect(root);
  const [mine] = (await tool('get_notes', { ids: ['n-mine'] })).json().notes;
  assert.equal(mine.markdown, 'Llamar a contabilidad\n');
  assert.match(mine.summary, /corregido/);
  assert.equal(mine.transcript, undefined);
  assert.match(mine.transcriptLeftOut, /parts \["transcript"\]/);
  const [withTranscript] = (await tool('get_notes', { ids: ['n-mine'], parts: ['transcript'] })).json().notes;
  assert.match(withTranscript.transcript, /Arranquemos/);
  assert.equal(withTranscript.markdown, undefined);
  const yogurtNote = (await tool('search_notes', { query: 'retro' })).json().notes[0];
  assert.equal(yogurtNote.id, fileId('2026-12-04 1600 Retro.md'), 'a file with no id keeps one between calls');
  assert.match(yogurtNote.id, /^file-[0-9a-f]{8}$/);
  // Yogurt's file of a joined meeting stands for the user's note.
  const [byFile] = (await tool('get_notes', { ids: [fileId('2026-12-04 1400 Kickoff call.md')] })).json().notes;
  assert.equal(byFile.id, 'n-mine');
  const [sections] = (await tool('get_notes', { ids: ['n-mine'], mode: 'sections', query: 'presupuesto' })).json().notes;
  assert.deepEqual(sections.sections.map((s) => s.part), ['summary', 'transcript']);
  assert.match((await tool('get_notes', { ids: ['n-mine'], parts: ['nope'] })).text, /Unknown part/);
  const [loose] = (await tool('get_notes', { ids: [yogurtNote.id] })).json().notes;
  assert.equal(loose.title, 'Retro');
  assert.equal(loose.markdown, '', 'nobody wrote notes for it yet');
  assert.match(loose.summary, /viernes/);
  rmSync(root, { recursive: true });
});

test('meetings: changes go to the user’s note and copies, never to Yogurt’s file', async () => {
  const root = makeMeetingFolder();
  const yogurt1 = read(root, 'notes/2026-12-04 1400 Kickoff call.md');
  const yogurt2 = read(root, 'notes/2026-12-04 1600 Retro.md');
  const { tool } = await connect(root);
  const ids = Object.fromEntries((await tool('search_notes')).json().notes.map((n) => [n.title, n.id]));

  // Editing the user's summary copy, and the transcript (no copy yet: one is made from Yogurt's).
  const summary = await tool('update_note', { id: 'n-mine', part: 'summary', find: 'lunes (corregido)', replace: 'martes' });
  assert.ok(!summary.isError, summary.text);
  assert.match(summary.text, /In the summary:/);
  const transcript = await tool('append_to_note', { id: 'n-mine', part: 'transcript', markdown: '**Cesar** (00:30)\n\nDale.' });
  assert.match(transcript.text, /Saved as the user’s own copy of the transcript/);
  // Retro: nobody joined it, so adding to it starts the user's note, joined.
  const retro = await tool('append_to_note', { id: ids.Retro, markdown: '- [ ] Mandar resumen' });
  assert.match(retro.text, /Starts the user’s note for this meeting/);
  const applied = await tool('apply_changes', { ids: [summary, transcript, retro].map((r) => changeId(r.text)) });
  assert.ok(!applied.isError, applied.text);

  assert.equal(read(root, 'notes/2026-12-04 1400 Kickoff call.md'), yogurt1, 'Yogurt’s files are untouched');
  assert.equal(read(root, 'notes/2026-12-04 1600 Retro.md'), yogurt2);
  assert.equal(read(root, 'notes/attachments/kickoff-call-summary.md'), '## Presupuesto\n\n- Ana manda el brief el martes\n');
  assert.match(read(root, 'notes/attachments/kickoff-call-transcript.md'), /Arranquemos con el presupuesto\.\n\n\*\*Cesar\*\* \(00:30\)\n\nDale\.\n$/);
  const mine = read(root, 'notes/Kickoff call.md');
  assert.match(mine, /^summary: attachments\/kickoff-call-summary\.md$/m);
  assert.match(mine, /^transcript: attachments\/kickoff-call-transcript\.md$/m);
  assert.match(mine, /Llamar a contabilidad\n$/, 'the user’s notes unchanged');
  const retroNote = read(root, 'notes/Retro.md');
  assert.match(retroNote, /^meeting: mtg-2$/m);
  assert.match(retroNote, /- \[ \] Mandar resumen/);
  // Now joined: the meeting shows once, as the new note.
  assert.equal((await tool('search_notes', { query: 'retro' })).json().notes.length, 1);

  assert.match((await tool('update_note', { id: 'n-groc', part: 'summary', find: 'x', replace: 'y' })).text, /isn’t a meeting/);
  const tasks = await tool('note_to_tasks', { id: 'n-mine', part: 'summary' });
  assert.match(tasks.text, /has no unchecked checklist items/, 'the user’s summary has none');
  const fromYogurt = await tool('note_to_tasks', { id: ids.Retro, part: 'summary' });
  assert.match(fromYogurt.text, /New task: “Revisar números”/);
  rmSync(root, { recursive: true });
});

test('the connector refuses to write a Yogurt meeting file', () => {
  const root = makeMeetingFolder();
  const loaded = loadFolder(root);
  const file = loaded.data.notes.find((n) => n.file === '2026-12-04 1600 Retro.md');
  assert.throws(() => plannedWrites(loaded, [/** @type {any} */ (file).id]), /Yogurt.s meeting file/);
  rmSync(root, { recursive: true });
});

/** A summary in the format: six sections, the TL;DR given. @param {string} tldr */
const sixSections = (tldr) =>
  `## Participantes\n- Ana — High — se presenta\n\n## TL;DR\n${tldr}\n\n## Resumen por tema\n### Presupuesto\nSe revisó.\n\n## Decisiones\n- Ninguna.\n\n## Acciones y próximos pasos\n- [ ] Mandar el brief — Ana — 2026-12-07 (03:10)\n\n## Preguntas abiertas y riesgos\n- Ninguna.`;

test('AI summaries: list what waits, write with the mark, list again when the transcript changes', async () => {
  const root = makeMeetingFolder();
  const yogurt2 = read(root, 'notes/2026-12-04 1600 Retro.md');
  const { tool, call } = await connect(root);

  const first = (await tool('list_meetings_to_summarize')).json();
  assert.equal(first.total, 2);
  const byTitle = Object.fromEntries(first.meetings.map((m) => [m.title, m]));
  assert.deepEqual(Object.keys(byTitle).sort(), ['Kickoff call', 'Retro']);
  assert.equal(byTitle['Kickoff call'].id, 'n-mine');
  assert.equal(byTitle['Kickoff call'].summaryNow, 'one edited by the user');
  assert.equal(byTitle.Retro.summaryNow, 'Yogurt’s');
  assert.ok(first.transcriptTokens > 0 && first.meetings.every((m) => m.transcriptTokens > 0 && m.why === 'no AI summary yet'));
  assert.ok(!JSON.stringify(first).includes('Arranquemos'), 'no transcript text');
  assert.match(first.glossary, /Glosario de reuniones/);

  // The glossary is a note of the user's, returned whole.
  writeFileSync(join(root, 'notes', 'Glosario de reuniones.md'), '---\nid: n-glossary\ntitle: Glosario de reuniones\n---\n\nR/GA — se escribe así\n');
  const listed = (await tool('list_meetings_to_summarize')).json();
  assert.deepEqual(listed.glossary, { title: 'Glosario de reuniones', markdown: 'R/GA — se escribe así\n' });

  // Notes typed in Yogurt come with the user's notes, apart.
  const [read1] = (await tool('get_notes', { ids: ['n-mine'], parts: ['notes', 'transcript'] })).json().notes;
  assert.equal(read1.typedInYogurt, undefined, 'this meeting has none');

  const retroId = listed.meetings.find((m) => m.title === 'Retro').id;
  const kickoff = await tool('set_meeting_summary', { id: 'n-mine', markdown: sixSections('Presupuesto aprobado.') });
  assert.match(kickoff.text, /AI summary, replacing the summary the user edited/);
  const retro = await tool('set_meeting_summary', { id: retroId, markdown: sixSections('Retro del mes.'), title: 'Retro de diciembre' });
  assert.match(retro.text, /replacing Yogurt’s summary/);
  assert.match(retro.text, /Starts the user’s note/);
  assert.match(retro.text, /Title: “Retro” → “Retro de diciembre”/);
  assert.match((await tool('set_meeting_summary', { id: 'n-groc', markdown: 'x' })).text, /isn’t a meeting/);
  assert.match((await tool('set_meeting_summary', { id: 'n-mine', markdown: '  ' })).text, /empty/);
  assert.ok(!(await tool('apply_changes', { ids: [changeId(kickoff.text), changeId(retro.text)] })).isError);

  assert.equal(read(root, 'notes/2026-12-04 1600 Retro.md'), yogurt2, 'Yogurt’s file untouched');
  assert.equal(read(root, 'notes/attachments/kickoff-call-summary.md'), `${sixSections('Presupuesto aprobado.')}\n`);
  const mine = read(root, 'notes/Kickoff call.md');
  assert.match(mine, /^summary-by: tudu-mcp$/m);
  assert.match(mine, /^summary-of: "?[0-9a-f]{8}"?$/m);
  assert.match(mine, /^summary-at: 2026-/m);
  const retroNote = read(root, 'notes/Retro de diciembre.md');
  assert.match(retroNote, /^meeting: mtg-2$/m);
  assert.match(retroNote, /^summary: attachments\/retro-de-diciembre-summary\.md$/m);
  assert.equal(read(root, 'notes/attachments/retro-de-diciembre-summary.md'), `${sixSections('Retro del mes.')}\n`);
  assert.equal((await tool('list_meetings_to_summarize')).json().total, 0, 'nothing waits any more');
  const [summarized] = (await tool('get_notes', { ids: ['n-mine'] })).json().notes;
  assert.equal(summarized.summary, `${sixSections('Presupuesto aprobado.')}\n`);
  assert.match(summarized.meeting.summary.from, /^AI/);

  // Editing the summary by hand keeps the mark; a changed transcript lists the meeting again.
  assert.ok(!(await tool('apply_changes', { ids: [changeId((await tool('update_note', { id: 'n-mine', part: 'summary', find: 'aprobado', replace: 'aprobado (USD 10k)' })).text)] })).isError);
  assert.equal((await tool('list_meetings_to_summarize')).json().total, 0);
  writeFileSync(join(root, 'notes', '2026-12-04 1400 Kickoff call.md'), yogurtFile('mtg-1', 'Kickoff call', 'Arranquemos, ahora con otro tema.'));
  const again = (await tool('list_meetings_to_summarize')).json();
  assert.equal(again.total, 1);
  assert.equal(again.meetings[0].why, 'the transcript changed since its AI summary');
  assert.equal(again.meetings[0].summaryNow, 'an earlier AI summary');

  // A summary prepared before the transcript changes isn't applied.
  const stale = await tool('set_meeting_summary', { id: 'n-mine', markdown: 'Otra' });
  writeFileSync(join(root, 'notes', '2026-12-04 1400 Kickoff call.md'), yogurtFile('mtg-1', 'Kickoff call', 'Y otra vez distinto.'));
  utimesSync(join(root, 'notes', '2026-12-04 1400 Kickoff call.md'), new Date(), new Date(Date.now() + 5000));
  assert.match((await tool('apply_changes', { ids: [changeId(stale.text)] })).text, /changed since/);

  // The prompt: the steps, passing the user's name on; the format comes with the list.
  const prompt = (await call('prompts/get', { name: 'summarize_meetings', arguments: { me: 'Cesar' } })).result.messages[0].content.text;
  assert.match(prompt, /`list_meetings_to_summarize` with me: "Cesar"/);
  assert.match(prompt, /`format`/);
  assert.doesNotMatch(prompt, /## Summary structure/, 'the format is given once, by the list');
  assert.doesNotMatch((await call('prompts/get', { name: 'summarize_meetings' })).result.messages[0].content.text, /with me:/);
  rmSync(root, { recursive: true });
});

test('AI summaries: the list gives the format and the user’s name; a summary off the format is refused', async () => {
  const root = makeMeetingFolder();
  const { tool } = await connect(root);

  // Without a glossary: the format, with owners as plain text.
  const bare = (await tool('list_meetings_to_summarize')).json();
  assert.match(bare.format, /## Summary structure/);
  assert.match(bare.format, /Room speaker 1/);
  assert.match(bare.format, /plain text \(no @\)/);
  assert.match(bare.me, /^Unknown/);

  // The glossary's "Yo:" line names the user; an argument wins over it.
  writeFileSync(join(root, 'notes', 'Glosario de reuniones.md'), '---\nid: n-glossary\ntitle: Glosario de reuniones\n---\n\nYo: Cesar Requena\nR/GA — se escribe así\n');
  const named = (await tool('list_meetings_to_summarize')).json();
  assert.equal(named.me, 'Cesar Requena');
  assert.match(named.format, /`@Cesar_Requena`/);
  assert.equal((await tool('list_meetings_to_summarize', { me: 'Ana' })).json().me, 'Ana');

  // Refused: not the six sections. Allowed: one line for a recording with no content.
  const one = await tool('set_meeting_summary', { id: 'n-mine', markdown: '## TL;DR\nPresupuesto aprobado.' });
  assert.ok(one.isError);
  assert.match(one.text, /exactly six “##” sections.*it has 1: “TL;DR”/);
  assert.match(one.text, /Nothing was prepared/);
  const loose = await tool('set_meeting_summary', { id: 'n-mine', markdown: 'Hablamos del presupuesto.\n\nAna manda el brief.' });
  assert.ok(loose.isError);
  assert.match(loose.text, /none of the six/);
  assert.ok(!(await tool('set_meeting_summary', { id: 'n-mine', markdown: 'Grabación de prueba, sin contenido.' })).isError);

  // An action item off the format is pointed out, not refused.
  const off = await tool('set_meeting_summary', { id: 'n-mine', markdown: sixSections('Ok.').replace('— Ana — 2026-12-07 (03:10)', '(Ana)') });
  assert.ok(!off.isError, off.text);
  assert.match(off.text, /Check: 1 action item not in the form “- \[ \] Action — Owner — Due date \(mm:ss\)”: “Mandar el brief \(Ana\)”/);
  assert.doesNotMatch((await tool('set_meeting_summary', { id: 'n-mine', markdown: sixSections('Ok.') })).text, /Check:/);
  rmSync(root, { recursive: true });
});

test('summary format: the user’s name from the glossary, and the check', () => {
  assert.equal(meFromGlossary('R/GA — así\nYo: Cesar\n'), 'Cesar');
  assert.equal(meFromGlossary('- **Yo:** Cesar Requena'), 'Cesar Requena');
  assert.equal(meFromGlossary('Mi nombre: Ana'), 'Ana');
  assert.equal(meFromGlossary('Yogurt: la app que graba\nyo — pronombre'), null);
  assert.equal(meFromGlossary(''), null);
  assert.doesNotMatch(summaryFormat(null), /`@/);
  assert.match(summaryFormat('Cesar'), /When the owner is Cesar, write it as `@Cesar`/);

  assert.deepEqual(checkSummary(sixSections('Ok.')), { error: null, notes: [] });
  assert.equal(checkSummary('Una línea.').error, null);
  assert.match(String(checkSummary(`${sixSections('Ok.')}\n\n## Extra\nx`).error), /it has 7/);
  // "##" inside a code block isn't a section; "###" topics aren't either.
  assert.equal(checkSummary(sixSections('```\n## no\n```')).error, null);
  // Several transcript times, and owners with @, are fine.
  const items = sixSections('Ok.').replace('- [ ] Mandar el brief — Ana — 2026-12-07 (03:10)', '- [ ] Mandar el brief — @Cesar — No agreed date (03:10, 1:02:15)\n- [ ] Llamar\n- Proposed: algo');
  assert.deepEqual(checkSummary(items).notes, ['1 action item not in the form “- [ ] Action — Owner — Due date (mm:ss)”: “Llamar”']);
});

test('notes typed in Yogurt come with the user’s notes', async () => {
  const root = makeMeetingFolder();
  writeFileSync(join(root, 'notes', '2026-12-04 1400 Kickoff call.md'), yogurtFile('mtg-1', 'Kickoff call', 'Arranquemos.').replace('## Transcripción', '## Mis notas\n\nLlamar a contabilidad\n\n## Transcripción'));
  const { tool } = await connect(root);
  const [mine] = (await tool('get_notes', { ids: ['n-mine'] })).json().notes;
  assert.equal(mine.typedInYogurt, 'Llamar a contabilidad');
  assert.ok(!mine.summary.includes('contabilidad'), 'not in the summary any more');
  const found = (await tool('search_notes', { query: 'contabilidad' })).json().notes.find((n) => n.id === 'n-mine');
  assert.ok(found.snippets.some((t) => t.startsWith('[Typed in Yogurt]') || t.includes('contabilidad')));


  // Once the app has added them to the user's note, they're only there.
  writeFileSync(join(root, 'notes', 'Kickoff call.md'), readFileSync(join(root, 'notes', 'Kickoff call.md'), 'utf8').replace('meeting: mtg-1\n', 'meeting: mtg-1\nyogurt-notes-added: mtg-1\n'));
  const added = (await tool('get_notes', { ids: ['n-mine'] })).json().notes[0];
  assert.equal(added.typedInYogurt, undefined);

  // A note Claude starts for a meeting gets them in its text.
  writeFileSync(join(root, 'notes', '2026-12-04 1600 Retro.md'), yogurtFile('mtg-2', 'Retro', 'Hablemos.').replace('## Transcripción', '## Mis notas\n\nRevisar el tablero\n\n## Transcripción'));
  const started = await tool('append_to_note', { id: fileId('2026-12-04 1600 Retro.md'), markdown: 'Algo más' });
  assert.ok(!(await tool('apply_changes', { ids: [changeId(started.text)] })).isError);
  const retro = readdirSync(join(root, 'notes')).find((n) => n.startsWith('Retro'));
  const text = readFileSync(join(root, 'notes', /** @type {string} */ (retro)), 'utf8');
  assert.match(text, /^yogurt-notes-added: mtg-2$/m);
  assert.match(text, /Revisar el tablero\n\nAlgo más/);
  rmSync(root, { recursive: true });
});

