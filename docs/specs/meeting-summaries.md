# Meeting summaries by Claude (TuDú MCP)

Status: built · 2026-12-22 (format given by the user the same day; running on its own comes later)

## Goal

Let Claude write the summary of meetings recorded with Yogurt from their transcripts, through the
TuDú MCP connector, replacing the summary the meeting had. It runs on request for now. Later it
will run on its own, 2–3 times a day on the user's Mac. That automation is a separate step (see
"Later" below).

**Context:** personal app, single user. Transcripts are the user's private meeting data and stay
on their Mac. Claude reads them through the local connector. Main risks: (1) the same transcript
summarized on every run, wasting tokens; (2) a summary replaced by mistake. Failure impact: a lost
summary, or cost. Recovery: Yogurt's own summary always stays in its file ("Use Yogurt's
summary"), and the connector backs up every file it changes to `.tudu-backups/`.

**Decisions made with the user** (2026-12-22):

- Claude's summary **replaces** the earlier summary: Yogurt's, an earlier one by Claude, or one
  edited by hand. Yogurt's stays in Yogurt's file (TuDú never writes it), and "Use Yogurt's
  summary" brings it back.
- A summary written this way carries a mark, **"AI generated summary by TuDú MCP"**. Only meetings without the
  mark are summarized, so a run costs tokens only for new meetings.
- Every meeting recorded with Yogurt has a transcript and gets summarized, whether or not the user
  wrote notes during it.
- It runs on the Mac (it needs the folder). Scheduling it comes later. The work now is how it
  summarizes.
- Shape: an MCP prompt (like `suggest_tags` and `capture`) plus a tool that lists the meetings
  waiting for a summary, and a tool that writes one.

**Other decisions** (sensible defaults, the user can change them on review):

- The mark records **which transcript** was summarized (a short hash of its text). If the
  transcript changes afterwards (Yogurt rewrites it, or Replace… pastes another), the meeting
  waits for a summary again. A changed transcript counts as "no mark".
- Editing Claude's summary by hand afterwards keeps the mark. The meeting isn't summarized again
  (the edits are kept) unless its transcript changes.
- The summary is saved like an edited one: the user's own copy in `notes/attachments/`, with the
  `summary:` key in the user's note for the meeting. The mark is header keys in that note:
  `summary-by: tudu-mcp`, `summary-of: <transcript hash>`, `summary-at: <date and time>`.
- A meeting nobody wrote notes for has no note of the user's: Yogurt's file is the only file. The
  summary needs a place TuDú may write, so the user's note for that meeting is created, already
  joined, with My notes empty. The list shows nothing different: still one row per meeting.
- The Summary tab says "AI generated summary by TuDú MCP · <date>" in the line above the text, with "Use
  Yogurt's summary".
- Meetings with no transcript (or an empty one) aren't listed as waiting.
- The summary is written in the language of the transcript, unless the format below says
  otherwise.

## Summary format

Given by the user on 2026-12-22, with these additions they agreed to. The full text is the
`summarize_meetings` prompt in `mcp/tools.js`:

- Six sections in order: Participants (with High/Mid/Low confidence and a clue), TL;DR, Summary by
  topic, Decisions, Action items and next steps, Open questions and risks. Written in the
  conversation's language. Agreements, proposals and inferences are kept apart.
- Confirmed action items are checklist items, `- [ ] Action — Owner — Due date (mm:ss)`, so Make
  task turns them into tasks. Only the user's own items carry an `@Name` tag, so no new Owner
  values get created. Proposed actions are plain bullets.
- A blank or generic title ("Zoom call", a date) gets a specific one. Other titles stay.
- Yogurt's "You" is everything the user's microphone picked up: usually the user, but others in
  the same room may speak through it. The confidence rating follows the evidence, and the user's
  notes can say who was in the room.
- Relative dates become absolute dates (from the meeting's date). Decisions and action items carry
  the transcript time.
- A recording with no real content gets one line, and is marked so it isn't tried again.
- `##` for the sections, `###` per topic.
- The user's name comes from a `Yo: Name` line in the glossary note, or the prompt's `me`
  argument for one run, never from the code (the repository is public).

**One format, for every client** (2026-12-22, after a run from Codex ignored it): MCP clients
such as Codex don't show prompts to the model, so an assistant could list, read and write summaries
without ever seeing the format. The format now lives in `mcp/summary-format.js` and comes with
`list_meetings_to_summarize` (`format`, with the user's name as `me`); the prompt only gives the
steps. `set_meeting_summary` refuses a summary without exactly six `##` sections (unless it is one
line, for a recording with no content), and points out checklist items in the fifth section that
aren't `- [ ] Action — Owner — Due date (mm:ss)` without refusing them. Section headings aren't
checked by name, since they are in the conversation's language.

**Glossary:** a TuDú note of the user's, titled "Glosario de reuniones" (another title with the
`glossary` argument), one term per line. `list_meetings_to_summarize` returns it whole, and the
prompt has Claude use it for names, terms and obvious transcription errors in the summary. The
transcript isn't changed.

**Notes typed in Yogurt** now go into My notes, as the user's own text (see meetings.md item 12),
not at the end of the Summary tab. Replacing the summary leaves them where they are; Claude reads
them as part of the user's notes (or as `typedInYogurt` while the note hasn't been opened since).

## Acceptance criteria

### Connector

1. `list_meetings_to_summarize` (read) lists every meeting whose transcript has no TuDú MCP
   summary, or whose transcript changed since: id, title, date, attendees and transcript size in
   tokens. It returns no text. Meetings with an empty transcript aren't listed.
2. `set_meeting_summary` (prepare) takes a meeting id and Markdown. It prepares replacing the
   meeting's summary with it, with the mark. The change summary says whose summary it replaces
   (Yogurt's, an earlier one by TuDú MCP, or one edited by hand) and, for a meeting with no note
   of the user's, that one is created. Nothing is written until `apply_changes`.
3. After applying: the summary is the user's copy in `notes/attachments/`, the user's note has
   `summary:`, `summary-by: tudu-mcp`, `summary-of:` and `summary-at:`, Yogurt's file is
   byte-for-byte unchanged, and the meeting is no longer listed as waiting.
4. Changing the transcript (Yogurt rewriting it, or a different pasted one) lists the meeting as
   waiting again. Editing the summary by hand doesn't.
5. A prompt (`summarize_meetings`) tells Claude to: list the meetings waiting, say how many and how
   many tokens their transcripts are, read each transcript (`get_notes` with
   `parts: ["transcript"]`), write the summary in the format above, prepare `set_meeting_summary`
   for each, and apply them together.
6. Header keys TuDú adds are kept by other apps and by the app. Notes without them load as before.

11. `list_meetings_to_summarize` returns `format` (the whole format, with the user's `@Name` when
    known) and `me` (the `me` argument, else the glossary's `Yo:` line, else "Unknown"). The prompt
    passes `me` on and doesn't repeat the format.
12. `set_meeting_summary` refuses a summary with other than six `##` sections (code blocks
    excepted) or several paragraphs without them, with an error naming what it found and where the
    format is; one line without headings is accepted. Off-format action items appear as a "Check:"
    line in the change summary.

### App

7. The Summary tab of a meeting summarized this way shows "AI generated summary by TuDú MCP · <date>" and
   "Use Yogurt's summary" (with Undo). Editing it works as for any edited summary and keeps the
   mark.
8. Search, Copy and the list's summary line use the new summary (as for any user copy).

### Housekeeping

9. Logic in pure modules with tests (`src/meetings.js`, `mcp/meetings.js`). `npm run build:mcp`
   and `npm run check` pass. README (MCP tools table, Meetings section, note header example) and
   `docs/specs/mcp.md` updated.
10. Checked end to end against a synthetic folder: list, summarize (prepare + apply), listed no
    more, transcript replaced → listed again, the Summary tab label in the app.

## Later: running on its own

Not part of this step. Noted so the design allows it:

- A second connector entry (`tudu-auto`) with `TUDU_CONFIRM=client`, and `apply_changes` allowed
  only in the scheduled runs, so they write without the dialog. The user's normal `tudu`
  connector keeps asking. This is an exception to "nothing is written without confirmation"
  (AGENTS.md), to be documented then.
- Backups: the connector keeps the last 20 (7 days at most). Several automatic runs a day would
  fill those 20 and push out the backups of the user's own changes. The automatic runs should
  keep their backups apart (or keep more).
- A scheduled job on the Mac (launchd, or Claude Code's local scheduling) that runs the prompt 2–3
  times a day. The Mac must be awake.
