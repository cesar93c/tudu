// Meetings recorded by Yogurt, in the notes list and the open note (see src/meetings.js and
// docs/specs/meetings.md).
//
// List: a meeting not joined to a note shows with a microphone and its time, and suggests joining
// the note created during it. Open note: a note joined to a meeting has tabs (My notes · Summary ·
// Transcript); a plain note created during a meeting shows a bar suggesting to join it, and every
// plain note has a microphone button to join one. Summary and Transcript can be edited (the user's
// own copy is saved; Yogurt's file never changes), and the transcript replaced by pasted text.

import { getNote } from '../notes.js';
import { AI_SUMMARY_LABEL, addYogurtNotes, candidatesFor, joinMeeting, joinableMeetings, meetingIndex, meetingSearchText, pastedTranscript, summaryText, separateMeeting, startMeetingNote, suggestionForNote, turnDown, yogurtId, yogurtNotesInNote } from '../meetings.js';
import { fill, h, icon } from './dom.js';
import { closePopover, menuButtonAttrs, openPopover } from './popover.js';

/** @typedef {import('../notes.js').Note} Note */
/** @typedef {import('../meetings.js').Meeting} Meeting */
/** @typedef {ReturnType<typeof meetingIndex>} MeetingIndex */

/**
 * The user's own summaries and transcripts (edited, or a transcript pasted) already read, by path
 * ("attachments/x-transcript.md"); null: missing file. Kept up to date as they're edited.
 */
const ownCopies = new Map();
/** Paths being read now. */
const reading = new Set();
/** Per path: bumped when a copy changes other than by typing in it (Replace…), so the editor reloads it. */
const versions = new Map();
const ownKey = (path) => `${path}#${versions.get(path) ?? 0}`;

/**
 * The text of the user's own summary or transcript if it's been read; otherwise starts reading it
 * and re-renders once it's in. @returns {string | null | undefined} undefined while it loads, null
 * if the file is missing
 */
function ownText(ctx, path) {
  if (ownCopies.has(path)) return ownCopies.get(path);
  if (!reading.has(path)) {
    reading.add(path);
    ctx.store
      .readAttachmentText(path)
      .catch(() => null)
      .then((text) => {
        reading.delete(path);
        // An edit saved while it was being read is newer: keep that.
        if (!ownCopies.has(path)) ownCopies.set(path, text);
        ctx.render();
      });
  }
  return undefined;
}

/**
 * The user's copy of a meeting's summary or transcript, if the note has one and it's been read (a
 * summary as summaryText shows it).
 */
export const ownOf = (ctx, note, kind) => {
  const text = note[kind] ? ownText(ctx, note[kind]) : null;
  if (typeof text !== 'string') return null;
  const meeting = kind === 'summary' ? meetingsOf(ctx).meetingOf(note) : null;
  return meeting ? summaryText(meeting, text) : text;
};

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
      const text = meetingSearchText(meeting, { summary: ownOf(ctx, note, 'summary'), transcript: ownOf(ctx, note, 'transcript') });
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
  if (!index.isLoose(note)) {
    // A joined note: what was typed in Yogurt goes into it the first time (see addYogurtNotes).
    const meeting = index.meetingOf(note);
    if (meeting && !yogurtId(note) && !yogurtNotesInNote(note, meeting)) {
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (live) addYogurtNotes(live, meeting);
      });
    }
    return noteId;
  }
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
const snapshot = (note) =>
  structuredClone({ title: note.title, body: note.body, values: note.values, meeting: note.meeting, summary: note.summary, summaryMark: note.summaryMark, transcript: note.transcript, yogurtNotesAdded: note.yogurtNotesAdded, notMeeting: note.notMeeting });

/** @param {Note} note @param {ReturnType<typeof snapshot>} saved */
function restore(note, saved) {
  note.title = saved.title;
  if (saved.body !== undefined) note.body = saved.body; // joining may add the notes typed in Yogurt
  note.values = saved.values;
  for (const key of /** @type {const} */ (['meeting', 'summary', 'summaryMark', 'transcript', 'yogurtNotesAdded', 'notMeeting'])) {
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
  // Separating leaves the text as it is: Undo doesn't touch it either.
  const saved = { ...snapshot(note), body: undefined };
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
 *   headShown: string, api: any, seq: number, headEl?: HTMLElement, bodyEl?: HTMLElement }} MeetingState
 *   (`shown`: what the Summary/Transcript editor shows now, so it's only rebuilt when that changes;
 *   `headShown`: likewise for the line above it. `api`: its editor. `seq`: bumped on each rebuild,
 *   so a slow editor load can't land late.)
 */

/** The parts of an open note this module fills, in the order they appear. */
export function meetingParts() {
  return {
    meeting: h('div', { class: 'note-meeting-area' }),
    tabs: h('div', { class: 'note-tabs-area' }),
    extra: h('section', { class: 'note-extra', hidden: true }),
  };
}

/** Frees the open note's Summary/Transcript editor. @param {{ meeting?: MeetingState }} state */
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
  const ui = (state.meeting ??= { tab: 'mine', tabs: null, shown: '', headShown: '', api: null, seq: 0 });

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
  if (ui.tab !== 'mine') renderExtra(ctx, state, note, meeting, parts.extra);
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
    ui.headShown = '';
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

/**
 * What Copy copies of an open note joined to a meeting: its Summary and Transcript after My notes
 * (as shown: the user's own copies, or Yogurt's while they load or when they're missing), and the
 * Summary/Transcript tab's read-only editor when that tab is showing, so a selection there is what's
 * copied. Null for a plain note.
 * @param {any} state the open note (note-panel.js) @param {Note} note
 */
export function meetingCopy(ctx, state, note) {
  const meeting = meetingsOf(ctx).meetingOf(note);
  if (!meeting) return null;
  return {
    bodyHeading: 'My notes',
    sections: [
      // Already in My notes once added there (addYogurtNotes).
      ...(yogurtNotesInNote(note, meeting) ? [] : [{ heading: 'Typed in Yogurt', markdown: meeting.yogurtNotes }]),
      { heading: 'Summary', markdown: ownOf(ctx, note, 'summary') ?? summaryText(meeting) },
      { heading: 'Transcript', markdown: ownOf(ctx, note, 'transcript') ?? meeting.transcript },
    ],
    shown: state?.meeting?.tab !== 'mine' ? state?.meeting?.api ?? null : null,
  };
}

const NAMES = { summary: 'summary', transcript: 'transcript' };

/**
 * The Summary or Transcript panel: a line about where the text comes from, then the text, edited
 * in the note's editor. The first change saves the user's own copy (Yogurt's file never changes);
 * "Use Yogurt’s …" goes back to Yogurt's, with Undo. A Yogurt file opened as it is stays read-only.
 * @param {any} state the open note (note-panel.js)
 */
function renderExtra(ctx, state, note, meeting, el) {
  const ui = /** @type {MeetingState} */ (state.meeting);
  const kind = /** @type {'summary' | 'transcript'} */ (ui.tab);
  const name = NAMES[kind];
  const path = note[kind];
  const own = path ? ownText(ctx, path) : null;
  const yogurt = kind === 'summary' ? summaryText(meeting) : meeting.transcript;
  const editable = !yogurtId(note) && Boolean(state.kit);
  const replace =
    kind === 'transcript' && editable ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => openReplaceDialog(ctx, note.id) }, 'Replace…') : null;
  const back = h('button', { type: 'button', class: 'quiet-link', onclick: () => useYogurts(ctx, note.id, kind) }, `Use Yogurt’s ${name}`);

  /** @type {'own' | 'yogurt' | 'loading'} */
  let source = 'yogurt';
  let head;
  if (path && own === undefined) {
    source = 'loading';
    head = h('p', { class: 'muted small note-extra-head', role: 'status' }, `Loading your ${name}…`);
  } else if (path && own === null) {
    head = h('div', { class: 'note-extra-head' }, h('p', { class: 'banner banner-error small' }, `Your ${name} (${path}) is missing, so this is Yogurt’s.`), replace, back);
  } else if (path) {
    source = 'own';
    const ai = kind === 'summary' && note.summaryMark ? `${AI_SUMMARY_LABEL}${markDate(note.summaryMark.at)}` : '';
    head = h('div', { class: 'note-extra-head' }, h('span', { class: 'muted small' }, ai || `Your ${name} · Yogurt’s stays as it was`), replace, back);
  } else {
    const from = editable ? 'From Yogurt · your changes are saved as your own copy' : 'From Yogurt';
    head = h(
      'div',
      { class: 'note-extra-head' },
      h('span', { class: 'muted small' }, from),
      replace,
      kind === 'summary' && note.transcript ? h('span', { class: 'muted small' }, 'Written by Yogurt from its own transcript, not yours.') : null,
    );
  }
  const mine = kind === 'summary' && typeof own === 'string' ? summaryText(meeting, own) : own;
  const markdown = source === 'own' ? /** @type {string} */ (mine) : source === 'yogurt' ? yogurt : '';

  if (!ui.headEl || ui.headEl.parentElement !== el) {
    ui.headEl = h('div');
    ui.bodyEl = h('div', { class: 'note-extra-body' });
    fill(el, ui.headEl, ui.bodyEl);
    ui.headShown = '';
    ui.shown = '';
  }
  const headKey = `${kind}\n${head.textContent}`;
  if (ui.headShown !== headKey) {
    ui.headShown = headKey;
    fill(ui.headEl, head);
  }

  const key = editorKey(kind, source, source === 'own' ? ownKey(path) : markdown, editable);
  if (ui.shown === key) return;
  ui.shown = key;
  ui.api?.destroy();
  ui.api = null;
  const seq = ++ui.seq;
  if (source === 'loading') return fill(ui.bodyEl);
  if (!markdown.trim() && !editable) return fill(ui.bodyEl, h('p', { class: 'muted note-extra-empty' }, kind === 'summary' ? 'No summary yet. Yogurt writes it after the meeting.' : 'No transcript in this meeting.'));
  const host = h('div', { class: `note-extra-text note-extra-${kind}` });
  fill(ui.bodyEl, host);
  const save = (text) => saveOwn(ctx, state, note.id, kind, text);
  import('../../vendor/editor.js')
    .then(({ createNoteEditor }) => {
      if (ui.seq !== seq || !host.isConnected) return;
      const label = kind === 'summary' ? 'Summary' : 'Transcript';
      if (!editable) {
        ui.api = createNoteEditor({
          element: host, title: '', markdown, editable: false, label,
          onChange: () => {}, suggest: () => [], onTag: () => {}, tagColor: () => null,
          resolveImage: (src) => ctx.store.imageUrl(src), saveImages: async () => [], askLink: () => null,
        });
        return;
      }
      let start = null; // the text as it opened, as the editor writes it: an unchanged text isn't saved
      const api = createNoteEditor({
        ...state.kit.options(),
        element: host,
        title: '',
        markdown,
        untitled: true,
        label,
        placeholder: kind === 'summary' ? 'No summary yet. Yogurt writes it after the meeting, or write your own.' : 'No transcript in this meeting. Write or paste one.',
        onChange: ({ body }) => {
          if (source !== 'own' && body === start) return;
          save(body);
        },
      });
      start = api.getMarkdown();
      ui.api = api;
      host.before(state.kit.toolbar(api, kind));
    })
    .catch(() => {
      // The editor couldn't load (offline on first use): the Markdown as text, still editable.
      if (ui.seq !== seq) return;
      if (!editable) return fill(host, h('pre', { class: 'note-extra-plain' }, markdown));
      const id = `note-extra-markdown-${state.mode}-${kind}`;
      fill(host,
        h('label', { class: 'visually-hidden', for: id }, `${kind === 'summary' ? 'Summary' : 'Transcript'} (Markdown)`),
        h('textarea', { id, class: 'note-markdown', rows: '14', value: markdown, oninput: (e) => save(e.target.value) }),
      );
    });
}

/** " · Dec 22, 3:10 PM" for the AI summary's date ("" without one). @param {string} at */
function markDate(at) {
  const date = new Date(at);
  if (!at || Number.isNaN(date.getTime())) return '';
  return ` · ${date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

/** What the panel's editor shows: rebuilt only when this changes. */
const editorKey = (kind, source, what, editable) => `${kind}\n${source}\n${what ?? ''}\n${editable}`;

/** Saves in order, per note and kind, so the first save's new file is the one later edits replace. */
const saving = new Map();

/**
 * Saves the user's own summary or transcript: the first change creates the file (and the note,
 * if nothing was written in My notes yet), the next ones replace it.
 * @param {any} state the open note @param {string} noteId @param {'summary' | 'transcript'} kind @param {string} text
 */
function saveOwn(ctx, state, noteId, kind, text) {
  const key = `${noteId}\n${kind}`;
  const next = (saving.get(key) ?? Promise.resolve())
    .then(async () => {
      const note = getNote(ctx.store.data, noteId);
      if (!note) return;
      const path = await ctx.store.saveMeetingText(note, kind, text);
      ownCopies.set(path, text);
      // The editor already shows this text: it isn't rebuilt when the panel refreshes.
      const ui = state.meeting;
      if (ui?.tab === kind && ui.api) ui.shown = editorKey(kind, 'own', ownKey(path), true);
      // Saved as a change from the open note, like typing in My notes: the list isn't redrawn
      // under the cursor. The first save also redraws the line above the text ("Your summary").
      const first = getNote(ctx.store.data, noteId)?.[kind] !== path;
      state.kit.edit((_data, live) => (live[kind] = path), first);
    })
    .catch((error) => ctx.toast(`Couldn’t save your ${NAMES[kind]}: ${error?.message ?? 'unknown error'}`));
  saving.set(key, next);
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
      path = await ctx.store.saveMeetingText(note, 'transcript', content);
    } catch (e) {
      error.textContent = `Couldn’t save it: ${e?.message ?? 'unknown error'}`;
      return;
    }
    ownCopies.set(path, content);
    versions.set(path, (versions.get(path) ?? 0) + 1);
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

/**
 * "Use Yogurt’s summary / transcript": the user's copy stops showing (its file stays), with Undo.
 * @param {string} noteId @param {'summary' | 'transcript'} kind
 */
function useYogurts(ctx, noteId, kind) {
  const before = getNote(ctx.store.data, noteId)?.[kind];
  if (!before) return;
  ctx.store.update((data) => {
    const live = getNote(data, noteId);
    if (live) delete live[kind];
  });
  // The link is gone: focus stays on the tab.
  /** @type {HTMLElement | null} */ (document.querySelector('.note-tab[aria-selected="true"]'))?.focus();
  ctx.toast(`Showing Yogurt’s ${NAMES[kind]}`, {
    label: 'Undo',
    onClick: () =>
      ctx.store.update((data) => {
        const live = getNote(data, noteId);
        if (live) live[kind] = before;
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

