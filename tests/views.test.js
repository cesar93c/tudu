import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addView, createDefaultData, defaultViewConfig, normalizeData, normalizeViewConfig, sameViewConfig, updateView } from '../src/model.js';

const base = defaultViewConfig();

test('sameViewConfig ignores search, completed, empty filters and filter order', () => {
  assert.ok(sameViewConfig(base, { ...base, search: 'x', showCompleted: true }));
  assert.ok(sameViewConfig(base, { ...base, filters: { project: [] }, exclude: ['project'] }));
  assert.ok(sameViewConfig({ ...base, filters: { project: ['a', 'b'], owner: ['c'] } }, { ...base, filters: { owner: ['c'], project: ['b', 'a'] } }));
});

test('sameViewConfig notices layout, grouping, filters, exclude mode and the notes sort', () => {
  assert.ok(!sameViewConfig(base, { ...base, layout: 'board' }));
  assert.ok(!sameViewConfig(base, { ...base, sortBy: 'created' }));
  assert.ok(sameViewConfig(base, { ...base, sortBy: 'updated' }), 'last edited is the default');
  assert.ok(!sameViewConfig(base, { ...base, groupBy: 'project' }));
  assert.ok(!sameViewConfig(base, { ...base, filters: { project: ['a'] } }));
  const filtered = { ...base, filters: { project: ['a'] } };
  assert.ok(!sameViewConfig(filtered, { ...filtered, exclude: ['project'] }));
});

test('updateView replaces settings without search or completed', () => {
  const data = createDefaultData();
  const view = addView(data, 'Mine', base);
  updateView(data, view.id, { ...base, groupBy: 'owner', search: 'x', showCompleted: true });
  assert.equal(view.config.groupBy, 'owner');
  assert.equal(view.config.search, '');
  assert.equal(view.config.showCompleted, false);
});

test('the notes sort is kept by saved views; the default and unknown values are left out', () => {
  assert.equal(normalizeViewConfig({ sortBy: 'created' }).sortBy, 'created');
  assert.equal('sortBy' in normalizeViewConfig({ sortBy: 'updated' }), false);
  assert.equal('sortBy' in normalizeViewConfig({ sortBy: 'manual' }), false);
  const data = createDefaultData();
  addView(data, 'Newest', { ...base, sortBy: 'created' }, 'notes');
  const loaded = normalizeData(JSON.parse(JSON.stringify(data)));
  assert.equal(loaded.views.find((v) => v.name === 'Newest')?.config.sortBy, 'created');
});
