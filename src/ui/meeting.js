// Meetings recorded by Yogurt, in the notes list and the open note (see src/meetings.js and
// docs/specs/meetings.md).
//
// List: a meeting not joined to a note shows with a microphone and its time, and suggests joining
// the note created during it. Open note: a note joined to a meeting has tabs (My notes · Summary ·
// Transcript); a plain note created during a meeting shows a bar suggesting to join it, and every
// plain note has a microphone button to join one. The transcript can be replaced by pasted text.

import { getNote } from '../notes.js';
import { candidatesFor, joinMeeting, joinableMeetings, meetingIndex, meetingSearchText, pastedTranscript, separateMeeting, startMeetingNote, suggestionForNote, turnDown, yogurtId } from '../meetings.js';
import { fill, h, icon } from './dom.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';

/** @typedef {import('../notes.js').Note} Note */
/** @typedef {import('../meetings.js').Meeting} Meeting */
/** @typedef {ReturnType<typeof meetingIndex>} MeetingIndex */

/** Pasted transcripts already read, by path ("attachments/x-transcript.md"); null: missing file. */
const pasted = new Map();
/** Paths being read now. */
const reading = new Set();

/**
 * The text of a pasted transcript if it's been read; otherwise starts reading it and re-renders once
 * it's in. @returns {string | null | undefined} undefined while it loads, null if the file is missing
 */
function pastedText(ctx, path) {
  if (pasted.has(path)) return pasted.get(path);
  if (!reading.has(path)) {
    reading.add(path);
    ctx.store
      .readAttachmentText(path)
      .catch(() => null)
      .then((text) => {
        reading.delete(path);
        pasted.set(path, text);
        ctx.render();
      });
  }
  return undefined;
}

/** Meetings in the current notes (built once per render). */
export function meetingsOf(ctx) {
  return meetingIndex(ctx.store.data.notes);
}

/**
 * The notes the list shows for a view: joined meetings once (as the user's note), and only plain
 * notes or only meetings when Filters › Type says so. Joined notes also search the meeting's text.
 * @param {import('../model.js').ViewConfig} config @param {MeetingIndex} [index]
 */
export function listedNotes(ctx, config, index = meetingsOf(ctx)) {
  return index.listed().filter((note) => {
    const meeting = index.meetingOf(note);
    if (config.noteType === 'meetings' && !meeting) return false;
    if (config.noteType === 'notes' && meeting) return false;
    if (meeting && !yogurtId(note)) {
      const text = meetingSearchText(meeting, note.transcript ? pastedText(ctx, note.transcript) : null);
      // Not part of the note (never saved): see textsOf in search.js.
      Object.defineProperty(note, 'searchText', { value: text, configurable: true, writable: true, enumerable: false });
    }
    return true;
  });
}

/**
 * The note to open for a note id: a meeting not joined to a note opens the user's note for it,
 * started now (a draft until something is written, unless `keep`). Others open as they are.
 * @param {string} noteId @param {{ keep?: boolean }} [options] keep: save it right away (for its own window)
 * @returns {string} the id to open
 */
export function noteToOpen(ctx, noteId, { keep = false } = {}) {
  const note = getNote(ctx.store.data, noteId);
  if (!note) return noteId;
  const index = meetingsOf(ctx);
  if (!index.isLoose(note)) return noteId;
  const meeting = /** @type {Meeting} */ (index.meetingOf(note));
  let id = noteId;
  ctx.store.update((data) => {
    const mine = startMeetingNote(data, meeting, note);
    if (keep) delete mine.draft;
    id = mine.id;
  });
  return id;
}

/**
 * "Today 14:00–14:45", "yesterday 14:00", "Dec 21, 14:00–14:45", "Dec 21, 2025, 14:00".
 * @param {Meeting} meeting @param {string} today
 */
export function meetingTime(meeting, today) {
  if (meeting.start === null) return 'Meeting';
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const date = new Date(meeting.start);
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(`${today}T12:00:00`);
  yesterday.setDate(yesterday.getDate() - 1);
  const label =
    day === today
      ? 'today'
      : day === yesterday.toISOString().slice(0, 10)
        ? 'yesterday'
        : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }) + ',';
  const end = meeting.end !== null && meeting.end > meeting.start ? `–${time(meeting.end)}` : '';
  return `${label} ${time(meeting.start)}${end}`;
}

/** The microphone and time of a meeting, for a row's meta line. @param {Meeting} meeting */
export function meetingChip(meeting, today) {
  return h('span', { class: 'meta-item note-meeting' }, icon('mic', 14), h('span', { class: 'visually-hidden' }, 'Meeting, '), meetingTime(meeting, today));
}

// ---- Joining -------------------------------------------------------------------

/** What joining or separating changes in a note, to put it back on Undo. @param {Note} note */
const snapshot = (note) => structuredClone({ title: note.title, values: note.values, meeting: note.meeting, transcript: note.transcript, notMeeting: note.notMeeting });

/** @param {Note} note @param {ReturnType<typeof snapshot>} saved */
function restore(note, saved) {
  note.title = saved.title;
  note.values = saved.values;
  for (const key of /** @type {const} */ (['meeting', 'transcript', 'notMeeting'])) {
    if (saved[key] === undefined) delete note[key];
    else /** @type {any} */ (note)[key] = saved[key];
  }
}

/** After a change to the open note's title or fields: open it again so the editor shows them. @param {string} noteId */
function reopenIfOpen(ctx, noteId) {
  if (ctx.openNoteId() === noteId) ctx.reopenNote(noteId);
}

/**
 * The button that was pressed is gone once the list redraws: keep keyboard focus on that row (a
 * note's row), not lost on the page.
 * @param {string} noteId
 */
function keepFocusOn(noteId) {
  setTimeout(() => {
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    /** @type {HTMLElement | null} */ (document.querySelector(`#tasks li[data-id="${CSS.escape(noteId)}"] .note-title`))?.focus();
  });
}

/**
 * Joins a note to a meeting, with Undo.
 * @param {string} noteId @param {Meeting} meeting @param {Note} file the meeting's Yogurt file
 */
export function join(ctx, noteId, meeting, file) {
  const note = getNote(ctx.store.data, noteId);
  if (!note) return;
  const saved = snapshot(note);
  ctx.openNoteId() === noteId && ctx.flushNote();
  ctx.store.update((data) => {
    const live = getNote(data, noteId);
    if (live) joinMeeting(live, meeting, file);
  });
  reopenIfOpen(ctx, noteId);
  keepFocusOn(noteId);
  ctx.toast(`Joined with “${meeting.title || 'the meeting'}”`, {
    label: 'Undo',
    onClick: () => {
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (live) restore(live, saved);
      });
      reopenIfOpen(ctx, noteId);
    },
  });
}

/** "Separate from meeting", with Undo. @param {string} noteId */
function separate(ctx, noteId) {
  const note = getNote(ctx.store.data, noteId);
  if (!note) return;
  const saved = snapshot(note);
  ctx.store.update((data) => {
    const live = getNote(data, noteId);
    if (live) separateMeeting(live);
  });
  ctx.toast('Separated from the meeting', {
    label: 'Undo',
    onClick: () =>
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (live) restore(live, saved);
      }),
  });
}

/** "No": this meeting is never suggested for this note again. @param {string} noteId @param {string} meetingId */
function decline(ctx, noteId, meetingId, rowId = noteId) {
  ctx.store.update((data) => {
    const live = getNote(data, noteId);
    if (live) turnDown(live, meetingId);
  });
  keepFocusOn(rowId);
}

/**
 * Under a meeting that isn't joined yet: "Same meeting as “Kickoff notes”?" Join · No.
 * Null when no note was created during it.
 * @param {Note} file the meeting's Yogurt file @param {Meeting} meeting
 */
export function rowSuggestion(ctx, file, meeting) {
  const [note] = candidatesFor(ctx.store.data.notes, meeting);
  if (!note) return null;
  const title = note.title || 'Untitled';
  return h(
    'div',
    { class: 'meeting-suggest' },
    h('span', null, 'Same meeting as ', h('strong', null, `“${title}”`), '?'),
    h('button', { type: 'button', class: 'btn btn-sm primary', 'aria-label': `Join with “${title}”`, onclick: () => join(ctx, note.id, meeting, file) }, 'Join'),
    h('button', { type: 'button', class: 'btn btn-sm ghost', 'aria-label': `No, not “${title}”`, onclick: () => decline(ctx, note.id, meeting.id, file.id) }, 'No'),
  );
}

/**
 * The open plain note's microphone button: pick a meeting to join it to. Null when the folder has
 * no meetings.
 * @param {string} noteId @param {string} mode
 */
export function joinButton(ctx, noteId, mode) {
  const index = meetingsOf(ctx);
  const note = getNote(ctx.store.data, noteId);
  if (!note || !index.files.size || index.meetingOf(note)) return null;
  const key = `note-join-${mode}`;
  return h(
    'button',
    {
      type: 'button',
      class: 'icon-btn',
      'aria-label': 'Join a meeting',
      'data-tip': 'Join a meeting recorded with Yogurt',
      ...menuButtonAttrs(key),
      onclick: (event) => {
        const anchor = /** @type {HTMLElement} */ (event.currentTarget);
        const live = getNote(ctx.store.data, noteId);
        const meetings = live ? joinableMeetings(meetingsOf(ctx), live).slice(0, 12) : [];
        openPopover(anchor, key, [
          h('p', { class: 'popover-title' }, 'Join a meeting'),
          meetings.length
            ? h(
                'ul',
                { class: 'menu', role: 'menu', 'aria-label': 'Meetings' },
                meetings.map((m) =>
                  h(
                    'li',
                    { role: 'none' },
                    h(
                      'button',
                      {
                        type: 'button',
                        role: 'menuitem',
                        class: 'copy-choice',
                        onclick: () => {
                          closePopover();
                          const file = meetingsOf(ctx).files.get(m.id)?.note;
                          if (file) join(ctx, noteId, m, file);
                        },
                      },
                      h('span', null, m.title || 'Untitled meeting'),
                      h('span', { class: 'muted small' }, meetingTime(m, ctx.today())),
                    ),
                  ),
                ),
              )
            : h('p', { class: 'muted small popover-note' }, 'Every meeting in this folder is already joined to a note.'),
        ], 'right');
      },
    },
    icon('mic'),
  );
}

// ---- The open note -----------------------------------------------------------

/**
 * @typedef {{ tab: 'mine' | 'summary' | 'transcript', tabs: HTMLElement | null, shown: string,
 *   api: any, seq: number }} MeetingState
 *   (`shown`: what the Summary/Transcript panel shows now, so it's only redrawn when that changes.
 *   `api`: its read-only editor. `seq`: bumped on each redraw, so a slow editor load can't land late.)
 */

/** The parts of an open note this module fills, in the order they appear. */
export function meetingParts() {
  return {
    meeting: h('div', { class: 'note-meeting-area' }),
    tabs: h('div', { class: 'note-tabs-area' }),
    extra: h('section', { class: 'note-extra', hidden: true }),
  };
}

/** Frees the open note's read-only editor. @param {{ meeting?: MeetingState }} state */
export function closeMeetingParts(state) {
  state.meeting?.api?.destroy();
  if (state.meeting) state.meeting.api = null;
}

const TABS = /** @type {const} */ ([
  ['mine', 'My notes'],
  ['summary', 'Summary'],
  ['transcript', 'Transcript'],
]);

/**
 * Fills the meeting line or suggestion, the tabs and the Summary/Transcript panel of the open note,
 * and shows the right panel. Called on every refresh of the open note.
 * @param {any} state the open note (note-panel.js) @param {Note} note
 * @param {{ body: HTMLElement, handle: HTMLElement | null, meeting: HTMLElement, tabs: HTMLElement, extra: HTMLElement }} parts
 */
export function refreshMeetingParts(ctx, state, note, parts) {
  const index = meetingsOf(ctx);
  const meeting = index.meetingOf(note);
  /** @type {MeetingState} */
  const ui = (state.meeting ??= { tab: 'mine', tabs: null, shown: '', api: null, seq: 0 });

  if (!meeting) {
    // A plain note: maybe a suggestion, and no tabs.
    const suggested = suggestionForNote(index, ctx.store.data.notes, note);
    const file = suggested && index.files.get(suggested.id)?.note;
    fill(parts.meeting, suggested && file ? suggestionBar(ctx, note, suggested, file) : null);
    fill(parts.tabs);
    ui.tabs = null;
    ui.tab = 'mine';
    showPanel(ui, parts);
    return;
  }

  fill(parts.meeting, meetingLine(ctx, note, meeting));
  if (!ui.tabs || ui.tabs.parentElement !== parts.tabs) {
    ui.tabs = tabList(ctx, state, note.id, parts);
    fill(parts.tabs, ui.tabs);
  }
  ui.tabs.querySelectorAll('[role="tab"]').forEach((tab) => {
    const selected = /** @type {HTMLElement} */ (tab).dataset.tab === ui.tab;
    tab.setAttribute('aria-selected', String(selected));
    tab.setAttribute('tabindex', selected ? '0' : '-1');
  });
  showPanel(ui, parts);
  if (ui.tab !== 'mine') renderExtra(ctx, ui, note, meeting, parts.extra);
}

/** My notes shows the editor (and its height bar); the other tabs the read-only panel. */
function showPanel(ui, parts) {
  const mine = ui.tab === 'mine';
  parts.body.hidden = !mine;
  if (parts.handle) parts.handle.hidden = !mine;
  parts.extra.hidden = mine;
  if (ui.tabs) {
    parts.body.setAttribute('role', 'tabpanel');
    parts.body.setAttribute('aria-labelledby', tabId(ui, 'mine'));
    parts.extra.setAttribute('aria-labelledby', tabId(ui, ui.tab === 'mine' ? 'summary' : ui.tab));
  } else {
    parts.body.removeAttribute('role');
    parts.body.removeAttribute('aria-labelledby');
  }
  if (mine) {
    ui.api?.destroy();
    ui.api = null;
    ui.shown = '';
    parts.extra.replaceChildren();
  }
}

const tabId = (ui, tab) => `${ui.tabs?.id ?? 'note-tabs'}-${tab}`;

/** The tab list. ←/→ (Home/End) move between tabs and show them; Tab goes into the panel. */
function tabList(ctx, state, noteId, parts) {
  const id = `note-tabs-${state.mode}`;
  const list = h('div', { class: 'note-tabs', role: 'tablist', 'aria-label': 'Meeting', id });
  const select = (tab, focus) => {
    if (!state.meeting) return;
    state.meeting.tab = tab;
    const note = getNote(ctx.store.data, noteId);
    if (note) refreshMeetingParts(ctx, state, note, parts);
    if (focus) /** @type {HTMLElement | null} */ (list.querySelector(`[data-tab="${tab}"]`))?.focus();
  };
  for (const [tab, label] of TABS) {
    list.append(
      h(
        'button',
        {
          type: 'button',
          role: 'tab',
          id: `${id}-${tab}`,
          class: 'note-tab',
          dataset: { tab },
          'aria-controls': tab === 'mine' ? null : `${id}-panel`,
          onclick: () => select(tab, false),
        },
        label,
      ),
    );
  }
  parts.extra.id = `${id}-panel`;
  parts.extra.setAttribute('role', 'tabpanel');
  list.addEventListener('keydown', (event) => {
    const order = TABS.map(([tab]) => tab);
    const at = order.indexOf(/** @type {any} */ (/** @type {HTMLElement} */ (event.target).dataset?.tab));
    if (at < 0) return;
    const moves = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: order.length - 1 };
    if (!(event.key in moves)) return;
    event.preventDefault();
    select(order[(moves[event.key] + order.length) % order.length], true);
  });
  return list;
}

/** The joined note's meeting: microphone, title, time and "Separate from meeting". */
function meetingLine(ctx, note, meeting) {
  return h(
    'div',
    { class: 'note-meeting-line' },
    icon('mic', 16),
    h('span', { class: 'note-meeting-title' }, meeting.title || 'Meeting'),
    h('span', { class: 'muted' }, meetingTime(meeting, ctx.today())),
    meeting.attendees.length ? h('span', { class: 'muted note-meeting-people' }, `· ${meeting.attendees.join(', ')}`) : null,
    // A note started from the meeting that nothing was written in yet has nothing to separate.
    !note.draft && !yogurtId(note)
      ? h('button', { type: 'button', class: 'quiet-link note-meeting-separate', onclick: () => separate(ctx, note.id) }, 'Separate from meeting')
      : null,
  );
}

/** Above a plain note created during a meeting: join it? */
function suggestionBar(ctx, note, meeting, file) {
  const span = meeting.start !== null ? meetingTime(meeting, ctx.today()).replace(/^(today|yesterday|[A-Z][a-z]{2} \d+,( \d{4},)?) /, '') : '';
  return h(
    'div',
    { class: 'banner meeting-banner', role: 'region', 'aria-label': 'Meeting suggestion' },
    icon('mic', 16),
    h('p', null, 'You created this note during ', h('strong', null, `“${meeting.title || 'a meeting'}”`), span ? ` (${span})` : '', '. Add its summary and transcript?'),
    h(
      'div',
      { class: 'banner-actions' },
      h('button', { type: 'button', class: 'btn btn-sm primary', onclick: () => join(ctx, note.id, meeting, file) }, 'Join'),
      h('button', { type: 'button', class: 'btn btn-sm ghost', onclick: () => decline(ctx, note.id, meeting.id) }, 'Not this one'),
    ),
  );
}

/** The Summary or Transcript panel: a line about where it comes from, then the text, read-only. */
function renderExtra(ctx, ui, note, meeting, el) {
  let head = null;
  let markdown = '';
  let empty = '';
  let label = '';
  if (ui.tab === 'summary') {
    label = 'Summary';
    markdown = meeting.summary;
    if (meeting.yogurtNotes) markdown += `${markdown ? '\n\n' : ''}## Notes typed in Yogurt\n\n${meeting.yogurtNotes}`;
    empty = 'No summary yet. Yogurt writes it after the meeting.';
    if (note.transcript) head = h('p', { class: 'muted small note-extra-head' }, 'Written by Yogurt from its own transcript, not the pasted one.');
  } else {
    label = 'Transcript';
    const own = note.transcript ? pastedText(ctx, note.transcript) : null;
    const replace = !yogurtId(note) ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => openReplaceDialog(ctx, note.id) }, 'Replace…') : null;
    if (note.transcript && own === undefined) {
      head = h('p', { class: 'muted small note-extra-head', role: 'status' }, 'Loading the pasted transcript…');
    } else if (note.transcript && own === null) {
      head = h('div', { class: 'note-extra-head' }, h('p', { class: 'banner banner-error small' }, `The pasted transcript (${note.transcript}) is missing, so this is Yogurt’s.`), replace);
      markdown = meeting.transcript;
    } else if (note.transcript) {
      head = h(
        'div',
        { class: 'note-extra-head' },
        h('span', { class: 'muted small' }, 'Pasted transcript'),
        replace,
        h('button', { type: 'button', class: 'quiet-link', onclick: () => useYogurtTranscript(ctx, note.id) }, 'Use Yogurt’s transcript'),
      );
      markdown = /** @type {string} */ (own);
    } else {
      head = h('div', { class: 'note-extra-head' }, h('span', { class: 'muted small' }, 'From Yogurt'), replace);
      markdown = meeting.transcript;
    }
    empty = 'No transcript in this meeting.';
  }
  const key = `${ui.tab}\n${note.transcript ?? ''}\n${head?.textContent ?? ''}\n${markdown}`;
  if (ui.shown === key && el.childElementCount) return;
  ui.shown = key;
  ui.api?.destroy();
  ui.api = null;
  const seq = ++ui.seq;
  const host = h('div', { class: `note-extra-text note-extra-${ui.tab}` });
  fill(el, head, markdown.trim() ? host : h('p', { class: 'muted note-extra-empty' }, empty));
  if (!markdown.trim()) return;
  import('../../vendor/editor.js')
    .then(({ createNoteEditor }) => {
      if (ui.seq !== seq || !host.isConnected) return;
      ui.api = createNoteEditor({
        element: host,
        title: '',
        markdown,
        editable: false,
        label,
        onChange: () => {},
        suggest: () => [],
        onTag: () => {},
        tagColor: () => null,
        resolveImage: (src) => ctx.store.imageUrl(src),
        saveImages: async () => [],
        askLink: () => null,
      });
    })
    .catch(() => {
      // The editor couldn't load (offline on first use): the Markdown as text.
      if (ui.seq === seq) fill(host, h('pre', { class: 'note-extra-plain' }, markdown));
    });
}

// ---- Replacing the transcript --------------------------------------------------

let dialogEl = /** @type {HTMLDialogElement | null} */ (null);

/** "Replace…": paste a transcript to show instead of Yogurt's. @param {string} noteId */
function openReplaceDialog(ctx, noteId) {
  dialogEl?.remove();
  const text = h('textarea', {
    id: 'transcript-text',
    class: 'transcript-input',
    rows: '14',
    placeholder: 'Paste the transcript here',
    spellcheck: 'false',
  });
  const error = h('p', { class: 'small transcript-error', role: 'alert' });
  const dialog = /** @type {HTMLDialogElement} */ (
    h(
      'dialog',
      { class: 'modal transcript-dialog', 'aria-labelledby': 'transcript-dialog-title' },
      h(
        'form',
        {
          method: 'dialog',
          onsubmit: (event) => {
            event.preventDefault();
            void save();
          },
        },
        h('h2', { id: 'transcript-dialog-title', class: 'transcript-title' }, 'Replace transcript'),
        h(
          'p',
          { class: 'muted small' },
          'Paste a transcript from Zoom, Google Meet, Gemini or anywhere else. It’s shown instead of Yogurt’s, which stays in the meeting. Captions from a .vtt or .srt file are tidied into turns.',
        ),
        h('label', { for: 'transcript-text', class: 'visually-hidden' }, 'Transcript'),
        text,
        error,
        h(
          'div',
          { class: 'transcript-actions' },
          h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn primary' }, 'Save'),
        ),
      ),
    )
  );
  const save = async () => {
    const content = pastedTranscript(/** @type {HTMLTextAreaElement} */ (text).value);
    if (!content) {
      error.textContent = 'Paste a transcript first.';
      text.focus();
      return;
    }
    const note = getNote(ctx.store.data, noteId);
    if (!note) return dialog.close();
    let path;
    try {
      path = await ctx.store.saveTranscript(note, content);
    } catch (e) {
      error.textContent = `Couldn’t save it: ${e?.message ?? 'unknown error'}`;
      return;
    }
    pasted.set(path, content);
    const before = note.transcript;
    ctx.store.update((data) => {
      const live = getNote(data, noteId);
      if (!live) return;
      live.transcript = path;
      live.updated = new Date().toISOString();
      delete live.draft;
    });
    dialog.close();
    ctx.toast('Transcript replaced', {
      label: 'Undo',
      onClick: () =>
        ctx.store.update((data) => {
          const live = getNote(data, noteId);
          if (!live) return;
          if (before) live.transcript = before;
          else delete live.transcript;
        }),
    });
  };
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (dialogEl === dialog) dialogEl = null;
    /** @type {HTMLElement | null} */ (document.querySelector('.note-extra-head .btn'))?.focus();
  });
  document.body.append(dialog);
  dialogEl = dialog;
  dialog.showModal();
  text.focus();
}

/** "Use Yogurt’s transcript": the pasted one stops showing (its file stays), with Undo. @param {string} noteId */
function useYogurtTranscript(ctx, noteId) {
  const before = getNote(ctx.store.data, noteId)?.transcript;
  if (!before) return;
  ctx.store.update((data) => {
    const live = getNote(data, noteId);
    if (live) delete live.transcript;
  });
  ctx.toast('Showing Yogurt’s transcript', {
    label: 'Undo',
    onClick: () =>
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (live) live.transcript = before;
      }),
  });
}

/**
 * Pinning a meeting that isn't joined to a note starts the user's note for it, pinned (Yogurt's
 * file isn't changed). @param {Note} file @param {Meeting} meeting
 */
export function pinMeeting(ctx, file, meeting) {
  ctx.store.update((data) => {
    const mine = startMeetingNote(data, meeting, file);
    delete mine.draft;
    mine.pinned = true;
  });
}

