# Meetings from Yogurt

Status: built on feat/meetings · 2026-12-21

## Goal

Take meeting notes in TuDú while [Yogurt](https://github.com/FrigadeHQ/yogurt) records and
transcribes the call, and end up with **one note per meeting**: the user's own notes, Yogurt's
summary and the transcript, side by side. Optionally replace the transcript with a better one (one
copied from Zoom, or from an online transcription service) without leaving TuDú.

Yogurt is a separate, open-source app (MIT). It already saves a copy of each meeting as a Markdown
file in a folder the user picks ("Save a copy of each meeting to a folder"), and the user points it
at TuDú's `notes/` folder. TuDú already lists any `.md` file in `notes/` as a note. This feature
makes TuDú understand those files.

**Context:** personal app, single user, ongoing use. Meeting notes and transcripts are personal
data on the user's machine only. Main risks: (1) losing what the user wrote because Yogurt rewrites
its file when a meeting changes in Yogurt; (2) joining the wrong note to a meeting. Failure impact:
lost note text, or a note shown with the wrong transcript. Recovery: Undo, "Separate from meeting",
the user's folder backups, and the meeting itself, which stays in Yogurt.

**Decisions made with the user** (2026-12-21):

- No fork of Yogurt, no changes to Yogurt, no script or background program, no MCP. Everything
  happens in TuDú, from the files Yogurt already writes. Yogurt stays the official app, updating
  itself.
- TuDú can't know a meeting has started (Yogurt writes its file when the recording ends). The user
  starts a normal note during the meeting; when the meeting's file arrives, TuDú **suggests**
  joining it to the note created during the meeting, and the user confirms with one click.
- A meeting note has tabs: **My notes** (what the user writes, in TuDú) · **Summary** · **Transcript**
  (both from Yogurt).
- The transcript can be replaced by pasted text, inside TuDú. It's optional; by default the note
  shows Yogurt's.

**Other decisions** (sensible defaults, the user can change them on review):

- **TuDú never writes Yogurt's file.** Yogurt rewrites the whole file when the meeting changes in
  Yogurt, so anything TuDú put in it could be lost. Everything the user adds lives in TuDú's own
  note file, which points to the meeting with a `meeting:` header key. (Deleting a meeting note
  still deletes its files, as for any note, with Undo.)
- A note "was created during the meeting" when it was created between 15 minutes before the
  meeting started and when it ended (the start plus 3 hours if Yogurt gave no end).
- "No" on a suggestion is remembered in that note's file (`not-meeting:` header key), so it never
  comes back for that pair, on any computer.
- A pasted transcript is kept as its own file, `notes/attachments/<note>-transcript.md` (next to
  the note's images), and the note points to it with a `transcript:` header key. "Use Yogurt's
  transcript" only removes the pointer; the file stays (with Undo).
- **Editing the summary and transcript** (added 2026-12-22, decided with the user: "TuDú's own
  copy", not editing Yogurt's file): the first change saves the user's own copy the same way,
  `notes/attachments/<note>-summary.md` (header key `summary:`) or `<note>-transcript.md` (the same
  `transcript:` key a pasted one uses). From then on the tab shows the user's copy, and Yogurt
  rewriting its file doesn't change it; "Use Yogurt's summary/transcript" goes back. Search, Copy
  and the list's summary line use the user's copy. Older notes have no `summary:` key and load as
  before (no migration needed).
- Pasted WebVTT (`.vtt`, what Zoom saves) is turned into readable turns: name, time, words. Any
  other text is kept as pasted.
- Yogurt's summary is not rewritten when the transcript is replaced; the Summary tab says it was
  written from Yogurt's transcript. (Rewriting it would need Yogurt or an AI model.)
- The UI is in English like the rest of TuDú. Yogurt's files can be in any of its 32 languages:
  TuDú recognises its section names ("My notes", "Transcript", "With:") in all of them.
- The MCP connector (changed 2026-12-22, decided with the user): it shows a meeting as one note
  with its summary and transcript (the user's copies when they have them), and every change it
  makes to a meeting goes to the user's side, never to Yogurt's file (see docs/specs/mcp.md 14b,
  24b).

## How a Yogurt file looks (what TuDú reads)

```markdown
---
yogurt-id: 6c1f…
date: 2026-12-21T14:00
end: 2026-12-21T14:45
event-title: Kickoff ClientX
attendees:
  - Ana López
attendee-emails:
  - ana@example.com
folders: []
---

# Kickoff ClientX

21 de diciembre de 2026, 14:00 · Grabado con [Yogurt](https://yogurt.so)

Con: Ana López, Cesar

## Presupuesto
- …summary…

## Mis notas

…notes typed in Yogurt…

## Transcripción

**Ana López** (00:12)

Bueno, arranquemos con el presupuesto…
```

The file name is `<date> <time> <title>.md`. `date` and `end` are local times. Header keys the user
or another app adds are kept by Yogurt when it rewrites the file.

## What the user's note file looks like

```markdown
---
id: 7f3a…
title: Kickoff ClientX
created: 2026-12-21T17:02:00.000Z
updated: 2026-12-21T17:40:00.000Z
pinned: false
meeting: 6c1f…
transcript: attachments/kickoff-clientx-transcript.md
project: ClientX
---

- Ana manda el brief el viernes
- [ ] Revisar presupuesto
```

## Acceptance criteria

### Meetings in the list

1. A note file whose header has `yogurt-id` is a **meeting**. In the Notes list it shows a
   microphone icon, the meeting's title (the `# ` line, not the file name), the first line of the
   summary as its excerpt, and its time, e.g. "Dec 21, 14:00–14:45" (or "today 14:00–14:45").
2. A meeting joined to a note is not listed on its own: only the joined note is, with the
   microphone icon and the meeting's time.
3. Filters › **Type** (Notes side only) has All · Notes · Meetings. It counts as an active filter,
   "Clear all" resets it, and saved views keep it. Older views and files load unchanged (All).
4. Search finds a joined note by its own text and by the meeting's summary and transcript (the
   pasted one when there is one).

### Suggesting and joining

5. When a meeting isn't joined to a note and one or more notes were created during it (see
   decisions) and not turned down for it, the meeting's row shows "Same meeting as “<note title>”?"
   with **Join** and **No** buttons, naming the note most recently edited.
6. The suggested note, when opened, shows a bar above its text: "You created this note during
   “<meeting>” (14:00–14:45). Add its summary and transcript?" with **Join** and **Not this one**.
7. **Join** joins them: one note remains, with the user's text unchanged, the meeting's fields
   added where the note has none, and the meeting's title if the note still has its automatic
   date-and-time title. A message "Joined with “<meeting>”" offers **Undo**, which puts both back.
8. **No** / **Not this one** hides that suggestion for good (that note and that meeting). Another
   note created during the meeting, if any, is suggested next.
9. Any note that isn't a meeting can be joined later from its header's microphone button: it lists
   meetings that aren't joined yet, closest in time to the note first, and joins the one picked.
   The button only shows when the folder has at least one meeting.
10. A joined note's header shows the meeting line (icon, title, time) with **Separate from meeting**,
    which turns it back into a plain note (the meeting shows on its own again, and isn't suggested
    for that note any more), with Undo.

### The meeting note

11. A joined note, and a meeting opened on its own, show three tabs: **My notes** (selected),
    **Summary**, **Transcript**. They work as tabs from the keyboard (←/→ move, Tab goes into the
    panel), and every TuDú note feature stays in My notes: formatting toolbar, images, `#`/`@`,
    Make task, fields, pin, copy, delete with Undo, own window.
    Copy (formatted or Markdown) copies the whole meeting note: the title, then My notes, Summary
    and Transcript, each under a level-2 heading, their own headings one level down; the transcript
    is the one shown (pasted or Yogurt's). With text selected in the tab showing, only that is copied.
12. **My notes** is the user's text, edited in TuDú's editor. Opening a meeting that isn't joined
    shows My notes with only what was typed in Yogurt; the first thing written (or a field set) creates the user's note,
    already joined. Closing it without writing anything leaves no file.
    What the user typed in Yogurt's own notes during the meeting goes into My notes, as their
    text (decided with the user 2026-12-22: in their notes, plainly editable, nothing apart): once
    per meeting, at the end, when the note is joined, started for the meeting, or opened. From
    then on it's the user's text: edited or deleted, it isn't added again (`yogurt-notes-added:
    <meeting id>` in the note's header). Yogurt's file isn't changed. Undo of joining takes it out
    again. A note never opened since (only read by Claude) has it given apart, as
    `typedInYogurt`.
13. **Summary** shows Yogurt's summary (or the user's, or an AI summary: see
    meeting-summaries.md). With no summary yet it says so. A user's copy saved while the notes
    typed in Yogurt still followed the summary shows without them (only when they match).
14. **Transcript** shows the transcript, each turn with its speaker and time. It says where it
    comes from ("From Yogurt" or "Your transcript").
14b. Summary and Transcript are editable, in the same editor as My notes (toolbar, `#`/`@`, images,
    Make task, Copy). The first change saves the user's own copy as described in "Editing the
    summary and transcript" below; the cursor and focus stay where they are while it saves, and
    the line above the text changes to "Your summary · Yogurt’s stays as it was". Opening a tab
    without changing anything saves nothing. A meeting not joined yet: the first change creates the
    user's note, already joined (as writing in My notes does). A Yogurt file opened as it is
    (no note of the user's) stays read-only.
15. TuDú never changes Yogurt's file. When Yogurt rewrites it (the meeting changed in Yogurt), the
    note shows the new summary and transcript after TuDú regains focus; the user's text is intact.

### Replacing the transcript

16. Transcript › **Replace…** opens a dialog with a text box to paste into, and **Save** / Cancel.
    Saving shows the pasted text in the tab, saved as described in the decisions. Pasted WebVTT
    shows as turns ("Ana López (00:12)" and the words), without cue numbers or `-->` lines.
17. With the user's own transcript (pasted or edited), the tab offers **Use Yogurt’s transcript**,
    which goes back to it, with Undo. Replace… again overwrites the user's copy, and the tab shows
    the new text. The Summary tab likewise offers **Use Yogurt’s summary**.
18. With the user's own transcript and Yogurt's summary, the Summary tab notes "Written by Yogurt
    from its own transcript".

### Safety and compatibility

19. Without a folder (Safari, Firefox, browser storage) nothing changes: there are no Yogurt files.
    Notes without `meeting:` keys, and folders without Yogurt files, look and work exactly as before.
20. Keys TuDú adds (`meeting`, `summary`, `transcript`, `not-meeting`) are kept by other apps like any header
    key, and a note whose meeting file is gone shows as a plain note again, keeping its keys (it
    rejoins if the file comes back).
20b. Deleting a joined note deletes the meeting's file too (the toast says it stays in Yogurt).
    Undo writes both back, Yogurt's file exactly as it was. In a note's own window (which writes
    only its own note's file) delete removes only the user's note; the meeting stays in the list,
    not joined.

### Housekeeping

21. Reading Yogurt's files, finding suggestions, joining and parsing pasted transcripts live in a
    pure module (`src/meetings.js`) with tests in `tests/`. New files the app loads are in `SHELL`
    in `sw.js`. `npm run check` passes.
22. The README describes the feature (features list, Notes section, data table) and the structure
    list names the new module.
23. Checked in the real app with Playwright, with synthetic Yogurt files: suggestion, join, Undo,
    "No", separate, join from the button, tabs by keyboard, replace transcript (plain and VTT),
    back to Yogurt's, Yogurt rewriting its file while the note is open, light and dark, phone width,
    and a folder with no meetings.
