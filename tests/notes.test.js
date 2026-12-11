import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHeader, formatScalar, parseHeader, splitFrontmatter } from '../src/frontmatter.js';
import { addField, addView, createDefaultData, defaultViewConfig, ensureOption, normalizeData, removeField, removeOption, setFieldMultiple } from '../src/model.js';
import {
  addNote, attachmentName, attachmentsIn, excerpt, needsRename, noteFields, noteFromFile, noteToFile, safeFileBase, sortNotes, uniqueFileName,
} from '../src/notes.js';
import { buildGroups, countTasks, groupableFields, viewsOf } from '../src/query.js';

const OBSIDIAN = `---
title: Weekly review
project: [ClientX, Home]
owner: Ana
aliases:
  - weekly
  - review
cssclasses: [wide] # keep me
nested:
  a: 1
---

Links to [[Project Alpha]].
`;

// ---- Front matter -----------------------------------------------------------

test('splitFrontmatter separates header and body, and handles files without one', () => {
  const { header, body } = splitFrontmatter('---\r\na: 1\r\n---\r\n\r\nHello\r\n');
  assert.deepEqual(header, ['a: 1']);
  assert.equal(body, 'Hello\n');
  assert.deepEqual(splitFrontmatter('Just text'), { header: null, body: 'Just text' });
  assert.equal(splitFrontmatter('---\nnot closed').header, null);
});

test('parseHeader reads scalars and lists, and leaves complex values unparsed', () => {
  const entries = parseHeader(splitFrontmatter(OBSIDIAN).header ?? []);
  const value = (k) => entries.find((e) => e.key === k)?.value;
  assert.equal(value('title'), 'Weekly review');
  assert.deepEqual(value('project'), ['ClientX', 'Home']);
  assert.deepEqual(value('aliases'), ['weekly', 'review']);
  assert.deepEqual(value('cssclasses'), ['wide']);
  assert.equal(value('nested'), undefined, 'a nested map is not parsed');
  const quoted = parseHeader(['a: "x: y"', "b: 'it''s'", 'c: true', 'd: [\'a, b\', c]']);
  assert.deepEqual(quoted.map((e) => e.value), ['x: y', "it's", true, ['a, b', 'c']]);
});

test('formatScalar quotes only when YAML would read something else', () => {
  assert.equal(formatScalar('ClientX'), 'ClientX');
  assert.equal(formatScalar('Client X'), 'Client X');
  assert.equal(formatScalar('2026-11-28'), '2026-11-28');
  assert.equal(formatScalar('true'), '"true"');
  assert.equal(formatScalar('#tag'), '"#tag"');
  assert.equal(formatScalar('a: b'), '"a: b"');
  assert.equal(formatScalar('a, b', true), '"a, b"');
  assert.equal(formatScalar('12'), '"12"');
});

test('buildHeader keeps unknown keys and unchanged values verbatim', () => {
  const entries = parseHeader(['title: Old', 'cssclasses: [wide] # keep me', 'owner: Ana']);
  const lines = buildHeader(entries, [['title', 'New'], ['owner', 'Ana'], ['pinned', false]]);
  assert.deepEqual(lines, ['title: New', 'cssclasses: [wide] # keep me', 'owner: Ana', 'pinned: false']);
});

// ---- Notes ----------------------------------------------------------------

test('noteFromFile reads fields by label, creating unknown values, and keeps the header', () => {
  const data = createDefaultData();
  setFieldMultiple(data, 'project', true);
  const note = noteFromFile(data, 'Weekly.md', OBSIDIAN);
  assert.equal(note.title, 'Weekly review');
  assert.equal(note.file, 'Weekly.md');
  const projects = data.fields.find((f) => f.id === 'project').options.map((o) => o.label);
  assert.deepEqual(projects, ['ClientX', 'Home']);
  assert.equal(note.values.project.length, 2);
  assert.equal(data.fields.find((f) => f.id === 'owner').options[0].label, 'Ana');
  assert.equal(note.body, 'Links to [[Project Alpha]].\n');
});

test('a file without a header takes its title from the file name', () => {
  const data = createDefaultData();
  const note = noteFromFile(data, 'Meeting with Ana.md', '# Notes\n\nHello', '2026-11-01T00:00:00.000Z');
  assert.equal(note.title, 'Meeting with Ana');
  assert.equal(note.created, '2026-11-01T00:00:00.000Z');
  assert.ok(note.id);
});

test('noteToFile writes the header, keeps other apps’ keys, and round-trips', () => {
  const data = createDefaultData();
  setFieldMultiple(data, 'project', true);
  const note = noteFromFile(data, 'Weekly.md', OBSIDIAN);
  const text = noteToFile(data, note);
  // Existing keys keep their place and lines; TuDú's new keys are added at the end.
  assert.match(text, /^---\ntitle: Weekly review\nproject: \[ClientX, Home\]\nowner: Ana\naliases:\n  - weekly\n  - review\ncssclasses: \[wide\] # keep me\nnested:\n  a: 1\nid: .+\ncreated: /);
  assert.match(text, /\npinned: false\n---\n\nLinks to \[\[Project Alpha\]\]\.\n$/);
  const again = noteFromFile(data, 'Weekly.md', text);
  assert.equal(noteToFile(data, again), text, 'stable on a second pass');
});

test('renaming a value, renaming a field or deleting it updates the note’s header', () => {
  const data = createDefaultData();
  const custom = addField(data, 'Stage', 'select');
  const note = noteFromFile(data, 'A.md', '---\nproject: ClientX\nstage: Draft\n---\nBody');
  data.fields.find((f) => f.id === 'project').options[0].label = 'Client X';
  assert.match(noteToFile(data, note), /\nproject: Client X\n/);
  custom.name = 'Phase';
  let text = noteToFile(data, note);
  assert.match(text, /\nphase: Draft\n/);
  assert.doesNotMatch(text, /stage:/);
  removeField(data, custom.id);
  text = noteToFile(data, note);
  assert.doesNotMatch(text, /phase:|stage:/);
});

test('removing a value or switching a field to multiple also changes notes', () => {
  const data = createDefaultData();
  const work = ensureOption(data, 'project', 'Work');
  const note = addNote(data, { title: 'N', values: { project: work.id } });
  setFieldMultiple(data, 'project', true);
  assert.deepEqual(note.values.project, [work.id]);
  removeOption(data, 'project', work.id);
  assert.equal(note.values.project, undefined);
});

test('notes use exactly the same fields as tasks, Deadline included', () => {
  const data = createDefaultData();
  assert.deepEqual(noteFields(data), data.fields);
  assert.ok(groupableFields(data).some((f) => f.id === 'deadline'));
  const note = addNote(data, { title: 'N', values: { deadline: '2026-12-01' } });
  assert.equal(note.values.deadline, '2026-12-01');
  assert.match(noteToFile(data, note), /\ndeadline: 2026-12-01\n/);
});

test('file names: unsafe characters replaced, duplicates numbered, renames only after a title change', () => {
  assert.equal(safeFileBase('Q3: plan/review?'), 'Q3- plan-review-');
  assert.equal(safeFileBase('   '), 'Untitled');
  assert.equal(uniqueFileName('Kickoff', ['kickoff.md', 'Kickoff 2.md']), 'Kickoff 3.md');
  const data = createDefaultData();
  const note = noteFromFile(data, '2026-11-28 Kickoff.md', '---\ntitle: Kickoff\n---\n');
  assert.equal(needsRename(note), false, 'a file named differently from its title is left alone');
  note.title = 'Kickoff v2';
  assert.equal(needsRename(note), true);
});

test('attachment names are slugs that never overwrite', () => {
  const data = createDefaultData();
  const note = addNote(data, { title: 'Kickoff ClientX' });
  const taken = new Set(['kickoff-clientx-1.png']);
  assert.equal(attachmentName(note, { type: 'image/png', name: 'Screenshot 2026.png' }, (n) => taken.has(n)), 'kickoff-clientx-2.png');
  assert.equal(attachmentName(note, { type: 'image/jpeg' }, () => false), 'kickoff-clientx-1.jpg');
  assert.deepEqual(attachmentsIn('a ![](attachments/x-1.png) b ![alt](attachments/y%20z.jpg) ![](https://e.com/a.png)'), ['x-1.png', 'y z.jpg']);
});

test('sortNotes puts pinned first, then most recently edited or created; excerpt skips the title and Markdown', () => {
  const data = createDefaultData();
  const a = addNote(data, { title: 'A' });
  const b = addNote(data, { title: 'B' });
  const c = addNote(data, { title: 'C' });
  a.updated = '2026-11-01';
  b.updated = '2026-11-03';
  c.updated = '2026-11-02';
  c.pinned = true;
  assert.deepEqual(sortNotes(data.notes).map((n) => n.title), ['C', 'B', 'A']);
  a.created = '2026-10-03';
  b.created = '2026-10-01';
  c.created = '2026-10-02';
  assert.deepEqual(sortNotes(data.notes, 'created').map((n) => n.title), ['C', 'A', 'B'], 'pinned still first, then newest created');
  c.pinned = false;
  assert.deepEqual(sortNotes(data.notes, 'created').map((n) => n.title), ['A', 'C', 'B']);
  assert.deepEqual(sortNotes(data.notes, 'updated').map((n) => n.title), ['B', 'C', 'A']);
  c.pinned = true;
  b.body = '# B\n\n- [ ] **Call** [Ana](https://x.com) about file\\_name';
  assert.equal(excerpt(b), 'Call Ana about file_name');
});

test('excerpt shows highlighted and underlined text without their marks (Apple Notes styles)', () => {
  const data = createDefaultData();
  const note = addNote(data, { title: 'Plan' });
  note.body = '## Plan\n\n* Ask ==Ana== about the <u>budget</u>';
  assert.equal(excerpt(note), 'Ask Ana about the budget');
  note.body = '- a == b == c, and \\==kept==';
  assert.equal(excerpt(note), 'a == b == c, and ==kept==');
  note.body = '```\nmono\n```';
  assert.equal(excerpt(note), 'mono');
});

test('views and counts are per side; search reaches note bodies', () => {
  const data = createDefaultData();
  addView(data, 'Task view', defaultViewConfig());
  addView(data, 'Note view', defaultViewConfig(), 'notes');
  assert.deepEqual(viewsOf(data, 'notes').map((v) => v.name), ['All notes', 'Note view']);
  assert.deepEqual(viewsOf(data, 'tasks').map((v) => v.name), ['All tasks', 'Task view']);
  assert.equal(normalizeData(JSON.parse(JSON.stringify(data))).views[1].kind, 'notes');
  const note = addNote(data, { title: 'Kickoff' });
  note.body = 'We talked about the budget';
  const config = { ...defaultViewConfig(), search: 'budget' };
  const groups = buildGroups(data, config, '2026-11-28', { items: data.notes, sort: sortNotes });
  assert.equal(groups[0].tasks[0], note);
  assert.equal(countTasks(data, defaultViewConfig(), '2026-11-28', data.notes), 1);
});

test('header values TuDú can’t read, or doesn’t change, are kept exactly', () => {
  const data = createDefaultData();
  addField(data, 'Due', 'date');
  const text = [
    '---',
    'owner: [Ana, Ben]   # two owners in a one-value field',
    'project:',
    '  client: X',
    'due: next week',
    'updated: 2026-01-01 # last review',
    '---',
    'Body',
  ].join('\n');
  const note = noteFromFile(data, 'N.md', text);
  assert.equal(data.fields.find((f) => f.id === 'owner').options[0].label, 'Ana');
  let out = noteToFile(data, note);
  assert.match(out, /owner: \[Ana, Ben\] {3}# two owners/);
  assert.match(out, /project:\n {2}client: X/);
  assert.match(out, /due: next week/);
  note.updated = '2026-02-02';
  out = noteToFile(data, note);
  assert.match(out, /updated: 2026-02-02\n/);
  // Setting a value replaces what couldn't be read.
  note.values.project = ensureOption(data, 'project', 'Home').id;
  assert.match(noteToFile(data, note), /project: Home\n/);
  assert.doesNotMatch(noteToFile(data, note), /client: X/);
});

test('a comment under a rewritten key is kept; a field named Title never touches the title', () => {
  const lines = buildHeader(parseHeader(['updated: a', '# keep me']), [['updated', 'b']]);
  assert.deepEqual(lines, ['updated: b', '# keep me']);
  const data = createDefaultData();
  addField(data, 'Title', 'text');
  const note = noteFromFile(data, 'T.md', '---\ntitle: Real title\n---\n');
  assert.equal(note.title, 'Real title');
  assert.match(noteToFile(data, note), /title: Real title/);
});

test('a stray % in an image name doesn’t break reading links', () => {
  assert.deepEqual(attachmentsIn('![](attachments/100%.png)'), ['100%.png']);
});
