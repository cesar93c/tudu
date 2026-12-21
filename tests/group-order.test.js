import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTask, createDefaultData, defaultViewConfig, ensureOption, normalizeData, removeOption } from '../src/model.js';
import { NONE, buildGroups, groupSkeleton, moveGroup } from '../src/query.js';
import { addNote } from '../src/notes.js';

const today = '2026-12-21';
const keys = (data, fieldId) => groupSkeleton(data, fieldId).map((g) => g.key);
const labels = (data, fieldId) => groupSkeleton(data, fieldId).map((g) => g.label);

function fixture() {
  const data = createDefaultData();
  const work = ensureOption(data, 'project', 'Work');
  const home = ensureOption(data, 'project', 'Home');
  const club = ensureOption(data, 'project', 'Club');
  return { data, work, home, club };
}

test('moving a pick-list group reorders the field’s values', () => {
  const { data, work, home } = fixture();
  assert.equal(moveGroup(data, 'project', home.id, work.id), true);
  assert.deepEqual(labels(data, 'project'), ['Home', 'Work', 'Club', 'No project']);
  assert.deepEqual(data.fields.find((f) => f.id === 'project')?.options.map((o) => o.label), ['Home', 'Work', 'Club'], 'menus follow');
  assert.equal(moveGroup(data, 'project', home.id, work.id), false, 'already there');
});

test('after: places the group right after the target', () => {
  const { data, work, club } = fixture();
  moveGroup(data, 'project', work.id, club.id, true);
  assert.deepEqual(labels(data, 'project'), ['Home', 'Club', 'Work', 'No project']);
});

test('“No value” can move anywhere and keeps its place as values come and go', () => {
  const { data, work, home } = fixture();
  moveGroup(data, 'project', NONE, work.id);
  assert.deepEqual(labels(data, 'project'), ['No project', 'Work', 'Home', 'Club']);
  ensureOption(data, 'project', 'New');
  assert.deepEqual(labels(data, 'project').slice(0, 1), ['No project'], 'stays first after a new value');

  moveGroup(data, 'project', NONE, home.id, true); // Work, Home, No project, Club, New
  assert.deepEqual(labels(data, 'project'), ['Work', 'Home', 'No project', 'Club', 'New']);
  removeOption(data, 'project', work.id);
  assert.deepEqual(labels(data, 'project'), ['Home', 'No project', 'Club', 'New'], 'removing a value before it');

  assert.equal(moveGroup(data, 'project', NONE, 'missing'), false);
  moveGroup(data, 'project', NONE, /** @type {any} */ (groupSkeleton(data, 'project').at(-1)).key, true);
  assert.equal(labels(data, 'project').at(-1), 'No project');
  assert.equal(data.fields.find((f) => f.id === 'project')?.noneIndex, undefined, 'last is the default: nothing stored');
});

test('deadline groups can be reordered and go back to the default', () => {
  const data = createDefaultData();
  moveGroup(data, 'deadline', 'none', 'overdue');
  assert.deepEqual(keys(data, 'deadline'), ['none', 'overdue', 'today', 'tomorrow', 'week', 'later']);
  moveGroup(data, 'deadline', 'none', 'later', true);
  assert.deepEqual(keys(data, 'deadline'), ['overdue', 'today', 'tomorrow', 'week', 'later', 'none']);
  assert.equal(data.fields.find((f) => f.id === 'deadline')?.groupOrder, undefined);
});

test('the order holds for tasks and notes, list and board', () => {
  const { data, work, home } = fixture();
  addTask(data, { title: 'Report', values: { project: work.id } });
  addTask(data, { title: 'Milk', values: { project: home.id } });
  addNote(data, { title: 'Plan', values: { project: work.id } });
  addNote(data, { title: 'Garden', values: { project: home.id } });
  moveGroup(data, 'project', home.id, work.id);
  const config = { ...defaultViewConfig(), groupBy: 'project' };
  assert.deepEqual(buildGroups(data, config, today).map((g) => g.label), ['Home', 'Work']);
  assert.deepEqual(buildGroups(data, { ...config, layout: 'board' }, today, { keepEmpty: true }).map((g) => g.label), ['Home', 'Work', 'Club', 'No project']);
  assert.deepEqual(buildGroups(data, config, today, { items: data.notes, sort: (n) => n }).map((g) => g.tasks[0].title), ['Garden', 'Plan']);
});

test('the order survives a save and reload; invalid values are dropped', () => {
  const { data, work, club } = fixture();
  moveGroup(data, 'project', NONE, work.id);
  moveGroup(data, 'deadline', 'later', 'overdue');
  moveGroup(data, 'project', club.id, NONE);
  const reloaded = normalizeData(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(labels(reloaded, 'project'), labels(data, 'project'));
  assert.deepEqual(keys(reloaded, 'deadline'), keys(data, 'deadline'));

  const raw = JSON.parse(JSON.stringify(data));
  raw.fields.find((f) => f.id === 'project').noneIndex = 99;
  raw.fields.find((f) => f.id === 'owner').noneIndex = 'x';
  raw.fields.find((f) => f.id === 'deadline').groupOrder = ['later', 'bogus', 'later', 3];
  const fixed = normalizeData(raw);
  assert.equal(labels(fixed, 'project').at(-1), 'No project');
  assert.deepEqual(keys(fixed, 'deadline'), ['later', 'overdue', 'today', 'tomorrow', 'week', 'none']);
  assert.equal(normalizeData({ fields: [{ id: 'deadline', type: 'date', groupOrder: 'nope' }] }).fields[0].groupOrder, undefined);
});
