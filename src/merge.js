// Three-way merge of todos.json, for two TuDú windows saving the same folder (a note open in its
// own window can add tasks or tags while the main window changes others).
//
// `base` is the file as this window last read or wrote it, `local` is this window's data now, and
// `remote` is the file another TuDú window just wrote. What only one side changed is taken from that
// side; lists of things with an id (tasks, fields, options, views) are merged item by item, so a task
// added in one window and another task edited in the other both survive. When both sides changed the
// same plain value, this window's change wins (it's the newer one: it hasn't been saved yet).
// Pure: no DOM, no storage.

/** @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** An array of objects that each have a string id (an empty array counts). @param {unknown} v */
const isIdList = (v) => Array.isArray(v) && v.every((item) => isObject(item) && typeof item.id === 'string');

/**
 * @param {unknown} base @param {unknown} local @param {unknown} remote
 * @returns {any} the merged value (undefined: removed)
 */
export function mergeData(base, local, remote) {
  if (same(local, base)) return remote;
  if (same(remote, base) || same(local, remote)) return local;
  if (isObject(local) && isObject(remote)) {
    const from = isObject(base) ? base : {};
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const value = mergeData(from[key], local[key], remote[key]);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (isIdList(local) && isIdList(remote) && (base === undefined || isIdList(base))) {
    return mergeById(/** @type {any[]} */ (base ?? []), /** @type {any[]} */ (local), /** @type {any[]} */ (remote));
  }
  // Both changed the same plain value (or one side changed its type): this window's change wins.
  return local;
}

/**
 * Merges lists of items with ids, item by item. The order is the side that reordered the list
 * (this window's when both did); items only the other side has go at their place after it.
 * @param {any[]} base @param {any[]} local @param {any[]} remote
 */
function mergeById(base, local, remote) {
  const ids = (/** @type {any[]} */ list) => list.map((item) => item.id);
  const byId = (/** @type {any[]} */ list) => new Map(list.map((item) => [item.id, item]));
  const [b, l, r] = [byId(base), byId(local), byId(remote)];
  const localReordered = !same(ids(local).filter((id) => b.has(id)), ids(base).filter((id) => l.has(id)));
  const [first, second] = localReordered ? [local, remote] : [remote, local];
  const order = ids(first);
  // An item only the other list has goes after the item it follows there (and after new items
  // already placed there, so two windows' additions keep the order they were made in).
  ids(second).forEach((id, index, list) => {
    if (order.includes(id)) return;
    const after = list.slice(0, index).reverse().find((prev) => order.includes(prev));
    let at = after === undefined ? 0 : order.indexOf(after) + 1;
    while (at < order.length && !b.has(order[at]) && !list.includes(order[at])) at++;
    order.splice(at, 0, id);
  });
  return order.map((id) => mergeData(b.get(id), l.get(id), r.get(id))).filter((item) => item !== undefined);
}
