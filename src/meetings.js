// Meetings recorded by Yogurt (github.com/FrigadeHQ/yogurt), a local meeting-notes app.
// Pure functions: no DOM, no file access.
//
// Yogurt can save a copy of each meeting as a Markdown file in a folder; pointed at TuDú's notes/
// folder, each meeting shows up as a note. Such a file has `yogurt-id` in its header (see
// docs/specs/meetings.md for its layout). Yogurt rewrites the whole file whenever the meeting changes
// in Yogurt, so TuDú never writes it: what the user adds lives in their own note, which points to
// the meeting with `meeting: <yogurt-id>` ("joined").
//
// Yogurt writes the file when the recording ends, so TuDú can't know a meeting is on. The user
// starts a note during the meeting; when the file arrives, the notes created during it are
// suggested for joining (`candidatesFor`). A suggestion turned down is remembered in the note
// (`notMeeting`).

import { addNote, slug } from './notes.js';

/** @typedef {import('./notes.js').Note} Note */
/** @typedef {import('./model.js').Data} Data */
/**
 * What a Yogurt file holds.
 * @typedef {{ id: string, title: string, start: number | null, end: number | null, attendees: string[],
 *   summary: string, yogurtNotes: string, transcript: string }} Meeting
 *   (`start`/`end`: ms since 1970, null when missing. `summary`: Yogurt's summary (Markdown);
 *   `yogurtNotes`: what the user typed in Yogurt's own notes; `transcript`: Markdown, one turn per
 *   "**Name** (mm:ss)" line followed by the words.)
 */

/** A note created this long before a meeting started still counts as created during it. */
export const EARLY_MS = 15 * 60 * 1000;
/** A meeting Yogurt gave no end time lasts this long, for suggestions. */
export const NO_END_MS = 3 * 60 * 60 * 1000;

// Yogurt's section names and "With:" line in each of its 32 languages (from its locale files).
const MY_NOTES = new Set(['My notes', 'Catatan saya', 'Ghi chú của tôi', 'Le mie note', 'Meine Notizen', 'Mes notes', 'Mga note ko', 'Mijn notities', 'Mina anteckningar', 'Mine notater', 'Mine noter', 'Minhas notas', 'Mis notas', 'Moje notatki', 'Moje poznámky', 'Nota saya', 'Notițele mele', 'Notlarım', 'Omat muistiinpanot', 'Saját jegyzetek', 'Οι σημειώσεις μου', 'Мои заметки', 'Мої нотатки', 'ההערות שלי', 'ملاحظاتي', 'मेरे नोट्स', 'আমার নোট', 'โน้ตของฉัน', 'マイノート', '我的笔记', '我的筆記', '내 노트']);
const TRANSCRIPT = new Set(['Transcript', 'Bản chép lời', 'Litterointi', 'Přepis', 'Transcriere', 'Transcripción', 'Transcription', 'Transcrição', 'Transkrip', 'Transkripsjon', 'Transkript', 'Transkription', 'Transkrypcja', 'Transskription', 'Trascrizione', 'Átirat', 'Απομαγνητοφώνηση', 'Расшифровка', 'Розшифровка', 'תמלול', 'النص', 'ट्रांसक्रिप्ट', 'ট্রান্সক্রিপ্ট', 'คำถอดความ', '文字记录', '文字起こし', '逐字稿', '녹취록']);
const WITH = ['With:', 'Avec :', 'Bersama:', 'Com:', 'Con:', 'Cu:', 'Cùng:', 'Kasama:', 'Katılanlar:', 'Med:', 'Met:', 'Mit:', 'Mukana:', 'Résztvevők:', 'S:', 'Z:', 'Με:', 'З:', 'С:', 'עם:', 'مع:', 'साथ में:', 'সাথে:', 'กับ:', '参会人：', '参加者:', '與會者：', '참석자:'];

/** A transcript turn as Yogurt writes it: "**Ana López** (00:12)" or "**You** (1:02:03)". */
const TURN = /^\*\*(.+?)\*\*\s+\((\d{1,2}:\d{2}(?::\d{2})?)\)\s*$/;
/** The line linking to the recordings ("Recording: [You](…m4a) · [Them](…)"). */
const RECORDING_LINE = /\]\([^)]*\.(m4a|ogg|opus|wav|webm|mp3)\)/i;

/** A header value of a note, by key (case-insensitive). @param {Note} note @param {string} key */
function headerValue(note, key) {
  return note.header?.find((e) => e.key.toLowerCase() === key)?.value;
}

/** The Yogurt meeting id of a note made by Yogurt, or null. @param {Note} note */
export function yogurtId(note) {
  const value = headerValue(note, 'yogurt-id');
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** "2026-12-21T14:00" (local time, as Yogurt writes it) → ms, or null. @param {unknown} value */
function localTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const ms = new Date(value.slice(0, 16)).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** Markdown's backslash escapes removed ("Q3 \\- plan" → "Q3 - plan"). @param {string} text */
const unescape = (text) => text.replace(/\\([\\`*_{}[\]()#+\-.!|<>~=])/g, '$1');

/** Trims blank lines at both ends. @param {string[]} lines */
const block = (lines) => lines.join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '');

/**
 * Reads a Yogurt meeting file (already loaded as a note), or null if the note isn't one.
 * @param {Note} note
 * @returns {Meeting | null}
 */
export function readMeeting(note) {
  const id = yogurtId(note);
  if (!id) return null;
  const lines = note.body.replace(/\r\n?/g, '\n').split('\n');
  let at = lines.findIndex((l) => l.trim());
  let title = '';
  if (at >= 0 && /^#\s+/.test(lines[at])) {
    title = unescape(lines[at].replace(/^#\s+/, '').trim());
    at++;
  }
  // Under the title: the date line, then "With: …" and the recording links when there are any.
  const next = () => {
    while (at < lines.length && !lines[at].trim()) at++;
    return at < lines.length ? lines[at] : null;
  };
  let attendees = [];
  if (next() !== null && !/^#{1,6}\s/.test(lines[at])) at++; // the date line
  const withLine = next();
  const prefix = withLine === null ? undefined : WITH.find((w) => withLine.startsWith(w));
  if (prefix) {
    attendees = /** @type {string} */ (withLine).slice(prefix.length).split(',').map((s) => s.trim()).filter(Boolean);
    at++;
  }
  const recording = next();
  if (recording !== null && RECORDING_LINE.test(recording) && !/^#{1,6}\s/.test(recording)) at++;

  const heading = (i) => /^##\s+(.+?)\s*$/.exec(lines[i])?.[1];
  // The transcript is the last "## Transcript" (in any language), or else the last level-2 heading
  // followed by a turn.
  let transcriptAt = -1;
  for (let i = lines.length - 1; i >= at && transcriptAt < 0; i--) {
    const name = heading(i);
    if (name && TRANSCRIPT.has(name)) transcriptAt = i;
  }
  if (transcriptAt < 0) {
    for (let i = lines.length - 1; i >= at && transcriptAt < 0; i--) {
      if (!heading(i)) continue;
      const first = lines.slice(i + 1).find((l) => l.trim());
      if (first && TURN.test(first.trim())) transcriptAt = i;
    }
  }
  const end = transcriptAt < 0 ? lines.length : transcriptAt;
  let notesAt = -1;
  for (let i = end - 1; i >= at && notesAt < 0; i--) {
    const name = heading(i);
    if (name && MY_NOTES.has(name)) notesAt = i;
  }
  const summaryEnd = notesAt < 0 ? end : notesAt;
  const listed = headerValue(note, 'attendees');
  return {
    id,
    title: title || unescape(String(headerValue(note, 'event-title') ?? '')) || note.title,
    start: localTime(headerValue(note, 'date') ?? headerValue(note, 'start')),
    end: localTime(headerValue(note, 'end')),
    attendees: Array.isArray(listed) && listed.length ? listed.map(String) : attendees,
    summary: block(lines.slice(at, summaryEnd)),
    yogurtNotes: notesAt < 0 ? '' : block(lines.slice(notesAt + 1, end)),
    transcript: transcriptAt < 0 ? '' : block(lines.slice(transcriptAt + 1)),
  };
}

/**
 * The meetings among the notes, and which notes they are joined to. Built once per render.
 * @param {Note[]} notes
 */
export function meetingIndex(notes) {
  /** @type {Map<string, { note: Note, meeting: Meeting }>} yogurt id → its file */
  const files = new Map();
  for (const note of notes) {
    const meeting = readMeeting(note);
    if (meeting && !files.has(meeting.id)) files.set(meeting.id, { note, meeting });
  }
  /** @type {Map<string, Note>} yogurt id → the (first) note joined to it */
  const joined = new Map();
  for (const note of notes) {
    if (note.meeting && files.has(note.meeting) && !yogurtId(note) && !joined.has(note.meeting)) joined.set(note.meeting, note);
  }
  return {
    files,
    joined,
    /**
     * The meeting a note shows: its own (a Yogurt file) or the one it's joined to. Null for a plain
     * note, and for a note joined to a meeting whose file is gone (it shows as a plain note).
     * @param {Note} note @returns {Meeting | null}
     */
    meetingOf(note) {
      const id = yogurtId(note) ?? note.meeting;
      return id ? files.get(id)?.meeting ?? null : null;
    },
    /** The Yogurt file of the meeting a note is joined to. @param {Note} note @returns {Note | null} */
    fileOf(note) {
      return note.meeting && !yogurtId(note) ? files.get(note.meeting)?.note ?? null : null;
    },
    /** True for a Yogurt file not joined to any note (it shows on its own in the list). @param {Note} note */
    isLoose(note) {
      const id = yogurtId(note);
      return Boolean(id && files.get(id)?.note === note && !joined.has(id));
    },
    /**
     * The notes the list shows: every note except Yogurt files joined to a note (that note stands
     * for the meeting) and extra copies of one meeting's file.
     */
    listed() {
      return notes.filter((n) => {
        const id = yogurtId(n);
        return !id || (files.get(id)?.note === n && !joined.has(id));
      });
    },
  };
}

/** The time a meeting lasts for suggestions: from a little before its start to its end. @param {Meeting} m */
function windowOf(m) {
  if (m.start === null) return null;
  return { from: m.start - EARLY_MS, to: m.end !== null && m.end >= m.start ? m.end : m.start + NO_END_MS };
}

/**
 * Notes created during a meeting that could be joined to it, most recently edited first: plain
 * notes (not a meeting, not joined to one, not a draft) that weren't turned down for it.
 * @param {Note[]} notes @param {Meeting} meeting
 * @returns {Note[]}
 */
export function candidatesFor(notes, meeting) {
  const span = windowOf(meeting);
  if (!span) return [];
  return notes
    .filter((n) => {
      if (yogurtId(n) || n.meeting || n.draft || n.notMeeting?.includes(meeting.id)) return false;
      const created = Date.parse(n.created);
      return Number.isFinite(created) && created >= span.from && created <= span.to;
    })
    .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
}

/**
 * The meeting to suggest for a plain note (the latest one it was created during), or null.
 * @param {ReturnType<typeof meetingIndex>} index @param {Note[]} notes @param {Note} note
 * @returns {Meeting | null}
 */
export function suggestionForNote(index, notes, note) {
  if (yogurtId(note) || note.meeting || note.draft) return null;
  let best = /** @type {Meeting | null} */ (null);
  for (const [id, { meeting }] of index.files) {
    if (index.joined.has(id)) continue;
    if (!candidatesFor(notes, meeting).includes(note)) continue;
    if (!best || (meeting.start ?? 0) > (best.start ?? 0)) best = meeting;
  }
  return best;
}

/**
 * Meetings not joined to a note yet, closest in time to a note first (for "Join a meeting…").
 * @param {ReturnType<typeof meetingIndex>} index @param {Note} note
 * @returns {Meeting[]}
 */
export function joinableMeetings(index, note) {
  const created = Date.parse(note.created);
  const distance = (/** @type {Meeting} */ m) => (m.start === null || !Number.isFinite(created) ? Infinity : Math.abs(m.start - created));
  return [...index.files.values()]
    .filter(({ meeting }) => !index.joined.has(meeting.id))
    .map(({ meeting }) => meeting)
    .sort((a, b) => distance(a) - distance(b) || (b.start ?? 0) - (a.start ?? 0));
}

/** True for the title a note gets when started without one ("2026-12-21 14:05"). @param {string} title */
export function isAutomaticTitle(title) {
  return !title.trim() || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(title.trim());
}

/**
 * Joins a note to a meeting: it points to the meeting, takes the meeting's title if it still has
 * its automatic one, and the meeting's field values where it has none. Its text isn't touched.
 * @param {Note} note @param {Meeting} meeting @param {Note} file the meeting's Yogurt file
 */
export function joinMeeting(note, meeting, file) {
  note.meeting = meeting.id;
  if (note.notMeeting) {
    note.notMeeting = note.notMeeting.filter((id) => id !== meeting.id);
    if (!note.notMeeting.length) delete note.notMeeting;
  }
  if (isAutomaticTitle(note.title) && meeting.title) note.title = meeting.title;
  for (const [fieldId, value] of Object.entries(file.values ?? {})) {
    if (!note.values[fieldId]) note.values[fieldId] = Array.isArray(value) ? [...value] : value;
  }
  addYogurtNotes(note, meeting);
}

/**
 * Adds what the user typed in Yogurt's notes during the meeting to the end of their note, once per
 * meeting: from then on it's their text, to edit or delete like the rest (`yogurtNotesAdded`
 * remembers it, so it isn't added again). Returns whether it added anything.
 * @param {Note} note the user's note (not Yogurt's file) @param {Meeting} meeting
 */
export function addYogurtNotes(note, meeting) {
  const text = meeting.yogurtNotes.trim();
  if (!text || yogurtId(note) || note.yogurtNotesAdded === meeting.id) return false;
  note.yogurtNotesAdded = meeting.id;
  note.body = note.body.trim() ? `${note.body.replace(/\s+$/, '')}\n\n${text}\n` : `${text}\n`;
  return true;
}

/** Whether the notes typed in Yogurt are already in the user's note (added by addYogurtNotes). @param {Note} note @param {Meeting} meeting */
export const yogurtNotesInNote = (note, meeting) => !meeting.yogurtNotes.trim() || note.yogurtNotesAdded === meeting.id;

/**
 * Turns a joined note back into a plain note, and stops suggesting that meeting for it.
 * @param {Note} note
 */
export function separateMeeting(note) {
  const id = note.meeting;
  delete note.meeting;
  delete note.summary;
  delete note.summaryMark;
  delete note.transcript;
  if (id) note.notMeeting = [...new Set([...(note.notMeeting ?? []), id])];
}

/**
 * "Not this one": the meeting is never suggested for this note again.
 * @param {Note} note @param {string} meetingId
 */
export function turnDown(note, meetingId) {
  note.notMeeting = [...new Set([...(note.notMeeting ?? []), meetingId])];
}

/**
 * The user's note for a meeting opened on its own: a draft (nothing is saved until something is
 * written or set), already joined, with the meeting's title and field values.
 * @param {Data} data @param {Meeting} meeting @param {Note} file
 * @returns {Note}
 */
export function startMeetingNote(data, meeting, file) {
  const note = addNote(data, { title: meeting.title || file.title, values: structuredClone(file.values ?? {}) });
  note.meeting = meeting.id;
  note.draft = true;
  addYogurtNotes(note, meeting);
  return note;
}

/** The heading the notes typed in Yogurt had at the end of the Summary tab (2026-12-22, a few hours). */
const OLD_YOGURT_NOTES = '## Notes typed in Yogurt';

/**
 * The Summary tab's text: the user's own summary if given, else Yogurt's. The notes typed in Yogurt
 * show in My notes instead. A copy saved while they still showed at the end of the summary has them
 * taken off again (only when they match the meeting's, so nothing the user wrote is lost).
 * @param {Meeting} meeting @param {string | null} [own]
 */
export function summaryText(meeting, own = null) {
  if (own === null) return meeting.summary;
  const tail = `${OLD_YOGURT_NOTES}\n\n${meeting.yogurtNotes}`.trim();
  const text = own.replace(/\s+$/, '');
  return meeting.yogurtNotes && text.endsWith(tail) ? text.slice(0, -tail.length).replace(/\s+$/, '') : own;
}

/** Who writes the AI summary's mark (`summary-by:`). */
export const AI_SUMMARY_BY = 'tudu-mcp';
/** What the Summary tab says above a summary written that way. */
export const AI_SUMMARY_LABEL = 'AI generated summary by TuDú MCP';

/**
 * A short fingerprint of a transcript, for the AI summary's mark: the summary is of this text.
 * FNV-1a over the text with its line ends and surrounding blank space evened out.
 * @param {string} text
 */
export function transcriptHash(text) {
  let hash = 0x811c9dc5;
  for (const char of text.replace(/\r\n?/g, '\n').trim()) hash = Math.imul(hash ^ /** @type {number} */ (char.codePointAt(0)), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/**
 * Whether a meeting's transcript is waiting for an AI summary: it has one, and the note has no
 * mark for this transcript (none yet, or the transcript changed since).
 * @param {Note} note the user's note (or Yogurt's file when nobody joined it) @param {string} transcript the one shown
 * @returns {'new' | 'changed' | null}
 */
export function summaryWanted(note, transcript) {
  if (!transcript.trim()) return null;
  const mark = note.summaryMark;
  if (!mark) return 'new';
  return mark.of === transcriptHash(transcript) ? null : 'changed';
}

/**
 * What a note can have its own copy of: its meeting's summary or transcript (each a note key
 * pointing to a file in notes/attachments/).
 * @typedef {'summary' | 'transcript'} OwnKind
 */
export const OWN_KINDS = /** @type {const} */ (['summary', 'transcript']);

/**
 * The file name, in notes/attachments/, of a note's own copy of its meeting's summary or transcript:
 * the one it already has (edits replace it), else "<note>-summary.md" or "<note>-transcript.md",
 * numbered past the names in `taken`.
 * @param {Note} note @param {OwnKind} kind @param {Set<string>} taken
 */
export function ownCopyName(note, kind, taken) {
  const own = /^attachments\/([^/]+)$/.exec(note[kind] ?? '')?.[1];
  if (own) return own;
  const base = `${slug(note.file ?? note.title)}-${kind}`;
  let name = `${base}.md`;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}.md`;
  return name;
}

/**
 * The text search looks in for a meeting: its summary, notes typed in Yogurt and transcript.
 * `own`: the user's copies (an edited summary; an edited or pasted transcript), used instead of
 * Yogurt's. The notes typed in Yogurt are always searched.
 * @param {Meeting} meeting @param {{ summary?: string | null, transcript?: string | null }} [own]
 */
export function meetingSearchText(meeting, own = {}) {
  return [meeting.title, meeting.attendees.join(' '), own.summary ?? meeting.summary, meeting.yogurtNotes, own.transcript ?? meeting.transcript].filter(Boolean).join('\n');
}

/**
 * The first line of a meeting's summary, for the list (Markdown marks removed): the user's own
 * summary when there is one, else Yogurt's.
 * @param {Meeting} meeting @param {string | null} [own]
 */
export function summaryLine(meeting, own = null) {
  for (const raw of (own ?? meeting.summary).split('\n')) {
    const line = unescape(raw.replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '').replace(/\*\*|__|<\/?mine>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')).trim();
    if (line && !/^#{1,6}\s/.test(raw.trim())) return line;
  }
  return '';
}

// ---- Pasted transcripts -------------------------------------------------------

/** True for WebVTT (Zoom's .vtt) or SubRip (.srt) text. @param {string} text */
export function isCaptionFile(text) {
  return /^﻿?WEBVTT/.test(text.trimStart()) || /^\s*(\d+\s*\n)?\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d/m.test(text);
}

/** "00:01:02.500" → "01:02"; past an hour "1:01:02". @param {string} stamp */
function clock(stamp) {
  const [h, m, s] = stamp.split(/[.,]/)[0].split(':').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Characters that would turn into formatting, escaped so the text reads as written. @param {string} text */
const escapeMd = (text) => text.replace(/([\\`*_[\]<>])/g, '\\$1');

/**
 * Turns WebVTT or SubRip captions into readable turns, the way Yogurt writes transcripts: a
 * "**Name** (mm:ss)" line, then what they said, with one person's consecutive lines together.
 * Speakers come from "Name: words" (Zoom) or <v Name> voice tags.
 * @param {string} text
 * @returns {string} Markdown
 */
export function captionsToTranscript(text) {
  const cues = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split(/\n\s*\n/);
  /** @type {{ speaker: string, time: string, words: string[] }[]} */
  const turns = [];
  for (const cue of cues) {
    const lines = cue.split('\n').map((l) => l.trim()).filter(Boolean);
    const timing = lines.findIndex((l) => /-->/.test(l));
    if (timing < 0) continue; // the WEBVTT line, NOTE and STYLE blocks
    const start = /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{3}/.exec(lines[timing])?.[0] ?? '';
    const full = start.split(':').length === 2 ? `00:${start}` : start;
    let words = lines.slice(timing + 1).join(' ');
    let speaker = '';
    const voice = /^<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(words);
    if (voice) {
      speaker = voice[1].trim();
      words = words.slice(voice[0].length);
    } else {
      const named = /^([^:]{1,60}):\s+(.*)$/.exec(words);
      if (named && !/^\d/.test(named[1])) [, speaker, words] = named;
    }
    words = words.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!words) continue;
    const last = turns.at(-1);
    if (last && last.speaker === speaker) last.words.push(words);
    else turns.push({ speaker, time: clock(full), words: [words] });
  }
  return turns
    .map((t) => `${t.speaker ? `**${escapeMd(t.speaker)}** ` : ''}(${t.time})\n\n${escapeMd(t.words.join(' '))}`)
    .join('\n\n');
}

/**
 * What a pasted transcript is saved as: captions become turns, anything else is kept as pasted.
 * @param {string} text
 */
export function pastedTranscript(text) {
  const trimmed = text.replace(/\r\n?/g, '\n').trim();
  if (!trimmed) return '';
  const turns = isCaptionFile(trimmed) ? captionsToTranscript(trimmed) : '';
  return `${turns || trimmed}\n`;
}
