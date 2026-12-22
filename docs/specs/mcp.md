# Local MCP server

Status: built, pending manual verification · 2026-12-05 (connector in the folder: 2026-12-07)

## Goal

Let an AI assistant (Claude Code first, any MCP client that runs a local stdio server) read and
change TuDú's tasks, notes and fields, working directly on the files in the user's TuDú folder.
Reading is cheap on tokens by design; nothing is written without the user's explicit approval of
a summary of the change.

In scope: a local MCP server in `mcp/`, a deterministic search module shared with the app, two
prompts, and the app changes that let TuDú and the server edit the same folder safely.
Not in scope: deleting tasks, notes or fields from the server; semantic search or embeddings;
any hosted or remote server; reading images or attachments.

**Context:** personal app, single user (see README "Project info"). The server runs only on the
user's Mac, started by their MCP client, and touches only the folder it is given. Task and note
content goes to the AI model when the user asks for it; the user has accepted this and the README
privacy wording stays as is. Failure impact: a lost or wrong edit to tasks or notes. Recovery:
the server's own backups (below), plus Time Machine/iCloud.

**Decisions already made** (with the user, 2026-12-05):

- Read tools: `list_tasks` (also returns a single task's details), `list_fields`, `run_view`,
  `search_notes`, `get_notes`.
- Write tools: `quick_add`, `update_task`, `complete_task`, `add_subtask`, `add_comment`,
  `create_note`, `append_to_note`, `update_note`, `note_to_tasks`, `add_field`; applied only
  through `apply_changes`.
- No delete tools.
- Search is deterministic code in the server; the model only turns the request into a query
  (and adds synonyms) and then picks what to open.
- Before reading notes the assistant asks which ones, how many or from when. Tasks can be listed
  without asking.
- Every write shows a summary first and needs explicit confirmation.
- Tag suggestions for untagged tasks and notes are done by the assistant with read filters plus
  the normal write flow (no special tool), started with a prompt.
- Creating tasks and notes from other connectors (mail, calendar…) is a prompt, not server code.
- Backups before every write, pruned automatically.
- The app is fixed so that changes made by the server while TuDú is open are never lost.

## Acceptance criteria

### Setup

1. `node mcp/server.js` with `TUDU_DIR=/path/to/folder` starts a stdio MCP server. Without
   `TUDU_DIR` it serves the folder the file is in (the connector in the user's folder, 38). With a
   folder that has no `todos.json`, it exits with a message that says what to do.
2. The server never reads or writes outside `TUDU_DIR`. Paths from tool arguments (note file
   names) that would leave `TUDU_DIR/notes/` are rejected.
3. Tool inputs and outputs use names, not ids: field names ("Project"), option labels ("ClientX"),
   and `#tag @owner !importance ^deadline` where text is accepted. Matching is case- and
   accent-insensitive. Ids are returned so later calls can refer to the same task or note.

### Search (shared module)

4. `src/search.js` is a pure module with tests, used by the server and by the app's search box.
5. Matching ignores case and accents: `reunion` finds "Reunión", `Cesar` finds "César".
6. A query accepts plain words (all must match), `"exact phrases"`, `-excluded` words, and the
   quick-add shortcuts `#project`, `@owner`, `!importance`, `^deadline` as filters on those fields.
   An unknown `#tag` matches nothing (it does not create anything).
7. Results are ranked: a hit in the title scores above a hit in a field value, which scores above
   a hit in the body, description, subtasks or comments. Equal scores sort most recently edited
   (notes) or by list order (tasks) first.
8. For each result the module can return snippets: the matching line plus up to one line on each
   side, at most 3 snippets per item, each cut to about 200 characters.
9. In the app, the search box keeps working as today, plus accent-insensitive matching and the
   shortcuts from 6.

### Reading

10. `list_tasks` returns open tasks by default, in list order, each as: id, title, field values,
    deadline, number of subtasks (done/total) and number of comments. Options:
    `query` (as in 6), `fields` (filters by field name → labels), `missing` (field names that must
    be empty), `include_completed`, `completed_since` (date), `ids`, and `detail: true`, which adds
    description, subtasks and comments. `ids` with `detail` replaces a separate "get task" tool.
11. `list_fields` returns every field with its type, whether it allows several values, and its
    options (label, shortcut, how many tasks and notes use each).
12. `run_view` takes a saved view's name (tasks or notes side) and returns its items the way
    `list_tasks` / `search_notes` do, grouped as the view groups them. Unknown names return the
    list of view names.
13. `search_notes` never returns note bodies. It returns: the total number of matches, counts
    per Project and per Owner among the matches (facets), and up to `limit` results (default 10,
    max 25), each with id, title, field values, pinned, created and edited dates, snippets (8),
    and an estimated token size (characters ÷ 4). It accepts `query`, `fields`, `missing`,
    `since`/`until` (edited date), `pinned`, and `limit`. With no arguments it lists the most
    recently edited notes the same way.
14. `get_notes` takes up to 5 note ids per call (more is an error that says to ask the user).
    `mode: "full"` returns the whole note as Markdown; `mode: "sections"` with a `query` returns
    only the sections (from a heading to the next heading, or the paragraph if there are no
    headings) that match, plus the note's title and fields.
14b. Meetings recorded with Yogurt (docs/specs/meetings.md), added 2026-12-22: a meeting is one
    note, as in the app's list. A meeting joined to the user's note shows as that note; Yogurt's
    file of it isn't listed (its id, if given, stands for the user's note). A meeting nobody joined
    shows as Yogurt's file. Each has `meeting` (title, start, end, attendees, and for its summary
    and transcript their size in tokens and whether they're the user's copy or Yogurt's).
    `search_notes` also finds meetings by their summary and transcript (the user's copies when they
    have them), with snippets marked "[Summary]" / "[Transcript]". `get_notes` returns the user's
    notes (`markdown`) and `summary`; the transcript only with `parts: ["transcript"]` (it says its
    size when left out); `mode: "sections"` looks in all three and says which part each section is
    from. `run_view` lists meetings the same way.
14c. A note file with no `id` (written by another app, or Yogurt's) gets an id from its file name,
    so the id `search_notes` returns still works in the next call.
15. Tool descriptions and the server's instructions tell the assistant to ask the user which notes,
    how many, or from when before calling `get_notes`, offering the totals and token estimate from
    `search_notes`; and to read titles and snippets rather than whole notes when suggesting tags.

### Writing: prepare, confirm, apply

16. Write tools never change files. Each one validates its input against the current data and
    returns a **change** with an id and a plain-language summary: what is created, and for every
    edit the value before and after (for note text, the replaced passage and its replacement).
    New pick-list options (e.g. a new project) are listed as "new tag" in the summary.
17. `apply_changes` takes one or more change ids and asks the user to confirm through MCP
    elicitation, showing all their summaries together. Only an explicit accept writes; decline or
    cancel writes nothing and says so. Changes expire 30 minutes after they were prepared.
18. If the client does not support elicitation, `apply_changes` refuses and explains how to enable
    the fallback: `TUDU_CONFIRM=client` plus a Claude Code permission rule that always asks before
    `apply_changes`. In that mode the server relies on the client's prompt; the README says this is
    weaker (it does not hold in modes that skip permission prompts).
19. At apply time the server re-reads the files. If anything a change depends on was modified since
    it was prepared (by the app or another app), that change is not applied; the result says so and
    the assistant prepares it again.
20. Writes are atomic (write a temporary file in the same folder, then rename) and set `updatedAt`
    in `todos.json`, exactly as the app does.

### Write tools

21. `quick_add` takes one or more lines in quick-add syntax (pasted lists are split like the app's
    paste, bullets and checkboxes removed) and prepares one task per line, new tasks on top.
22. `update_task` changes a task's title, description and field values (set, add to or remove from
    a multiple-value field, or clear). `complete_task` marks one or more tasks done or not done.
    `add_subtask` adds subtasks to a task. `add_comment` adds a dated comment.
23. `create_note` takes a title, Markdown body and field values and prepares a new note file named
    as the app names them.
24. `append_to_note` adds Markdown at the end of a note. `update_note` replaces an exact passage of a
    note's text with new text (the passage must appear exactly once, else it's an error that shows
    how many times it appears), and/or changes title, field values and pinned. Header keys TuDú
    doesn't use are kept, as the app does.
24c. `list_meetings_to_summarize` and `set_meeting_summary`, and the `summarize_meetings` prompt:
    AI summaries of meetings, see docs/specs/meeting-summaries.md. The format comes with
    `list_meetings_to_summarize` too (`mcp/summary-format.js`), for clients that don't show prompts. `get_notes` returns what was
    typed in Yogurt as `typedInYogurt`, with the user's notes, while it isn't in their note yet (the
    app adds it there once; a note Claude starts for a meeting gets it too).
24b. For a meeting, `append_to_note`, `update_note` and `note_to_tasks` take `part`: "notes"
    (default), "summary" or "transcript". A change to the summary or transcript saves the user's own
    copy (notes/attachments/, the `summary:` / `transcript:` keys, as the app does), starting from
    Yogurt's text when there's no copy yet; the summary of the change says so. Yogurt's file is
    never written: a change aimed at it goes to the user's note joined to it, or starts one (joined)
    when nobody joined the meeting yet; and writing a Yogurt file is refused as a last guard.
25. `note_to_tasks` turns a note's checklist items (all, or those whose text is given) into tasks
    with the note's field values, as **Make task** does.
26. `add_field` adds a field (pick-list, date or text; multiple values allowed for a pick-list),
    optionally with its first options. A name already in use is an error.
27. Several changes from one request (e.g. tags for 12 tasks) can be applied with one confirmation.

### Backups

28. Before applying, the server copies every file it is about to change (and `todos.json`) into
    `TUDU_DIR/.tudu-backups/<timestamp>/`, keeping relative paths.
29. After each apply it deletes backups older than 7 days and, beyond that, all but the newest 20.
    It never deletes anything else.
30. The README says where backups are and how to restore one (copy the files back).

### App: editing the same folder safely

31. TuDú saves pending changes when its window loses focus, not only when it is hidden or closed.
32. TuDú remembers the modified time of `todos.json` when it reads or writes it. When the window
    regains focus and the file is newer, it loads it (updating an open task panel) and re-renders.
33. Before writing `todos.json`, TuDú checks the modified time. If the file changed since TuDú last
    read or wrote it, TuDú does not overwrite it: it loads the file, saves its own discarded version
    to `.tudu-backups/<timestamp>/todos.json`, and shows a notice saying the list was updated by
    another app and that its last change was kept in a backup.
34. The note open in the editor: if its file changed on disk and TuDú has no unsaved edits in it, the
    editor reloads it. If it has unsaved edits, TuDú's version is saved and the other version goes
    to `.tudu-backups/<timestamp>/notes/<file>` with a notice, so neither version is lost.
35. Without a folder (Safari/Firefox, or none chosen) nothing in this section changes.

### Prompts

36. `suggest_tags` (MCP prompt): find tasks and notes with no Project (or the fields the user names),
    propose values from existing options only, based on titles, snippets and similar tagged items,
    show a table of item → suggestion → reason, and apply only what the user approves.
37. `capture` (MCP prompt): turn content from another connector (an email, a calendar event, a
    message) into proposed tasks and/or a note with fields filled in, show them, and apply after
    confirmation.

### Connector in the folder (added 2026-12-07)

The first setup asked for two full paths (the browser can't see them): the TuDú folder, guessed
as `~/Documents/<name>` and saved on first view, so it went stale; and where the repository was
cloned, which people using the website don't have. Decided with the user: the folder is always
the one TuDú saves to, with nothing to edit; no folder, no MCP; the server goes in that folder.

38. `npm run build:mcp` bundles the server into `vendor/tudu-mcp.mjs` (one file, no packages,
    `.mjs` so Node reads it as a module with no `package.json` around), published with the site.
    `npm run check` fails when it wasn't rebuilt after a change to its sources.
39. **Settings › MCP Connector** (was "AI assistant"): without a folder it only says to choose one
    (with the button), or to reconnect. With one, opening it writes `tudu-mcp.mjs` to the folder,
    or rewrites it if it differs, and says so; on failure it says why, with Try again.
40. It shows the requirement (Node.js 20+, with a link to nodejs.org) and one Terminal line, for
    Claude Code or Other apps, with Copy. The line finds the connector with Spotlight (`mdfind`,
    the folder's name; the newest if several) and runs `node <it> setup claude|json`. If nothing
    is found it says to wait and retry, or to drag the file into Terminal.
41. `setup claude` runs `claude mcp remove tudu -s user` (ignoring "not found") and
    `claude mcp add tudu -s user -- node <full path>`, then says which folder is connected.
    `setup json` prints the `mcpServers` entry with the full path. Neither works without a
    `todos.json` next to the file. `TUDU_DIR` and `TUDU_CONFIRM` set for the setup are passed on.
42. On every start with the folder connected, TuDú replaces a `tudu-mcp.mjs` that differs from its
    own (never creates one), so the server matches the app's data format.

## Design notes

- `mcp/server.js` imports the app's pure modules (`model.js`, `query.js`, `quickadd.js`,
  `paste.js`, `dates.js`, `notes.js`, `frontmatter.js`, `search.js`, `backups.js`) and does its
  own file I/O with `node:fs` (`mcp/folder.js`). Logic the server adds that isn't I/O or MCP
  wiring lives in pure modules (`mcp/read.js`, `mcp/changes.js`, `mcp/common.js`) with tests in
  `tests/`. Backup naming and pruning is `src/backups.js`, shared with the app.
- No dependencies. Changed during the build (2026-12-05): `@modelcontextprotocol/sdk` brings
  ~17 packages (express, hono, jose…) meant for HTTP servers, and the local npm (11.4) doesn't
  apply the `.npmrc` cooldown. MCP over stdio is newline-delimited JSON-RPC, so `server.js`
  implements the few methods needed (initialize, ping, tools/*, prompts/*, and sending
  `elicitation/create`). `mcp/` itself is not part of the GitHub Pages artifact (the deploy copies
  named files); its bundle `vendor/tudu-mcp.mjs` is (38). The repository is public, so this
  publishes nothing new.
- Why Spotlight (40): the File System Access API gives the folder's name only. The connector
  knows its own path, so Terminal finds it and it registers itself. CI has no `npm install`, so
  `check.js` compares a hash of the bundle's inputs (written in its header) instead of rebuilding.
- Pending changes live in the server's memory only; restarting the server drops them.
- A change records the modified time of each file it reads; apply compares them (19).
- The app's conflict check (33) uses the file's modified time rather than `updatedAt`, so it also
  notices edits by iCloud sync or a restore.
- `.tudu-backups/` sits in the user's folder, not the repo. `todos*.json` is already in
  `.gitignore`.
- Elicitation: Claude Code 2.1.201 handles `elicitation/create` (checked in its binary,
  2026-12-05), so the dialog is the default. The server only relies on it when the client
  declares the `elicitation` capability; otherwise 18 applies. The dialog asks for no fields:
  Accept applies, Decline or Cancel writes nothing.

## Tasks

1. `src/search.js` + tests; use it in the app's search box (4–9).
2. App: flush on blur, reload on focus, conflict check and notices (31–35) + tests for the store.
3. Spike: confirm Claude Code supports MCP elicitation for a local stdio server.
4. Server skeleton, setup and read tools (1–3, 10–15).
5. Changes, apply with confirmation, backups (16–20, 27–30) + tests.
6. Write tools (21–26) + tests.
7. Prompts (36–37).
8. README: setup, tools, confirmation, backups, restore; `npm run check` covers `mcp/`.

## Verification

- `npm run check` passes, with new tests for search, the store's conflict handling, changes,
  and backup pruning.
- Manual, with a copy of a real folder:
  - Search for an accented word without the accent; search with `#project @owner`.
  - `search_notes` on a broad query returns totals and snippets, not bodies; `get_notes` with 6 ids
    is refused.
  - Prepare an edit, decline it: no file changes. Accept it: the change is written and a backup
    folder exists.
  - With TuDú open, apply a change from the assistant, switch back to TuDú: the change shows.
  - Edit a task in TuDú, then (without switching windows) apply a server change to the same file:
    TuDú reports the conflict on its next save and its version is in `.tudu-backups/`.
  - Edit a note in TuDú while the server appends to it: both versions survive.
  - Backups older than 7 days are removed on the next apply.
- Connector (38–42), on the deployed site with a real folder:
  - Settings › MCP Connector with no folder: only "Choose a folder first" and the button.
  - With a folder: `tudu-mcp.mjs` appears next to `todos.json`; the pane says so.
  - Paste the Claude Code line in Terminal: `claude mcp list` shows `tudu` with that path; a new
    Claude Code session lists the tools. Other apps: the printed JSON has the full path.
  - After a deploy that changes the connector, reopening TuDú updates the file in the folder.
