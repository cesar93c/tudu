// Merging todos.json when two TuDú windows change it at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeData } from '../src/merge.js';

const task = (id, title, extra = {}) => ({ id, title, done: false, ...extra });
const titles = (data) => data.tasks.map((t) => t.title);

test('a side that changed nothing takes the other side as it is', () => {
  const base = { tasks: [task('a', 'A')], updatedAt: '1' };
  const remote = { tasks: [task('a', 'A'), task('b', 'B')], updatedAt: '2' };
  assert.deepEqual(mergeData(base, base, remote), remote);
  assert.deepEqual(mergeData(base, remote, base), remote);
});

test('tasks added in each window are both kept, in order', () => {
  const base = { tasks: [task('a', 'A')] };
  const local = { tasks: [task('a', 'A'), task('l', 'Typed in the main window')] };
  const remote = { tasks: [task('a', 'A'), task('r', 'Made from the note')] };
  assert.deepEqual(titles(mergeData(base, local, remote)), ['A', 'Made from the note', 'Typed in the main window']);
});

test('a task edited in one window and another edited in the other: both edits survive', () => {
  const base = { tasks: [task('a', 'A'), task('b', 'B')] };
  const local = { tasks: [task('a', 'A done', { done: true }), task('b', 'B')] };
  const remote = { tasks: [task('a', 'A'), task('b', 'B renamed')] };
  assert.deepEqual(mergeData(base, local, remote).tasks, [task('a', 'A done', { done: true }), task('b', 'B renamed')]);
});

test('the same task changed in both: different properties merge, the same property keeps this window’s', () => {
  const base = { tasks: [task('a', 'A')] };
  const local = { tasks: [task('a', 'Mine')] };
  const remote = { tasks: [task('a', 'Theirs', { done: true })] };
  assert.deepEqual(mergeData(base, local, remote).tasks, [task('a', 'Mine', { done: true })]);
});

test('deletes: an untouched task deleted on one side goes; a task changed on the other side stays', () => {
  const base = { tasks: [task('a', 'A'), task('b', 'B')] };
  const local = { tasks: [task('b', 'B edited')] }; // deleted A, edited B
  const remote = { tasks: [task('a', 'A')] }; // deleted B
  assert.deepEqual(titles(mergeData(base, local, remote)), ['B edited']);
});

test('an option added to a field in each window: both options exist', () => {
  const field = (options) => ({ id: 'project', label: 'Project', options });
  const base = { fields: [field([{ id: 'p1', label: 'Home' }])] };
  const local = { fields: [field([{ id: 'p1', label: 'Home' }, { id: 'p2', label: 'Work' }])] };
  const remote = { fields: [field([{ id: 'p1', label: 'Home' }, { id: 'p3', label: 'ClientX' }])] };
  assert.deepEqual(mergeData(base, local, remote).fields[0].options.map((o) => o.label), ['Home', 'ClientX', 'Work']);
});

test('a reorder in this window keeps its order, with the other window’s new task in place', () => {
  const base = { tasks: [task('a', 'A'), task('b', 'B'), task('c', 'C')] };
  const local = { tasks: [task('c', 'C'), task('a', 'A'), task('b', 'B')] };
  const remote = { tasks: [task('a', 'A'), task('n', 'New'), task('b', 'B'), task('c', 'C')] };
  assert.deepEqual(titles(mergeData(base, local, remote)), ['C', 'A', 'New', 'B']);
});

test('plain lists (a task’s values) are taken whole from the side that changed them', () => {
  const base = { tasks: [task('a', 'A', { values: { owner: ['o1'] } })] };
  const local = { tasks: [task('a', 'A', { values: { owner: ['o1', 'o2'] } })] };
  const remote = { tasks: [task('a', 'A renamed', { values: { owner: ['o1'] } })] };
  assert.deepEqual(mergeData(base, local, remote).tasks, [task('a', 'A renamed', { values: { owner: ['o1', 'o2'] } })]);
});
