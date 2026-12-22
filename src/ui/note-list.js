// Renders notes as a list or a board (notes aren't dragged: they are ordered pinned first, then by last edit
// or by creation date, as the view says; their groups can be, see group-drag.js).
// In the list, the open note is shown expanded in its row (see note-panel.js).

import { valuesOf } from '../model.js';
import { addNote, defaultNoteTitle, excerpt, noteFields, removeNote, sortNotes } from '../notes.js';
import { activeFilterCount, buildGroups, valueForGroup } from '../query.js';
import { summaryLine, yogurtId } from '../meetings.js';
import { fill, h, icon, isTouch, linkText } from './dom.js';
import { groupHandle } from './group-drag.js';
import { listedNotes, meetingChip, meetingsOf, ownOf, pinMeeting, rowSuggestion } from './meeting.js';
import { frozenOrder, inlineNote } from './note-panel.js';
import { quickAddValues } from './quick-add.js';
import { fieldTag, openFromRow } from './task-list.js';

/** @param {HTMLElement} el */
export function renderNotes(el, ctx) {
  const { store, ui } = ctx;
  const config = ui.config;
  const today = ctx.today();
  const board = config.layout === 'board';
  // While a note is open, rows keep the order they had when it opened, so nothing jumps as it's edited.
  const frozen = frozenOrder();
  const sort = frozen
    ? (/** @type {any[]} */ notes) => [...notes].sort((a, b) => frozen.indexOf(a.id) - frozen.indexOf(b.id))
    : (/** @type {any[]} */ notes) => sortNotes(notes, config.sortBy);
  // Meetings recorded by Yogurt: each shows once (as the note joined to it, if any). See meeting.js.
  const meetings = meetingsOf(ctx);
  const groups = buildGroups(store.data, config, today, { keepEmpty: board, items: listedNotes(ctx, config, meetings), sort });
  // The open note stays visible even if it no longer matches the search or filters.
  const open = inlineNote();
  if (open && !board && !groups.some((g) => g.tasks.some((n) => n.id === open.noteId))) {
    const note = store.data.notes.find((n) => n.id === open.noteId);
    if (note) (groups[0] ?? (groups[0] = { key: 'all', label: '', tasks: [] })).tasks.unshift(note);
  }
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);
  let openShown = false;

  el.className = board ? 'board notes' : 'list notes';

  if (!board && total === 0) {
    const filtered = activeFilterCount(config) > 0 || config.search;
    // Only meetings, and none in the folder: say where they come from.
    const noMeetings = config.noteType === 'meetings' && !meetings.files.size && activeFilterCount(config) === 1 && !config.search;
    fill(el,
      h(
        'div',
        { class: 'empty' },
        h('p', { class: 'empty-title' }, noMeetings ? 'No meetings yet' : filtered ? 'No notes match' : 'No notes yet'),
        h(
          'p',
          { class: 'muted' },
          noMeetings
            ? 'Meetings recorded with Yogurt show up here once Yogurt saves a copy of each meeting to this folder’s notes folder.'
            : filtered
              ? 'Try removing a filter or changing the search.'
              : isTouch()
                ? 'Tap the box above and start writing.'
                : 'Click the box above (or press n) and start writing.',
        ),
      ),
    );
    return;
  }

  const showHeaders = config.groupBy !== 'none';
  fill(el,
    ...groups.map((group) => {
      const notes = h(
        'ul',
        { class: 'note-list' },
        group.tasks.map((note) => {
          // A note in several groups (two projects) opens in the first one.
          if (!board && open?.noteId === note.id && !openShown) {
            openShown = true;
            return h('li', { class: 'note open', dataset: { id: note.id } }, open.root);
          }
          return renderNote(note, ctx, group.key, meetings);
        }),
      );
      if (board) {
        return h(
          'section',
          { class: 'column', dataset: { group: group.key }, 'aria-label': group.label },
          h(
            'h2',
            { class: 'column-header' },
            group.color && h('span', { class: 'dot', style: { background: group.color } }),
            group.label,
            h('span', { class: 'count' }, group.tasks.length),
            showHeaders && groupHandle(group, true),
          ),
          notes,
          groupAddForm(group, ctx),
        );
      }
      return h(
        'section',
        { class: 'group', dataset: { group: group.key }, 'aria-label': showHeaders ? group.label : null },
        showHeaders &&
          h(
            'h2',
            { class: 'group-header group-header-static' },
            groupHandle(group, false),
            group.color && h('span', { class: 'dot', style: { background: group.color } }),
            group.label,
            h('span', { class: 'count' }, group.tasks.length),
          ),
        notes,
        showHeaders && groupAddForm(group, ctx),
      );
    }),
  );
}

/** "+ Add note" at the end of a group: the new note gets that group's value (Enter alone starts a blank one). */
function groupAddForm(group, ctx) {
  const target = valueForGroup(ctx.store.data, ctx.ui.config.groupBy, group.key, ctx.today());
  if (!target) return null;
  const id = `add-note-${ctx.ui.config.layout}-${group.key}`;
  return h(
    'form',
    {
      class: 'group-add',
      onsubmit: (event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.title;
        const preset = target.value ? { [target.fieldId]: target.value } : {};
        const text = input.value;
        input.value = '';
        ctx.createNote(text, preset);
      },
    },
    h('label', { class: 'visually-hidden', for: id }, `Add note to ${group.label}`),
    h('input', { id, name: 'title', placeholder: '+ Add note', autocomplete: 'off' }),
  );
}

/** @param {import('../notes.js').Note} note @param {ReturnType<typeof meetingsOf>} meetings */
function renderNote(note, ctx, groupKey, meetings) {
  const data = ctx.store.data;
  const today = ctx.today();
  const board = ctx.ui.config.layout === 'board';
  // A meeting recorded by Yogurt: on its own (`loose`), or joined to this note.
  const meeting = meetings.meetingOf(note);
  const loose = meetings.isLoose(note);
  const title = (loose ? meeting?.title : note.title) || 'Untitled';
  const text = loose ? summaryLine(/** @type {any} */ (meeting)) : excerpt(note) || (meeting ? summaryLine(meeting, ownOf(ctx, note, 'summary')) : '');
  const groupBy = ctx.ui.config.groupBy;
  // The row shows the date the list is sorted by, so the order explains itself.
  const byCreated = ctx.ui.config.sortBy === 'created';
  // Open in a window of its own: clicking it brings that window to the front (ctx.openNote).
  const elsewhere = Boolean(ctx.windows?.has(note.id));

  const tags = noteFields(data)
    .filter((field) => note.values[field.id])
    .flatMap((field) =>
      field.type === 'select'
        ? valuesOf(note, field.id).filter((id) => !(field.id === groupBy && id === groupKey)).map((id) => fieldTag(field, id, today))
        : [fieldTag(field, /** @type {string} */ (note.values[field.id]), today)],
    )
    .filter(Boolean);

  return h(
    'li',
    { class: `note${board ? ' card' : ''}${note.pinned ? ' pinned' : ''}${elsewhere ? ' in-window' : ''}`, dataset: { id: note.id } },
    h(
      'div',
      // A click anywhere on the row opens the note (the title button stays the keyboard way in).
      // ⌘-click (Ctrl-click) or a middle click opens it in a window of its own, as links do.
      { class: 'note-row', onclick: (event) => openFromRow(event, () => openFrom(event, note.id, ctx)), onauxclick: (event) => openFromRow(event, () => openFrom(event, note.id, ctx)) },
      h(
        'div',
        { class: 'note-main' },
        h(
          'button',
          {
            type: 'button',
            class: 'task-title note-title',
            'aria-describedby': elsewhere ? `in-window-${note.id}` : null,
            onclick: (event) => openFrom(event, note.id, ctx),
            onauxclick: (event) => openFrom(event, note.id, ctx),
            onmousedown: (event) => event.button === 1 && event.preventDefault(), // no autoscroll on a middle click
          },
          title,
        ),
        text && h('p', { class: 'note-excerpt' }, linkText(text)),
        h(
          'div',
          { class: 'task-meta' },
          elsewhere && h('span', { class: 'meta-item note-in-window', id: `in-window-${note.id}` }, icon('popout', 14), 'Open in another window'),
          meeting && meetingChip(meeting, today),
          tags,
          // A meeting on its own shows when it was, not when its file was written.
          !loose && h('span', { class: 'meta-item note-edited' }, byCreated ? `Created ${formatEdited(note.created, today)}` : `Edited ${formatEdited(note.updated, today)}`),
        ),
        loose && meeting && rowSuggestion(ctx, note, meeting),
      ),
      h(
        'button',
        {
          type: 'button',
          class: `icon-btn note-pin${note.pinned ? ' on' : ''}`,
          'aria-pressed': String(note.pinned), // the state; the name stays "Pin …"
          'aria-label': `Pin “${title}”`,
          'data-tip': note.pinned ? 'Unpin' : 'Pin to the top',
          // Yogurt's file is never changed: pinning a meeting on its own starts the user's note for it.
          onclick: () => (loose && meeting ? pinMeeting(ctx, note, meeting) : ctx.store.update(() => (note.pinned = !note.pinned))),
        },
        icon('pin', 16),
      ),
      h('button', { type: 'button', class: 'icon-btn task-delete', 'aria-label': `Delete “${title}”`, 'data-tip': 'Delete note', onclick: () => deleteNote(note, ctx) }, icon('trash', 16)),
    ),
  );
}

/**
 * Opens a note from a click: in a window of its own for ⌘-click, Ctrl-click or a middle click
 * (where windows are offered), in place otherwise. Other buttons do nothing.
 * @param {MouseEvent} event @param {string} noteId
 */
function openFrom(event, noteId, ctx) {
  if (event.button > 1) return;
  const ownWindow = event.button === 1 || event.metaKey || event.ctrlKey;
  if (ownWindow && ctx.windows?.supported()) {
    event.preventDefault();
    ctx.openNoteWindow(noteId);
  } else if (event.button === 0) ctx.openNote(noteId);
}

/** "today 14:05", "yesterday", "Nov 3", "Nov 3, 2025". @param {string} iso @param {string} today */
export function formatEdited(iso, today) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  if (day === today) return `today ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const yesterday = new Date(`${today}T12:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.toISOString().slice(0, 10)) return 'yesterday';
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/**
 * Deletes a note (its file too), with Undo bringing both back. Focus moves to the next note.
 * A note joined to a meeting takes the meeting's Yogurt copy with it (the meeting stays in Yogurt);
 * otherwise the meeting would show up again on its own.
 */
export function deleteNote(note, ctx) {
  const file = meetingsOf(ctx).fileOf(note);
  const copies = [note, file].filter((n) => n !== null).map((n) => structuredClone(n));
  const rows = [...document.querySelectorAll('#tasks li.note')];
  const index = rows.findIndex((row) => /** @type {HTMLElement} */ (row).dataset.id === note.id);
  const neighbour = /** @type {HTMLElement | undefined} */ (rows[index + 1] ?? rows[index - 1])?.dataset.id;
  ctx.store.update((data) => {
    removeNote(data, note.id);
    if (file) removeNote(data, file.id);
  });
  const next = neighbour && document.querySelector(`#tasks li[data-id="${CSS.escape(neighbour)}"] .note-title`);
  /** @type {HTMLElement | null} */ (next || document.getElementById('view-title'))?.focus();
  ctx.toast(file || yogurtId(note) ? 'Meeting note deleted (it stays in Yogurt)' : 'Note deleted', {
    label: 'Undo',
    onClick: () => {
      ctx.store.update((data) => data.notes.push(...copies.filter((c) => !data.notes.some((n) => n.id === c.id))));
      /** @type {HTMLElement | null} */ (document.querySelector(`#tasks li[data-id="${CSS.escape(copies[0].id)}"] .note-title`))?.focus();
    },
  });
}

/**
 * Creates a note from quick-add text: "Kickoff #ClientX @Ana" → title "Kickoff" with those values.
 * Without a title it's titled with the current date and time, and stays a draft (not saved, and
 * discarded if closed empty) until something is written or set.
 * @param {string} text @param {Record<string, string>} [preset] @returns {string | null} the note id
 */
export function createNote(text, ctx, preset = {}) {
  let id = null;
  ctx.store.update((data) => {
    const { title, values } = quickAddValues(data, text, ctx, preset);
    const note = addNote(data, { title: title || defaultNoteTitle(new Date()), values });
    if (!title) note.draft = true;
    id = note.id;
  });
  return id;
}
