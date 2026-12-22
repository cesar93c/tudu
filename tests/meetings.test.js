// Meetings recorded by Yogurt: reading its files, suggestions, joining, pasted transcripts.
// All data here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultData, defaultViewConfig, normalizeViewConfig, sameViewConfig } from '../src/model.js';
import { addNote, noteFromFile, noteToFile } from '../src/notes.js';
import { activeFilterCount } from '../src/query.js';
import { matchesSearch } from '../src/search.js';
import {
  captionsToTranscript, candidatesFor, isAutomaticTitle, isCaptionFile, joinMeeting, joinableMeetings, meetingIndex, meetingSearchText,
  pastedTranscript, readMeeting, separateMeeting, startMeetingNote, suggestionForNote, summaryLine, turnDown, yogurtId, yogurtNotesInNote,
  AI_SUMMARY_BY, addYogurtNotes, summaryText, summaryWanted, transcriptHash,
} from '../src/meetings.js';

/** A meeting file the way Yogurt's "save a copy to a folder" writes it (Spanish interface). */
const yogurtFile = ({ id = 'mtg-1', date = '2026-12-21T14:00', end = '2026-12-21T14:45', title = 'Kickoff ClientX' } = {}) => `---
yogurt-id: ${id}
date: ${date}
end: ${end}
event-title: ${title}
attendees:
  - Ana López
  - Cesar
attendee-emails:
  - ana@example.com
folders: []
---

# ${title}

21 de diciembre de 2026, 14:00 · Grabado con [Yogurt](https://yogurt.so)

Con: Ana López, Cesar

Grabación: [Tú](${encodeURIComponent(title)}%20-%20me.m4a) · [Los demás](x%20-%20them.m4a)

## Presupuesto

- Ana manda el brief el **viernes**
- Revisar números del Q3

## Mis notas

Llamar a contabilidad

## Transcripción

**Ana López** (00:12)

Bueno, arranquemos con el presupuesto.

**Tú** (00:20)

Dale.
`;

const fileNote = (data, text = yogurtFile(), name = '2026-12-21 1400 Kickoff ClientX.md') => noteFromFile(data, name, text, '2026-12-21T17:46:00.000Z');

/** A plain note created at a given local time. */
function plain(data, title, created) {
  const note = addNote(data, { title });
  note.created = new Date(created).toISOString();
  note.updated = note.created;
  return note;
}

test('reads a Yogurt file: title, times, people, summary, notes typed in Yogurt and transcript', () => {
  const data = createDefaultData();
  const m = readMeeting(fileNote(data));
  assert.ok(m);
  assert.equal(m.id, 'mtg-1');
  assert.equal(m.title, 'Kickoff ClientX');
  assert.equal(m.start, new Date('2026-12-21T14:00').getTime());
  assert.equal(m.end, new Date('2026-12-21T14:45').getTime());
  assert.deepEqual(m.attendees, ['Ana López', 'Cesar']);
  assert.equal(m.summary, '## Presupuesto\n\n- Ana manda el brief el **viernes**\n- Revisar números del Q3');
  assert.equal(m.yogurtNotes, 'Llamar a contabilidad');
  assert.match(m.transcript, /^\*\*Ana López\*\* \(00:12\)\n\nBueno/);
  assert.equal(summaryLine(m), 'Ana manda el brief el viernes');
  assert.equal(summaryLine(m, '## Temas\n\n- **Brief** el lunes'), 'Brief el lunes', 'the user’s own summary first');
});

test('reads Yogurt files in English, without people, recording or summary', () => {
  const data = createDefaultData();
  const text = `---\nyogurt-id: e1\ndate: 2026-12-20T09:30\n---\n\n# Standup\n\nDecember 20, 2026 at 9:30 AM\n\n## Transcript\n\n**You** (00:01)\n\nHi.\n`;
  const m = readMeeting(fileNote(data, text, '2026-12-20 0930 Standup.md'));
  assert.ok(m);
  assert.equal(m.title, 'Standup');
  assert.equal(m.end, null);
  assert.deepEqual(m.attendees, []);
  assert.equal(m.summary, '');
  assert.equal(m.yogurtNotes, '');
  assert.equal(m.transcript, '**You** (00:01)\n\nHi.');
});

test('an unknown language still finds the transcript by its turns', () => {
  const data = createDefaultData();
  const text = `---\nyogurt-id: k1\ndate: 2026-12-20T09:30\n---\n\n# 회의\n\n2026년\n\n## 요약\n\n- 결정\n\n## 기록\n\n**나** (00:01)\n\n안녕\n`;
  const m = readMeeting(fileNote(data, text, 'x.md'));
  assert.equal(m?.summary, '## 요약\n\n- 결정');
  assert.equal(m?.transcript, '**나** (00:01)\n\n안녕');
});

test('only files with yogurt-id are meetings', () => {
  const data = createDefaultData();
  const note = noteFromFile(data, 'Plan.md', '---\ntitle: Plan\n---\n\n## Transcript\n\n**A** (00:01)\n\nx\n');
  assert.equal(yogurtId(note), null);
  assert.equal(readMeeting(note), null);
});

test('notes created during a meeting are suggested, most recently edited first; drafts, joined and turned-down ones are not', () => {
  const data = createDefaultData();
  const file = fileNote(data);
  const meeting = /** @type {any} */ (readMeeting(file));
  const early = plain(data, 'Prep', '2026-12-21T13:50'); // 10 min before: counts
  const during = plain(data, 'Notas kickoff', '2026-12-21T14:05');
  during.updated = new Date('2026-12-21T14:40').toISOString();
  plain(data, 'Too early', '2026-12-21T13:30');
  plain(data, 'After', '2026-12-21T14:50');
  const draft = plain(data, 'Draft', '2026-12-21T14:10');
  draft.draft = true;
  const declined = plain(data, 'Declined', '2026-12-21T14:20');
  turnDown(declined, 'mtg-1');
  const other = plain(data, 'Other meeting', '2026-12-21T14:15');
  other.meeting = 'mtg-2';
  data.notes.push(file);
  assert.deepEqual(candidatesFor(data.notes, meeting).map((n) => n.title), ['Notas kickoff', 'Prep']);
  const index = meetingIndex(data.notes);
  assert.equal(suggestionForNote(index, data.notes, early)?.id, 'mtg-1');
  assert.equal(suggestionForNote(index, data.notes, declined), null);
});

test('a meeting without an end time counts three hours', () => {
  const data = createDefaultData();
  const file = fileNote(data, yogurtFile({ end: '' }).replace('end: \n', ''));
  const meeting = /** @type {any} */ (readMeeting(file));
  assert.equal(meeting.end, null);
  plain(data, 'Late', '2026-12-21T16:30');
  plain(data, 'Too late', '2026-12-21T17:30');
  assert.deepEqual(candidatesFor(data.notes, meeting).map((n) => n.title), ['Late']);
});

test('joining: the note keeps its text, takes the title if it was automatic, and the meeting’s fields it lacks', () => {
  const data = createDefaultData();
  const file = fileNote(data, yogurtFile().replace('folders: []', 'folders: []\nproject: ClientX\nowner: Ana'));
  data.notes.push(file);
  const note = plain(data, '2026-12-21 14:03', '2026-12-21T14:03');
  note.body = 'Mis apuntes';
  note.values.owner = 'someone';
  turnDown(note, 'mtg-1');
  joinMeeting(note, /** @type {any} */ (readMeeting(file)), file);
  assert.equal(note.meeting, 'mtg-1');
  assert.equal(note.title, 'Kickoff ClientX');
  assert.equal(note.body, `Mis apuntes\n\n${readMeeting(file)?.yogurtNotes.trim()}\n`, 'and what was typed in Yogurt is added at the end');
  assert.equal(note.notMeeting, undefined);
  assert.ok(note.values.project);
  assert.equal(note.values.owner, 'someone');

  const named = plain(data, 'My own title', '2026-12-21T14:04');
  joinMeeting(named, /** @type {any} */ (readMeeting(file)), file);
  assert.equal(named.title, 'My own title');
  assert.ok(isAutomaticTitle('2026-12-21 14:05'));
  assert.ok(!isAutomaticTitle('Kickoff'));
});

test('the index: a joined meeting is listed once, as the user’s note; a loose one on its own', () => {
  const data = createDefaultData();
  const joinedFile = fileNote(data);
  const looseFile = fileNote(data, yogurtFile({ id: 'mtg-2', title: 'Retro' }), 'Retro.md');
  const mine = plain(data, 'Kickoff', '2026-12-21T14:01');
  mine.meeting = 'mtg-1';
  const orphan = plain(data, 'Gone', '2026-12-21T10:00');
  orphan.meeting = 'deleted-meeting';
  data.notes.push(joinedFile, looseFile);
  const index = meetingIndex(data.notes);
  assert.deepEqual(index.listed().map((n) => n.title).sort(), ['Gone', 'Kickoff', 'Retro']);
  assert.equal(index.meetingOf(mine)?.title, 'Kickoff ClientX');
  assert.equal(index.fileOf(mine), joinedFile);
  assert.equal(index.meetingOf(orphan), null, 'a note whose meeting file is gone shows as a plain note');
  assert.ok(index.isLoose(looseFile));
  assert.ok(!index.isLoose(joinedFile));
  assert.deepEqual(joinableMeetings(index, mine).map((m) => m.id), ['mtg-2']);
});

test('separating turns the note back into a plain note and stops suggesting that meeting', () => {
  const data = createDefaultData();
  const note = plain(data, 'Kickoff', '2026-12-21T14:01');
  note.meeting = 'mtg-1';
  note.transcript = 'attachments/kickoff-transcript.md';
  separateMeeting(note);
  assert.equal(note.meeting, undefined);
  assert.equal(note.transcript, undefined);
  assert.deepEqual(note.notMeeting, ['mtg-1']);
});

test('opening a loose meeting starts a draft note joined to it', () => {
  const data = createDefaultData();
  const file = fileNote(data);
  const note = startMeetingNote(data, /** @type {any} */ (readMeeting(file)), file);
  assert.equal(note.meeting, 'mtg-1');
  assert.equal(note.title, 'Kickoff ClientX');
  assert.equal(note.draft, true);
  assert.equal(note.body, `${readMeeting(file)?.yogurtNotes.trim()}\n`, 'it starts with what was typed in Yogurt');
});

test('meeting, transcript and not-meeting keys round-trip through the note file, other keys kept', () => {
  const data = createDefaultData();
  const note = noteFromFile(data, 'K.md', '---\nid: n1\ntitle: K\naliases: [k]\nmeeting: mtg-1\ntranscript: attachments/k-transcript.md\nnot-meeting: [mtg-0]\n---\n\nText\n');
  assert.equal(note.meeting, 'mtg-1');
  assert.equal(note.transcript, 'attachments/k-transcript.md');
  assert.deepEqual(note.notMeeting, ['mtg-0']);
  const text = noteToFile(data, note);
  assert.match(text, /^meeting: mtg-1$/m);
  assert.match(text, /^transcript: attachments\/k-transcript\.md$/m);
  assert.match(text, /^not-meeting: \[mtg-0\]$/m);
  assert.match(text, /^aliases: \[k\]$/m);
  delete note.meeting;
  delete note.transcript;
  delete note.notMeeting;
  const plainText = noteToFile(data, note);
  assert.doesNotMatch(plainText, /meeting|transcript/);
  // A note without any of them gets none.
  const fresh = addNote(data, { title: 'Fresh' });
  assert.doesNotMatch(noteToFile(data, fresh), /meeting|transcript/);
});

test('Zoom’s .vtt captions become turns: speaker, time, words; consecutive lines joined', () => {
  const vtt = `WEBVTT

1
00:00:01.000 --> 00:00:04.000
Ana López: Hola a todos

2
00:00:04.500 --> 00:00:06.000
Ana López: arrancamos

3
00:01:05.000 --> 00:01:07.000
Cesar: Dale, *perfecto*

4
01:02:03.000 --> 01:02:05.000
<v Bob>Bye</v>
`;
  assert.ok(isCaptionFile(vtt));
  assert.equal(
    captionsToTranscript(vtt),
    '**Ana López** (00:01)\n\nHola a todos arrancamos\n\n**Cesar** (01:05)\n\nDale, \\*perfecto\\*\n\n**Bob** (1:02:03)\n\nBye',
  );
});

test('SubRip captions and plain text: captions tidied, anything else kept as pasted', () => {
  const srt = '1\n00:00:02,000 --> 00:00:03,000\nHello\n\n2\n00:00:03,500 --> 00:00:04,000\nthere\n';
  assert.ok(isCaptionFile(srt));
  assert.equal(pastedTranscript(srt), '(00:02)\n\nHello there\n');
  const gemini = '**Ana:** Hola\n**Cesar:** Dale\n';
  assert.ok(!isCaptionFile(gemini));
  assert.equal(pastedTranscript(gemini), '**Ana:** Hola\n**Cesar:** Dale\n');
  assert.equal(pastedTranscript('   \n'), '');
});

test('search finds a joined note by the meeting’s summary and transcript', () => {
  const data = createDefaultData();
  const file = fileNote(data);
  const note = plain(data, 'Kickoff', '2026-12-21T14:01');
  note.searchText = meetingSearchText(/** @type {any} */ (readMeeting(file)));
  assert.ok(matchesSearch(note, 'presupuesto', data, '2026-12-21'));
  assert.ok(matchesSearch(note, 'arranquemos', data, '2026-12-21'));
  assert.ok(!matchesSearch(note, 'nothing-like-this', data, '2026-12-21'));
  note.searchText = meetingSearchText(/** @type {any} */ (readMeeting(file)), { transcript: 'Pegada desde Zoom' });
  assert.ok(matchesSearch(note, 'zoom', data, '2026-12-21'));
  assert.ok(!matchesSearch(note, 'arranquemos', data, '2026-12-21'), 'the pasted transcript replaces Yogurt’s');
  note.searchText = meetingSearchText(/** @type {any} */ (readMeeting(file)), { summary: 'Resumen corregido' });
  assert.ok(matchesSearch(note, 'corregido', data, '2026-12-21'));
  assert.ok(!matchesSearch(note, 'viernes', data, '2026-12-21'), 'the edited summary replaces Yogurt’s');
  assert.ok(matchesSearch(note, 'contabilidad', data, '2026-12-21'), 'the notes typed in Yogurt are still searched');
  assert.ok(matchesSearch(note, 'arranquemos', data, '2026-12-21'), 'Yogurt’s transcript still searched');
});

test('the user’s own summary and transcript are kept in the note’s header, and separating drops them', () => {
  const data = createDefaultData();
  const file = fileNote(data);
  const note = plain(data, 'Kickoff', '2026-12-21T14:01');
  joinMeeting(note, /** @type {any} */ (readMeeting(file)), file);
  note.summary = 'attachments/kickoff-summary.md';
  note.transcript = 'attachments/kickoff-transcript.md';
  const text = noteToFile(data, note);
  assert.match(text, /^summary: attachments\/kickoff-summary\.md$/m);
  assert.match(text, /^transcript: attachments\/kickoff-transcript\.md$/m);
  const back = noteFromFile(data, 'Kickoff.md', text);
  assert.equal(back.summary, 'attachments/kickoff-summary.md');
  assert.equal(back.transcript, 'attachments/kickoff-transcript.md');
  assert.equal(noteFromFile(data, 'Old.md', '---\nmeeting: mtg-1\n---\n\nmine\n').summary, undefined, 'older notes load as before');
  separateMeeting(back);
  assert.equal(back.summary, undefined);
  assert.equal(back.transcript, undefined);
});

test('what was typed in Yogurt goes into the user’s note once, as their own text', () => {
  const data = createDefaultData();
  const file = fileNote(data);
  const meeting = /** @type {any} */ (readMeeting(file));
  assert.ok(meeting.yogurtNotes.trim(), 'the sample meeting has notes typed in Yogurt');
  const typed = meeting.yogurtNotes.trim();

  // Joining a note that has text: added at the end, and remembered in the header.
  const note = plain(data, 'Kickoff', '2026-12-21T14:01');
  note.body = 'Lo mío\n';
  joinMeeting(note, meeting, file);
  assert.equal(note.body, `Lo mío\n\n${typed}\n`);
  assert.ok(yogurtNotesInNote(note, meeting));
  const back = noteFromFile(data, 'Kickoff.md', noteToFile(data, note));
  assert.equal(back.yogurtNotesAdded, meeting.id);

  // Never twice: not when opened again, nor after the user deleted it.
  back.body = 'Lo mío\n';
  assert.equal(addYogurtNotes(back, meeting), false);
  assert.equal(back.body, 'Lo mío\n');

  // A note started for the meeting starts with them; Yogurt's own file never changes.
  const started = startMeetingNote(data, meeting, file);
  assert.equal(started.body, `${typed}\n`);
  const before = file.body;
  assert.equal(addYogurtNotes(file, meeting), false);
  assert.equal(file.body, before);
});

test('Filters › Type is kept by views, compared, and counted as a filter', () => {
  const config = normalizeViewConfig({ ...defaultViewConfig(), noteType: 'meetings' });
  assert.equal(config.noteType, 'meetings');
  assert.equal(normalizeViewConfig({ noteType: 'other' }).noteType, undefined);
  assert.ok(!sameViewConfig(config, defaultViewConfig()));
  assert.ok(sameViewConfig({ ...defaultViewConfig(), noteType: undefined }, defaultViewConfig()));
  assert.equal(activeFilterCount(config), 1);
  assert.equal(activeFilterCount(defaultViewConfig()), 0);
});

test('the Summary tab: Yogurt’s summary or the user’s, without the notes typed in Yogurt', () => {
  const m = /** @type {any} */ (readMeeting(fileNote(createDefaultData())));
  assert.equal(summaryText(m), m.summary);
  assert.ok(!summaryText(m).includes('contabilidad'), 'the notes typed in Yogurt show in My notes');
  assert.equal(summaryText(m, 'Mío'), 'Mío');
  // A copy saved while those notes still showed at the end of the summary loses them again…
  assert.equal(summaryText(m, '## Presupuesto\n\n- Editado\n\n## Notes typed in Yogurt\n\nLlamar a contabilidad\n'), '## Presupuesto\n\n- Editado');
  // …but only when they're exactly the meeting's.
  const changed = '## A\n\n## Notes typed in Yogurt\n\nOtra cosa';
  assert.equal(summaryText(m, changed), changed);
});

test('AI summary mark: kept in the header, tied to the transcript it summarized', () => {
  const data = createDefaultData();
  const note = plain(data, 'Kickoff', '2026-12-21T14:01');
  assert.equal(summaryWanted(note, ''), null, 'no transcript: nothing to summarize');
  assert.equal(summaryWanted(note, 'Hola'), 'new');
  note.summaryMark = { by: AI_SUMMARY_BY, of: transcriptHash('Hola\r\n'), at: '2026-12-22T15:10:00.000Z' };
  assert.equal(summaryWanted(note, 'Hola'), null, 'line ends and blank space around don’t count');
  assert.equal(summaryWanted(note, 'Hola, ¿cómo va?'), 'changed');
  const back = noteFromFile(data, 'Kickoff.md', noteToFile(data, note));
  assert.deepEqual(back.summaryMark, note.summaryMark);
  assert.match(noteToFile(data, note), /^summary-by: tudu-mcp$/m);
  separateMeeting(back);
  assert.equal(back.summaryMark, undefined);
});

