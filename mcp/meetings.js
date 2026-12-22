// Meetings recorded by Yogurt, as the connector shows and changes them (see docs/specs/meetings.md
// and docs/specs/mcp.md). Pure functions: no file access.
//
// As in the app, a meeting is one note: the user's note joined to it (My notes), with the meeting's
// Summary and Transcript. Those are the user's own copies when they have one (edited in TuDú, or a
// pasted transcript, in notes/attachments/), else Yogurt's. A meeting nobody joined yet shows as
// Yogurt's file, with no notes of the user's.
//
// Yogurt's file is never written: Yogurt rewrites it whenever the meeting changes. A change aimed
// at a meeting goes to the user's side instead: text to the user's note (started, already joined,
// when there's none yet), and changes to the summary or transcript to the user's own copies.

import { OWN_KINDS, meetingIndex, meetingSearchText, ownCopyName, startMeetingNote, summaryText, summaryWanted, yogurtId, yogurtNotesInNote } from '../src/meetings.js';
import { ATTACHMENTS_DIR, NOTES_DIR } from '../src/notes.js';

/** @typedef {import('../src/model.js').Data} Data */
/** @typedef {import('../src/notes.js').Note} Note */
/** @typedef {import('../src/meetings.js').Meeting} Meeting */
/**
 * The user's own copies, by the path their note gives ("attachments/x-summary.md"); null when the
 * file is missing.
 * @typedef {Record<string, string | null>} OwnTexts
 */
/** @typedef {'notes' | 'summary' | 'transcript'} Part */

export const PARTS = /** @type {const} */ (['notes', 'summary', 'transcript']);

export { OWN_KINDS };

/** A note's pointer to its own copy, if it's one the connector may read and write. @param {unknown} path */
export const isOwnPath = (path) => typeof path === 'string' && /^attachments\/[^/\\]+$/.test(path) && !path.includes('..');

/** Where a note's own copy is in the folder: "attachments/x.md" → "notes/attachments/x.md". @param {string} path */
export const ownFile = (path) => `${NOTES_DIR}/${path}`;

/**
 * The notes as the connector shows them, and each one's meeting.
 * @param {Data} data @param {OwnTexts} [own]
 */
export function meetingView(data, own = {}) {
  const index = meetingIndex(data.notes);
  /** @param {Note} note @param {import('../src/meetings.js').OwnKind} kind */
  const ownText = (note, kind) => {
    const path = note[kind];
    return !yogurtId(note) && isOwnPath(path) && typeof own[/** @type {string} */ (path)] === 'string' ? /** @type {string} */ (own[/** @type {string} */ (path)]) : null;
  };
  return {
    index,
    /** Every note once: a joined meeting as the user's note, not also as Yogurt's file. Drafts left out. */
    listed: () => index.listed().filter((n) => !n.draft),
    /**
     * A note's meeting and what it shows, or null for a plain note.
     * @param {Note} note
     */
    meetingOf(note) {
      const meeting = index.meetingOf(note);
      if (!meeting) return null;
      const summary = ownText(note, 'summary');
      const transcript = ownText(note, 'transcript');
      const shownTranscript = transcript ?? meeting.transcript;
      return {
        meeting,
        /** The user's notes: their note's text, or nothing for a meeting nobody joined yet. */
        notes: yogurtId(note) ? '' : note.body,
        /**
         * What the user typed in Yogurt's notes during the meeting, when it isn't in their notes
         * yet (the app adds it there once: see addYogurtNotes); else "".
         */
        yogurtNotes: !yogurtId(note) && yogurtNotesInNote(note, meeting) ? '' : meeting.yogurtNotes,
        summary: summaryText(meeting, summary),
        transcript: shownTranscript,
        yours: { summary: summary !== null, transcript: transcript !== null },
        /** Who wrote the summary: AI (TuDú MCP), the user (edited), or Yogurt. */
        summaryFrom: note.summaryMark && summary !== null ? 'ai' : summary !== null ? 'user' : 'yogurt',
        /** Whether it waits for an AI summary: 'new', 'changed' (the transcript changed since), or null. */
        wanted: summaryWanted(note, shownTranscript),
      };
    },
    /** The note an id stands for: Yogurt's file of a joined meeting stands for the joined note. @param {Note} note */
    resolve(note) {
      const id = yogurtId(note);
      return id && index.joined.has(id) ? /** @type {Note} */ (index.joined.get(id)) : note;
    },
    /** Sets the text search also looks in (as the app's list does; never saved). @param {Note} note */
    searchable(note) {
      const shown = this.meetingOf(note);
      if (!shown) return note;
      const text = meetingSearchText(shown.meeting, { summary: shown.yours.summary ? shown.summary : null, transcript: shown.yours.transcript ? shown.transcript : null });
      Object.defineProperty(note, 'searchText', { value: text, configurable: true, writable: true, enumerable: false });
      return note;
    },
  };
}

/**
 * The note a change to `note` goes to. A plain note or the user's note: itself. Yogurt's file: the
 * note joined to it, or a new one, joined, when nobody joined it yet (`started`).
 * @param {Data} data @param {Note} note @param {string} now
 * @returns {{ note: Note, started: boolean }}
 */
export function noteToChange(data, note, now) {
  const id = yogurtId(note);
  if (!id) return { note, started: false };
  const index = meetingIndex(data.notes);
  const joined = index.joined.get(id);
  if (joined) return { note: joined, started: false };
  const meeting = index.files.get(id)?.meeting;
  if (!meeting) return { note, started: false };
  const mine = startMeetingNote(data, meeting, note);
  delete mine.draft;
  mine.created = mine.updated = now;
  return { note: mine, started: true };
}

/**
 * Saves new text for a meeting note's summary or transcript as the user's own copy: the file it
 * already has, or a new one (named as the app names it). Returns the file to write.
 * @param {Note} note the user's note (not Yogurt's file) @param {import('../src/meetings.js').OwnKind} kind
 * @param {string} text @param {{ own: OwnTexts, attachments: Set<string> }} folder
 * @returns {{ path: string, text: string }}
 */
export function setOwnCopy(note, kind, text, folder) {
  if (yogurtId(note)) throw new Error('Yogurt’s file is never written');
  const name = ownCopyName(note, kind, folder.attachments);
  const path = `${ATTACHMENTS_DIR}/${name}`;
  folder.attachments.add(name);
  folder.own[path] = text; // a later change in the same batch starts from this text
  note[kind] = path;
  return { path: ownFile(path), text };
}
