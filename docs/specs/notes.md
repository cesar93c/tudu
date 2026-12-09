# Notes

Status: building · 2026-11-28

## Goal

Add a **Notes** side to TuDú, next to Tasks. Notes share the same fields and tags as tasks
(Project, Owner, Importance, custom fields), have rich formatting for people who don't know
Markdown, accept pasted screenshots, and are saved as plain Markdown files that other apps
(Obsidian, Bear, iA Writer, VS Code, transcription tools) can read and write.

In scope now (stages 1–3): notes with formatting and tags, images, turning checklist items into
tasks. Later (stage 4, not built here): importing `.txt`/`.vtt`/`.srt` transcriptions, choosing a
notes folder different from the tasks folder, cleaning up unused images, exporting notes as files.

**Context:** personal app, single user (see README "Project info"). Notes are personal data on
the user's machine only, never in the repo or sent anywhere. Failure impact: losing note text or
damaging a file another app owns. Recovery is the user's folder backups (Time Machine/iCloud).

**Decisions already made** (with the user, 2026-11-28):

- Tasks and Notes are separate sides with a switch; each side has its own views.
- One `.md` file per note with a YAML header, in `notes/` inside the chosen folder.
- Editor: Tiptap 3 + `@tiptap/markdown` (MIT), prebuilt into one file under `vendor/`.
- In a note body `# ` at line start is a heading; `#Word` is a tag; `@Word` is an owner.
- No "paste as one note" option.

## Acceptance criteria

### Sides and list

1. When the user clicks the **Notes** tab (the Tasks | Notes switch; it was in the sidebar), the main area lists notes,
   the title reads "All notes", quick add says "New note…", and "Show completed tasks" is hidden.
   Switching back restores the tasks view, filters and layout exactly as they were.
2. The notes side has its own saved views: "Save view" on the notes side creates a view that only
   appears under My views on the notes side.
3. Notes are listed pinned first, then most recently edited first. Each row shows the title, the
   first line of text, its field values as the same chips tasks use, and when it was edited.
   Sort (Notes side only) can switch to newest created first; the row then shows when it was
   created. A saved view keeps its sort.
4. Search matches note titles, body text and field values. Filters and Group by work as on tasks,
   with exactly the same fields, Deadline included.
5. Board layout shows notes as cards in columns by the grouped field; the "+ Add note" box at the
   end of a group creates a note with that group's value.
6. With no notes, the list says "No notes yet" and how to add one; with filters that match nothing,
   it says "No notes match".

### Creating and editing

7. Typing `Kickoff #ClientX @Ana` in quick add and pressing Enter creates a note titled "Kickoff"
   with Project ClientX and Owner Ana, and opens it with the cursor in the body.
7a. Clicking the empty "New note…" box (or pressing `n`) starts a note
   titled with the current date and time (`2026-11-28 14:05`), opens it at the top of the list
   and puts the cursor in the body. The title can be changed like any other.
7b. A note started that way isn't saved until something is written or set; folded while still
   empty, it is discarded without a trace (no file, no Undo).
7c. In the List layout, clicking a note expands it in place into the full editor; only one note
   is open at a time, and opening another folds the first. Esc or the fold button folds it and
   returns focus to its row. While it's open, rows keep their order (nothing jumps as it's
   edited) and it stays visible even if it no longer matches the search or filters. In the Board
   layout, a note opens in the drawer on the right instead.
8. The title is the first line of the note's text (shown large); it's still saved apart, in the
   file's header and name, so the Markdown body doesn't repeat it. The top of the open note
   shows the title (read-only) and folds the note when clicked, with Pin, Delete and Fold.
8a. Fields are folded away by default: a line under the title shows the note's values as chips,
   and "Edit fields" / "Add fields" shows every field tasks have (Deadline included). This
   browser remembers whether they're shown.
8b. Hovering or focusing "Make task" shows a tooltip explaining it; it can be hovered, and Esc
   hides it without folding the note.
8c. The open note shows a formatting toolbar and the body.
   Toolbar: Heading, Subheading, Bold, Italic, Strikethrough, Link, Bulleted list, Numbered list,
   Checklist, Quote, Image, Make task. Buttons show their on/off state for the cursor position.
9. Typing shortcuts convert as you type: `# ` heading, `## ` subheading, `- ` bullet,
   `1. ` numbered, `[] ` or `- [x] ` checkbox, `> ` quote, `**text**` bold, `*text*` italic;
   ⌘B, ⌘I and ⌘K work.
10. In the body, `#` or `@` after a space or at line start followed by a letter shows the
    project/owner list; Enter or Tab inserts a colored chip and adds that value to the note's
    fields (creating the value if new). A field that holds one value is only filled if empty:
    a mention never replaces the note's project or owner. Esc closes the list and leaves the text as typed.
    `#12`, `C#`, emails and URLs never open the list.
11. Removing a chip from the body does not remove the value from the note's fields.
12. Pin/unpin from the row or the open note; delete from the row or the open note shows "Note deleted"
    with Undo, which brings the note and its file back.
12a. Notes get more room to write than tasks: the notes side is up to 1100 px wide (tasks stay
    860 px) and the note drawer is up to 960 px wide (full screen on a phone). The text is compact,
    like Apple Notes (line height 1.35). Lines typed with Enter sit together with no gap; an empty
    line shows as an empty line; headings, lists and images keep a little space around them.
    Checklist boxes stay 24 px apart, center to center (WCAG 2.2 target spacing). (Added 2026-12-09.)
12b. Copying from a note (⌘C, or Copy › "as it looks") gives one line per line. The plain text has
    no blank line between lines; an empty line stays a single blank line; lists are marked `- `,
    `1. `, `- [ ] `; table cells are separated by tabs. The formatted version has paragraphs with
    no margin and keeps empty lines, so email and Docs don't spread it out. Copy › Markdown is
    unchanged: standard Markdown, a blank line between paragraphs. (Added 2026-12-09.)

### Images

13. Pasting or dropping an image, or choosing one with the Image button, shows it in the note at
    the cursor and leaves the cursor on a new line below it, so typing doesn't replace it.
14. With a folder connected, the image is saved as `notes/attachments/<note-name>-<n>.<ext>`
    (original bytes, never overwriting an existing file) and the note stores
    `![](attachments/<file>)`. Without a folder, the image is kept in this browser.
15. An image link that can't be loaded shows its alt text or a "missing image" placeholder; the
    link in the file is kept.

### Files and other apps

16. With a folder connected, each note is `notes/<Title>.md`, written within a second of a change:
    ```markdown
    ---
    id: 7f3a…
    title: Kickoff
    created: 2026-11-28T10:14:00.000Z
    updated: 2026-11-28T10:20:00.000Z
    pinned: false
    project: [ClientX]
    owner: Ana
    ---

    ## Decisions
    - [x] Send revised brief to @Ana
    ```
    Pick-list values are stored by label (a list for multi-value fields), dates as `YYYY-MM-DD`,
    text as text. Characters not allowed in file names are replaced; a taken name gets " 2", " 3"…
17. Renaming a note renames its file; the old file is removed only after the new one is written.
18. A `.md` file added to `notes/` by another app appears when the TuDú window regains focus.
    Without a header, its title is the file name; the file is not modified until the user edits
    the note. Header values whose key matches a field name (case-insensitive) become field values,
    creating unknown pick-list values.
19. Header keys TuDú doesn't use (e.g. `aliases`, `tags`, `duration`) are written back unchanged.
    Body content the editor doesn't support (wikilinks, footnotes, callouts, HTML, tables'
    original spacing aside) is shown read-only and written back unchanged.
20. Text typed in the editor is saved without unnecessary escaping: `file_name`, `Q&A`, emails
    and URLs are saved as typed; a paragraph that literally starts with `# ` or `1) ` stays a
    paragraph when reopened.
21. A note changed or deleted by another app while TuDú is open is reloaded or removed on focus,
    unless it is open in the panel, in which case TuDú's version wins on the next save.
22. Renaming or deleting a field value in Fields & tags updates the notes that use it (their files
    are rewritten); deleting a field removes it from notes' headers.

### Storage states and failures

23. Without a folder (or in Safari/Firefox), notes and images are kept in this browser, and
    Export/Import include note text (not images).
24. When a folder is chosen or reconnected, notes kept in the browser that are newer than (or
    missing from) the folder are written to the folder, then removed from the browser copy.
25. If a note or image can't be written, the sidebar shows "Not saved: …" with the error and the
    note stays in memory; the next change retries.
26. If the editor can't load (e.g. first visit while offline), the panel shows the note's Markdown
    in a plain text box that still saves, and says the editor couldn't load.

### Notes → tasks

27. **Make task** with the cursor in a checklist item (or a selection spanning several) creates one
    task per item, titled with the item text. `#`/`@` chips in the item set Project/Owner; the
    note's pick-list values are added too; the task description is "From note “<title>”". A toast
    says "Created N tasks" with Undo. With the cursor in a non-checklist line, that line becomes
    the task.

## Design notes

- **In memory**, notes live in `store.data.notes` next to tasks, so filters, grouping, field
  editing and option renames reuse the task code. They are **not** written to `todos.json` or the
  task copy in localStorage.
- **Writes** are by comparison: after each change the store serializes every note and writes only
  files whose text differs from what was last written or read. Loading a file records its
  serialized form, so opening TuDú never rewrites files another app made.
- **Frontmatter** is handled by a small dependency-free reader/writer (`src/frontmatter.js`) that
  understands the subset TuDú writes (scalars, `[a, b]` lists, `- a` lists) and keeps every other
  key's lines verbatim.
- **Editor bundle:** `editor/index.js` (source) is built by `npm run build:editor` with esbuild
  into `vendor/editor.js`, committed and cached by the service worker. The app still runs with no
  build step; the bundle is loaded only when a note is opened (~506 KB, ~164 KB gzipped).
- **Local fallback:** note files in localStorage (`simple-todo:notes`), images in IndexedDB.
- **CSP** gains `blob:` in `img-src` to show images read from the folder.

## Tasks

- [x] `src/frontmatter.js` + tests: split, parse, serialize preserving unknown keys (16, 18, 19)
- [x] `src/notes.js` + tests: note from/to file, file names, attachment names, add/remove/pin,
      sort; model ops (option/field removal, multiple) cover notes (3, 16–19, 22)
- [x] `src/query.js`: build groups and count over any items; search note bodies; fields per side (4, 5)
- [x] `src/storage.js`: notes folder read/write/delete, attachments, local fallback, IndexedDB v2 (14, 16, 23)
- [x] `src/store.js`: load/persist/migrate/rescan notes, keep notes out of todos.json (16–18, 21, 23–25)
- [x] `editor/index.js` + `scripts/build-editor.js` → `vendor/editor.js` (8–11, 13, 19, 20)
- [x] `src/ui/note-list.js`, `src/ui/note-panel.js`; sidebar switch; quick add for notes; views per side (1–8, 12, 26, 27)
- [x] `index.html` (dialog, CSP), `styles.css`, `sw.js`, `scripts/check.js`, deploy workflow, README

## Verification

- `npm run check` → syntax, service-worker list (incl. `vendor/editor.js`) and unit tests pass.
- Browser run (Chrome, real app via `npm start`, folder backed by a test directory) covering
  1, 7, 9–14, 16–18, 20, 27: create a note with tags, format it, paste an image, edit the file
  externally and refocus, make tasks from a checklist; inspect the written `.md` files.
- Round-trip of sample notes from Obsidian and a transcript → unchanged except table spacing (19, 20).
- Accessibility: keyboard-only pass of the switch, list, panel, toolbar and tag suggestions;
  visible focus; labels on icon buttons; contrast of chips and raw blocks in light and dark.
  Screen reader (VoiceOver) check is manual and still to do.
- Independent review of the diff before pushing (this repo deploys `main` to a public site).

**Results (2026-11-28):** `npm run check` passes (87 unit tests, including store tests against an
in-memory folder that ignores case like macOS). A Playwright run of the real app in Chrome, with the
folder backed by the browser's private file system, passes 25/25 steps covering criteria 1, 3, 4,
7–10, 12, 13, 16–19, 21, 27, "todos.json has no notes", reload, and keyboard focus after closing,
pinning, deleting (⌘Z undo) and switching sides. Dark mode, board and 390 px width checked by screenshot.

**Results (2026-12-09, 12a–12b):** Playwright run of the real app in Chrome. The notes side is
1100 px at a 1440 px window; the board drawer is 960 px, and 390 px on a phone with no sideways
scroll. Consecutive lines have no gap; lines and list items are 20 px tall, checkboxes 24 px apart. Copying a note with lines, an empty line, nested/numbered/
check lists, a quote, a table and a line break gives the plain text described in 12b. ⌘C then ⌘V
in the editor brings back the same paragraphs, the empty one included.

**Independent review (2026-11-28):** a fresh-context code review and accessibility review were run.
Fixed from the code review: copies of a note file (same id) deleting each other; a case-only rename
deleting the file on macOS; new names taking files on disk or freed by a pending delete; parallel
images sharing a name; header values TuDú can't read being dropped; stale note objects after a
folder load or import; an open note's external edit being ignored afterwards; changing folders
copying notes without images; image name clashes on migration; H4–H6 and inline HTML from
Obsidian; ⌘-click only opens http(s)/mailto links. Fixed from the accessibility review: focus
returned after re-renders, closing, pinning and deleting; link and "Create" text contrast in light
mode; visible focus on the note text and title; arrow-key toolbar (one Tab stop); visible active
suggestion; images get the file name as alt text; Undo toast pauses on hover/focus and ⌘Z undoes;
pin buttons keep one name with aria-pressed; no aria-expanded on the textbox.

**Still to do:** VoiceOver pass (suggestion announcements, checkboxes inside the editor, live-region
noise from the list re-rendering while typing); Safari/Firefox (browser-storage mode); a real folder
picked through the system dialog; zoom at 200/400 %; forced colors. A way to edit an image's
description. The single-key shortcuts `t`, `n` and `/` predate this feature (WCAG 2.1.4 is open
for the whole app).

**Known limits:** a space at the edge of inline code moves outside it on save (`` `# ` `` → `` `#` ``);
the editor bundle is ~540 KB (loaded only when a note opens); the note list has no drag to reorder.
