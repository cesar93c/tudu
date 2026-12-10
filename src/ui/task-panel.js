// The task detail drawer: title, description, fields and subtasks.

import { addComment, addSubtask, ensureOption, getField, getTask, removeComment, removeSubtask, removeTask, setDone, setValue, toggleValue, valuesOf } from '../model.js';
import { formatDate } from '../dates.js';
import { findLinks, shortUrl } from '../links.js';
import { celebrate } from './celebrate.js';
import { clickedBackdrop, fill, h, icon, isTouch, linkText } from './dom.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';
import { fieldTag } from './task-list.js';

const NEW_OPTION = '__new__';
/** True while the panel itself is saving, so it doesn't rebuild under the user's cursor. */
let selfEdit = false;

/** @param {HTMLDialogElement} dialog @param {string} taskId */
export function openTaskPanel(dialog, ctx, taskId) {
  dialog.dataset.taskId = taskId;
  build(dialog, ctx);
  if (!dialog.open) {
    dialog.showModal();
    // Close when clicking the dimmed backdrop. (Block body on purpose: an on-handler that
    // returns false would cancel every click inside.)
    dialog.onclick = (event) => {
      if (clickedBackdrop(event, dialog)) dialog.close();
    };
    dialog.onclose = () => delete dialog.dataset.taskId;
  }
  // The title is ready to type in, except on a touch screen, where that would bring up the
  // keyboard every time a task is opened just to look at it (or to change a field).
  if (!isTouch()) /** @type {HTMLElement | null} */ (dialog.querySelector('.panel-title'))?.focus();
}

/** Called after any data change: rebuild unless the change came from typing in the panel. */
export function refreshTaskPanel(dialog, ctx) {
  if (!dialog.open || selfEdit) return;
  if (!getTask(ctx.store.data, dialog.dataset.taskId ?? '')) return dialog.close();
  build(dialog, ctx);
}

function build(dialog, ctx) {
  const { store } = ctx;
  const task = getTask(store.data, dialog.dataset.taskId ?? '');
  if (!task) return;
  // A field menu lives inside the dialog while it's open: put it away before the contents go.
  if (document.getElementById('popover')?.closest('dialog') === dialog) closePopover();

  /** Saves a change. Pass rebuild=true when the panel layout must change. */
  const edit = (mutate, rebuild = false) => {
    selfEdit = !rebuild;
    try {
      store.update(mutate);
    } finally {
      selfEdit = false;
    }
  };

  // A text box can't hold links, so the addresses in the description are listed under it.
  const descLinks = h('div', { class: 'panel-links' }, descriptionLinks(task.description));

  const importance = getField(store.data, 'importance')?.options.find((o) => o.id === task.values.importance);
  const chips = h('section', { class: 'panel-chips', 'aria-label': 'Fields' });
  /** Redraws the chips after a change from their menus, then puts focus on the field's chip. */
  const refreshChips = (/** @type {string} */ focusField = '') => {
    fill(chips, fieldChips(task, edit, ctx, refreshChips));
    // The checkbox shows the importance color.
    const color = getField(store.data, 'importance')?.options.find((o) => o.id === task.values.importance)?.color;
    /** @type {HTMLElement | null} */ (dialog.querySelector('.panel-check'))?.style.setProperty('--accent', color ?? null);
    if (!focusField) return;
    const chip = chips.querySelector(`[data-field="${CSS.escape(focusField)}"]`) ?? chips.querySelector('.add-field-btn');
    /** @type {HTMLElement | null} */ (chip)?.focus();
  };
  refreshChips();

  fill(dialog,
    h('h2', { id: 'task-dialog-title', class: 'visually-hidden' }, 'Task details'),
    h(
      'header',
      { class: 'panel-header' },
      h(
        'button',
        {
          type: 'button',
          role: 'checkbox',
          class: 'check panel-check',
          'aria-checked': String(task.done),
          'aria-label': `${task.done ? 'Mark not done' : 'Mark done'}: ${task.title}`,
          style: importance?.color ? { '--accent': importance.color } : null,
          onclick: (event) => {
            if (!task.done) celebrate(event.currentTarget);
            edit(() => setDone(task, !task.done), true);
          },
        },
        icon('check', 12),
      ),
      h('label', { class: 'visually-hidden', for: 'panel-title' }, 'Title'),
      autoGrow(
        h('textarea', {
          id: 'panel-title',
          class: 'panel-title',
          rows: 1,
          value: task.title,
          placeholder: 'Task name',
          oninput: (e) => edit(() => (task.title = e.target.value)),
          onkeydown: (e) => {
            if (e.key !== 'Enter' || e.isComposing) return;
            e.preventDefault();
            dialog.close();
          },
        }),
      ),
      h(
        'div',
        { class: 'panel-header-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn',
            'aria-label': 'Delete task',
            'data-tip': 'Delete task',
            onclick: () => {
              if (!confirm(`Delete “${task.title}” and its subtasks?`)) return;
              dialog.close();
              store.update((data) => removeTask(data, task.id));
            },
          },
          icon('trash'),
        ),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', 'data-tip': 'Close (Esc)', onclick: () => dialog.close() }, icon('x')),
      ),
    ),
    chips,
    h(
      'div',
      { class: 'panel-body' },
      h('label', { class: 'visually-hidden', for: 'panel-desc' }, 'Description'),
      autoGrow(
        h('textarea', {
          id: 'panel-desc',
          class: 'panel-desc',
          rows: 2,
          value: task.description,
          placeholder: 'Add a description',
          oninput: (e) => {
            edit(() => (task.description = e.target.value));
            fill(descLinks, descriptionLinks(e.target.value));
          },
        }),
      ),
      descLinks,
      subtaskSection(task, edit),
    ),
    commentSection(task, edit),
    h('p', { class: 'muted small panel-foot' }, `Created ${new Date(task.createdAt).toLocaleDateString()}`),
  );
}

// ---- Field chips ---------------------------------------------------------------

/** Whether a task has a value for a field. */
const hasValue = (task, field) => (field.type === 'select' ? valuesOf(task, field.id).length > 0 : Boolean(task.values[field.id]));

/**
 * The task's fields as chips under the title (one per value), each opening a menu with the same
 * choices the form rows had; "+" lists the fields the task has no value for yet.
 */
function fieldChips(task, edit, ctx, refresh) {
  const fields = ctx.store.data.fields;
  const today = ctx.today();
  const chips = fields.filter((field) => hasValue(task, field)).flatMap((field) => {
    const values = field.type === 'select' ? valuesOf(task, field.id) : [/** @type {string} */ (task.values[field.id])];
    return values.map((value, i) => {
      const tag = fieldTag(field, value, today);
      if (!tag) return null;
      const key = `chip-${field.id}-${i}`;
      return h(
        'button',
        {
          type: 'button',
          class: 'field-chip',
          ...menuButtonAttrs(key),
          'aria-label': `${field.name}: ${valueLabel(field, value, today)}. Change`,
          dataset: i === 0 ? { field: field.id } : {},
          onclick: (event) => openFieldMenu(event.currentTarget, key, field, task, edit, ctx, refresh),
        },
        tag,
      );
    });
  });
  const missing = fields.filter((field) => !hasValue(task, field));
  const add =
    missing.length > 0 &&
    h(
      'button',
      {
        type: 'button',
        class: 'add-field-btn',
        ...menuButtonAttrs('add-field'),
        'aria-label': 'Add a field',
        'data-tip': 'Add a field',
        onclick: (event) => {
          const anchor = event.currentTarget;
          openPopover(anchor, 'add-field', [
            h('p', { class: 'popover-title' }, 'Add a field'),
            h(
              'ul',
              { class: 'menu', role: 'menu' },
              missing.map((field) =>
                h(
                  'li',
                  { role: 'none' },
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'menuitem',
                      onclick: () => {
                        closePopover();
                        openFieldMenu(anchor, `add-${field.id}`, field, task, edit, ctx, refresh);
                      },
                    },
                    field.name,
                  ),
                ),
              ),
            ),
          ]);
        },
      },
      icon('plus', 14),
    );
  return [...chips, add];
}

/** "Interno", "Today", or the text itself. */
function valueLabel(field, value, today) {
  if (field.type === 'date') return formatDate(value, today);
  if (field.type === 'text') return value;
  return field.options.find((o) => o.id === value)?.label ?? '';
}

/**
 * A field's menu. Pick-list: its values (several can be ticked if the field allows multiple),
 * "+ New …" and Remove. Date: a date box, Today and Clear. Text: a text box and Clear.
 */
function openFieldMenu(anchor, key, field, task, edit, ctx, refresh) {
  /** Saves without redrawing the panel (the menu lives in it), then redraws the chips. */
  const save = (mutate, { close = false } = {}) => {
    edit(mutate);
    if (close) closePopover();
    refresh(close ? field.id : '');
  };
  const title = h('p', { class: 'popover-title' }, field.name);

  if (field.type === 'date') {
    const value = /** @type {string} */ (task.values[field.id] ?? '');
    const id = `chip-date-${field.id}`;
    return openPopover(anchor, key, [
      h(
        'div',
        { class: 'field-menu-form' },
        h('label', { class: 'popover-title', for: id }, field.name),
        h('input', { id, type: 'date', value, onchange: (e) => save((data) => setValue(data, task, field.id, e.target.value)) }),
        h(
          'div',
          { class: 'field-menu-actions' },
          h('button', { type: 'button', class: 'btn btn-sm', onclick: () => save((data) => setValue(data, task, field.id, ctx.today()), { close: true }) }, 'Today'),
          value && h('button', { type: 'button', class: 'btn btn-sm ghost', onclick: () => save((data) => setValue(data, task, field.id, ''), { close: true }) }, 'Clear'),
        ),
      ),
    ]);
  }

  if (field.type === 'text') {
    const id = `chip-text-${field.id}`;
    return openPopover(anchor, key, [
      h(
        'form',
        {
          class: 'field-menu-form',
          onsubmit: (e) => {
            e.preventDefault();
            closePopover();
            refresh(field.id);
          },
        },
        h('label', { class: 'popover-title', for: id }, field.name),
        h('input', { id, value: task.values[field.id] ?? '', placeholder: 'Empty', autocomplete: 'off', oninput: (e) => save((data) => setValue(data, task, field.id, e.target.value)) }),
        h(
          'div',
          { class: 'field-menu-actions' },
          h('button', { type: 'submit', class: 'btn btn-sm primary' }, 'Done'),
          task.values[field.id] && h('button', { type: 'button', class: 'btn btn-sm ghost', onclick: () => save((data) => setValue(data, task, field.id, ''), { close: true }) }, 'Clear'),
        ),
      ),
    ]);
  }

  // Pick-list.
  const chosen = new Set(valuesOf(task, field.id));
  const multiple = Boolean(field.multiple);
  const pick = (optionId) => {
    if (multiple) {
      const on = !chosen.has(optionId);
      if (on) chosen.add(optionId);
      else chosen.delete(optionId);
      save((data) => toggleValue(data, task, field.id, optionId, on));
      return on;
    }
    save((data) => setValue(data, task, field.id, optionId), { close: true });
    return true;
  };

  const noun = field.name.toLowerCase();
  const newButton = () =>
    h('button', { type: 'button', role: 'menuitem', class: 'menu-new', onclick: startNew }, icon('plus', 14), `New ${noun}…`);
  const newItem = h('li', { role: 'none' }, newButton());

  /**
   * "+ New …" turns into a text box with an Add button (Enter, or the keyboard's Go key on a
   * phone, does the same). The new value is set on the task right away. A single-value field then
   * closes the menu; a multiple-value one keeps it open with the new value ticked, to add more.
   */
  function startNew() {
    const input = h('input', { name: 'label', 'aria-label': `New ${noun}`, placeholder: `New ${noun}…`, autocomplete: 'off', enterkeyhint: 'done' });
    const form = h(
      'form',
      {
        class: 'menu-new-form',
        onsubmit: (event) => {
          event.preventDefault();
          const label = input.value.trim();
          if (!label) return input.focus();
          /** @type {import('../model.js').Option | null} */
          let created = null;
          const mutate = (data) => {
            created = ensureOption(data, field.id, label) ?? null;
            if (!created) return;
            if (multiple) toggleValue(data, task, field.id, created.id, true);
            else setValue(data, task, field.id, created.id);
          };
          if (!multiple) return save(mutate, { close: true });
          save(mutate);
          if (created && !newItem.parentElement?.querySelector(`[data-option="${CSS.escape(created.id)}"]`)) {
            chosen.add(created.id);
            newItem.before(optionItem(created));
          }
          input.value = '';
          input.focus();
        },
      },
      input,
      h('button', { type: 'submit', class: 'btn btn-sm primary' }, 'Add'),
    );
    fill(newItem, form);
    input.focus();
  }

  /** One value in the menu: ticked when the task has it. */
  const optionItem = (option) => {
    const check = h('span', { class: 'menu-check' }, chosen.has(option.id) ? icon('check', 14) : null);
    return h(
      'li',
      { role: 'none' },
      h(
        'button',
        {
          type: 'button',
          role: multiple ? 'menuitemcheckbox' : 'menuitemradio',
          'aria-checked': String(chosen.has(option.id)),
          dataset: { option: option.id },
          onclick: (event) => {
            const on = pick(option.id);
            if (!multiple) return;
            event.currentTarget.setAttribute('aria-checked', String(on));
            fill(check, on ? icon('check', 14) : null);
          },
        },
        check,
        h('span', { class: 'dot', style: { background: option.color } }),
        option.label,
      ),
    );
  };

  openPopover(anchor, key, [
    title,
    h(
      'ul',
      { class: 'menu field-menu', role: 'menu', 'aria-label': field.name },
      field.options.map(optionItem),
      newItem,
      chosen.size > 0 &&
        !multiple &&
        h(
          'li',
          { role: 'none' },
          h('button', { type: 'button', role: 'menuitem', class: 'menu-remove', onclick: () => save((data) => setValue(data, task, field.id, ''), { close: true }) }, icon('x', 14), 'Remove'),
        ),
    ),
  ]);
}

export function fieldRow(field, task, edit, ctx) {
  const id = `field-${field.id}`;
  const value = task.values[field.id] ?? '';
  let control;

  if (field.type === 'select' && field.multiple) {
    const chosen = valuesOf(task, field.id)
      .map((optionId) => field.options.find((o) => o.id === optionId))
      .filter(Boolean);
    control = h(
      'div',
      { class: 'multi-control' },
      chosen.map((o) =>
        h(
          'span',
          { class: 'multi-chip', style: { '--chip': o.color } },
          o.label,
          h(
            'button',
            { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${o.label}`, 'data-tip': `Remove ${o.label}`, onclick: () => edit((data) => toggleValue(data, task, field.id, o.id, false), true) },
            icon('x', 12),
          ),
        ),
      ),
      optionPicker({
        id,
        field,
        options: field.options.filter((o) => !chosen.includes(o)),
        emptyLabel: chosen.length ? '+ Add…' : '+ Add',
        onPick: (optionId) => edit((data) => toggleValue(data, task, field.id, optionId, true), true),
        onCreate: (label) =>
          edit((data) => {
            const option = ensureOption(data, field.id, label);
            if (option) toggleValue(data, task, field.id, option.id, true);
          }, true),
      }),
    );
  } else if (field.type === 'select') {
    const current = field.options.find((o) => o.id === value);
    control = optionPicker({
      id,
      field,
      options: field.options,
      selectedId: current?.id,
      color: current?.color,
      emptyLabel: '—',
      onPick: (optionId) => edit((data) => setValue(data, task, field.id, optionId), true),
      onCreate: (label) =>
        edit((data) => {
          const option = ensureOption(data, field.id, label);
          if (option) setValue(data, task, field.id, option.id);
        }, true),
    });
  } else if (field.type === 'date') {
    control = h(
      'div',
      { class: 'date-control' },
      h('input', { id, type: 'date', value, onchange: (e) => edit((data) => setValue(data, task, field.id, e.target.value), true) }),
      h(
        'button',
        { type: 'button', class: 'link-btn', onclick: () => edit((data) => setValue(data, task, field.id, ctx.today()), true) },
        'Today',
      ),
      value && h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Clear ${field.name}`, 'data-tip': `Clear ${field.name}`, onclick: () => edit((data) => setValue(data, task, field.id, ''), true) }, icon('x', 14)),
    );
  } else {
    control = h('input', { id, value, placeholder: 'Empty', oninput: (e) => edit((data) => setValue(data, task, field.id, e.target.value)) });
  }

  return h('div', { class: 'field-row' }, h('label', { for: id }, field.name), control);
}

/**
 * A dropdown of a field's values with a "+ New…" entry that turns into a text box.
 * @param {{ id: string, field: import('../model.js').Field, options: import('../model.js').Option[],
 *   selectedId?: string, color?: string, emptyLabel: string,
 *   onPick: (optionId: string) => void, onCreate: (label: string) => void }} props
 */
function optionPicker({ id, field, options, selectedId, color, emptyLabel, onPick, onCreate }) {
  return h(
    'select',
    {
      id,
      style: color ? { '--chip': color } : null,
      class: color ? 'has-value' : '',
      onchange: (e) => {
        if (e.target.value !== NEW_OPTION) return onPick(e.target.value);
        // Swap the dropdown for a text box to name the new value.
        const input = h('input', {
          id,
          placeholder: `New ${field.name.toLowerCase()}…`,
          onkeydown: (ev) => {
            if (ev.key === 'Enter') {
              ev.preventDefault();
              input.blur();
            } else if (ev.key === 'Escape') {
              ev.preventDefault();
              ev.stopPropagation();
              input.value = '';
              input.blur();
            }
          },
          onblur: () => {
            const label = input.value.trim();
            onCreate(label);
            document.getElementById(id)?.focus();
          },
        });
        e.target.replaceWith(input);
        input.focus();
      },
    },
    h('option', { value: '' }, emptyLabel),
    options.map((o) => h('option', { value: o.id, selected: o.id === selectedId }, o.label)),
    h('option', { value: NEW_OPTION }, `+ New ${field.name.toLowerCase()}…`),
  );
}

function subtaskSection(task, edit) {
  const section = h('section', { class: 'panel-subtasks', 'aria-label': 'Subtasks' });
  const list = h('ul', null, task.subtasks.map((sub) => subtaskRow(task, sub, edit)));
  /** No heading until there are subtasks: "Add subtask" says it all. */
  const heading = () => {
    if (!task.subtasks.length) return false;
    const done = task.subtasks.filter((s) => s.done).length;
    return h('h3', null, 'Subtasks', h('span', { class: 'count' }, `${done}/${task.subtasks.length}`));
  };
  let shownHeading = heading();

  const addInput = h('input', {
    id: 'new-subtask',
    placeholder: '+ Add subtask',
    autocomplete: 'off',
    onkeydown: (e) => {
      const title = e.target.value;
      if (e.key !== 'Enter' || !title.trim()) return;
      e.preventDefault();
      // Emptied first: the rebuild takes the box away, and a blur from that mustn't add it again.
      e.target.value = '';
      edit(() => addSubtask(task, title), true);
      document.getElementById('new-subtask')?.focus();
    },
    // Clicking elsewhere keeps what was typed, too. The new row is added in place rather than by
    // rebuilding the panel, which would swap out whatever was clicked and lose that click.
    onblur: (e) => {
      const title = e.target.value;
      if (!title.trim()) return;
      e.target.value = '';
      /** @type {any} */ let sub;
      edit(() => (sub = addSubtask(task, title)));
      list.append(subtaskRow(task, sub, edit));
      const next = heading();
      if (shownHeading) shownHeading.replaceWith(next);
      else section.prepend(next);
      shownHeading = next;
    },
  });

  fill(section, shownHeading, list, h('label', { class: 'visually-hidden', for: 'new-subtask' }, 'Add subtask'), addInput);
  return section;
}

function subtaskRow(task, sub, edit) {
  const note = autoGrow(
    h('textarea', {
      class: 'subtask-desc',
      rows: 1,
      value: sub.description,
      placeholder: 'Description',
      'aria-label': `Description for ${sub.title}`,
      hidden: !sub.description,
      oninput: (e) => edit(() => (sub.description = e.target.value)),
    }),
  );
  return h(
    'li',
    { class: `panel-subtask${sub.done ? ' done' : ''}` },
    h(
      'div',
      { class: 'panel-subtask-row' },
      h(
        'button',
        {
          type: 'button',
          role: 'checkbox',
          class: 'check small',
          'aria-checked': String(sub.done),
          'aria-label': `${sub.done ? 'Mark not done' : 'Mark done'}: ${sub.title}`,
          onclick: () => edit(() => (sub.done = !sub.done), true),
        },
        icon('check', 10),
      ),
      h('input', { class: 'subtask-title', value: sub.title, 'aria-label': 'Subtask title', oninput: (e) => edit(() => (sub.title = e.target.value)) }),
      h(
        'button',
        {
          type: 'button',
          class: 'icon-btn',
          'aria-label': `Add description to ${sub.title}`,
          'data-tip': 'Add description',
          onclick: () => {
            note.hidden = false;
            note.focus();
          },
        },
        icon('note', 14),
      ),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete subtask ${sub.title}`, 'data-tip': 'Delete subtask', onclick: () => edit(() => removeSubtask(task, sub.id), true) }, icon('x', 14)),
    ),
    note,
  );
}

function commentSection(task, edit) {
  const addInput = autoGrow(
    h('textarea', {
      id: 'new-comment',
      rows: 1,
      placeholder: 'Add a comment',
      'aria-describedby': 'comment-hint',
      onkeydown: (e) => {
        // Enter posts; Shift+Enter starts a new line.
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        if (!e.target.value.trim()) return;
        edit(() => addComment(task, e.target.value), true);
        document.getElementById('new-comment')?.focus();
      },
    }),
  );

  return h(
    'section',
    { class: 'panel-comments', 'aria-label': 'Comments' },
    task.comments.length > 0 && h('h3', null, 'Comments', h('span', { class: 'count' }, String(task.comments.length))),
    task.comments.length > 0 &&
      h(
        'ul',
        null,
        task.comments.map((c) =>
          h(
            'li',
            { class: 'panel-comment' },
            h(
              'div',
              { class: 'panel-comment-meta' },
              h('time', { class: 'muted small', datetime: c.createdAt }, formatCommentDate(c.createdAt)),
              h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete comment from ${formatCommentDate(c.createdAt)}`, 'data-tip': 'Delete comment', onclick: () => edit(() => removeComment(task, c.id), true) }, icon('x', 14)),
            ),
            h('p', { class: 'panel-comment-text' }, linkText(c.text)),
          ),
        ),
      ),
    h('label', { class: 'visually-hidden', for: 'new-comment' }, 'Add comment'),
    addInput,
    // Shown while typing a comment (and always read with the box).
    h('p', { class: 'muted small panel-comment-hint', id: 'comment-hint' }, 'Enter to post, Shift+Enter for a new line'),
  );
}

/** The web addresses in a description as compact links, or nothing. @param {string} text */
function descriptionLinks(text) {
  const links = findLinks(text);
  return links.length
    ? h(
        'ul',
        { 'aria-label': 'Links in the description' },
        links.map((l) =>
          h('li', null, h('a', { class: 'panel-link', href: l.href, target: '_blank', rel: 'noopener noreferrer', title: l.href }, icon('link', 14), h('span', null, shortUrl(l.href)))),
        ),
      )
    : null;
}

/** "Dec 2, 14:05", with the year when it isn't this year. @param {string} iso */
export function formatCommentDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  return `${day}, ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/** Makes a textarea grow with its content. @param {HTMLElement} textarea */
export function autoGrow(textarea) {
  const resize = () => {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  };
  textarea.addEventListener('input', resize);
  requestAnimationFrame(resize);
  return textarea;
}
