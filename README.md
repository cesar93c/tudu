# TuDú

A simple, friendly to-do app that runs in your browser and saves your tasks and notes to **a folder on your computer**. No account, no server, no tracking.

- Tasks with descriptions and one level of subtasks
- Built-in fields: **Project**, **Deadline**, **Owner**, **Importance**, plus your own custom fields (pick-list, date or text)
- Pick-list values act as colored tags you add as you go. Any pick-list (except Importance) can allow **multiple values**, e.g. a task in two projects
- Filters (show only or hide values), search, grouping by any field, each group with its own “+ Add task”
- **Reorder groups:** drag a group's ⋮⋮ handle (in its header, or a board column's) to put the groups in the order you want, or focus it and use the arrow keys. The order belongs to the field, so it holds everywhere: tasks and notes, list and board, every view, and the field's values in menus ([spec](docs/specs/group-order.md))
- New tasks go to the top; drag and drop to reorder (live gap, auto-scroll, Esc to cancel) or use the ⋮⋮ handle with arrow keys
- **Shortcuts:** give any pick-list value an emoji or short text in Settings › Fields & tags (e.g. 🚩 or “P1” for Importance › High); search or browse every Unicode emoji there, or press ⌃⌘Space for the Mac emoji picker and it becomes a one-click toggle on every task. None are set by default
- **List** and **Board** layouts with fixed-width columns. Dragging a card between columns changes its value
- **All tasks** plus your own saved views, picked from the title (“All tasks ▾”). When you change filters, grouping or layout, “Unsaved changes” appears next to the title with Save / Reset
- Completed tasks disappear (with Undo). Turn on **Show completed tasks** in the Filters menu to see them
- **Celebrations:** completing a task plays a short random animation with the dog from the logo (it wags, tilts its head, jumps, runs across, or throws bones) and a short bark. Turn the animation or the sound off on its own in Settings › Celebrations ([spec](docs/specs/celebrations.md))
- **Notes** next to tasks (Tasks | Notes switch in the top bar), with the same fields and tags, sorting by last edit or creation date, formatting and shortcuts like Apple Notes, pasted screenshots, checklist items you can turn into tasks, and several notes open at once, each in its own window. An open note is all you see (focus mode), and its buttons fade while you type. Each note is a Markdown file other apps can open ([details](#notes))
- **Meetings recorded with [Yogurt](https://github.com/FrigadeHQ/yogurt):** when Yogurt saves its meetings to the same `notes/` folder, they show up with a 🎙 and the time. A note you wrote during the meeting is suggested for joining it; the joined note has tabs **My notes · Summary · Transcript**, all three editable (what you typed in Yogurt goes into My notes; your changes to the summary and transcript are saved as your own copy, Yogurt's file isn't touched), and you can replace Yogurt's transcript with one from Zoom, Meet or Gemini ([details](#meetings-recorded-with-yogurt), [spec](docs/specs/meetings.md))
- Light and dark mode (follows the system; change it in Settings), keyboard shortcuts, works offline, installable as an app
- **On a phone:** swipe a task right to complete it or left to delete it (both with Undo), press and hold to drag it, a **+** button to add from anywhere in the list, and menus that open as sheets from the bottom. On iPhone, add TuDú to the Home Screen so Safari keeps your data ([spec](docs/specs/mobile.md))

## Using it

Open the published app in **Chrome, Edge, Arc or Brave** and click **Choose folder** (for example `Documents/Todos`). Your tasks are saved there as `todos.json` on every change.

- **Install as an app:** in Chrome, click the install icon in the address bar (or ⋮ → *Cast, save and share* → *Install page as app*). It gets its own window and Dock icon.
- **After a browser restart** Chrome may ask you to click **Reconnect** once. Choose *Allow on every visit* to skip this.
- **Safari / Firefox** can't save to a folder. Tasks stay in the browser; use **Export / Import** in Settings › Storage & backup for backups.

### Where it works, and where it was tested

TuDú is a personal project tested by one person, mostly on one Mac. This is what is known, and what isn't.

| Platform | Expected to work | Tested |
|---|---|---|
| **Chrome on macOS** | Everything, including saving to a folder and installing as an app | **Yes.** This is where TuDú is built and used every day: by hand, and with automated browser runs (Playwright) of the real app |
| **Edge, Arc, Brave on macOS** | Everything (same engine as Chrome) | No |
| **Chrome / Edge on Windows or Linux** | Everything except the MCP connector's setup line, which uses macOS Spotlight | No |
| **Safari on macOS** | Everything except saving to a folder: data stays in the browser | No |
| **Firefox** | Everything except saving to a folder and installing as an app | No |
| **iPhone / iPad (Safari)** | The phone layout (swipe, press-and-hold, + button, bottom sheets). No folder; add it to the Home Screen so Safari keeps the data | Only the layout, at phone size with touch in Chrome on a Mac. Not on a real device |
| **Android (Chrome)** | The phone layout. Saving to a folder depends on the Android version | Only the layout, at phone size with touch in Chrome on a Mac. Not on a real device |

- **Browser versions:** TuDú uses recent web features (popovers, `:has()`, `color-mix()`), so it needs a browser updated in 2024 or later. Older ones aren't supported.
- **Accessibility:** keyboard use, visible focus and contrast in light and dark mode were checked in Chrome. VoiceOver and other screen readers, 200–400 % zoom and Windows high-contrast mode haven't been tested yet.
- **The MCP connector** was tested with Claude Code on macOS, Node.js 20+.

If something doesn't work on your device or browser, please [open an issue](../../issues).

### Quick add

Type everything in one line:

```
Call Ana #ClientX @Cesar !high ^friday
```

| Shortcut | Sets | Examples |
|---|---|---|
| `#word` | Project (created if new). Repeat for several if Project allows multiple | `#Home`, `#Client_X` → "Client X", `#Work #Home` |
| `@word` | Owner (created if new) | `@Ana` |
| `!word` | Importance | `!high` `!medium` `!low`, or `!1` `!2` `!3` |
| `^word` | Deadline | `^today` `^tomorrow` `^mon` `^2026-12-24` |

While you type a shortcut, a list of suggestions appears (your existing projects and owners, importance levels, upcoming days). Use ↑↓ and Enter/Tab to pick one, or keep typing to create a new value.

Pasting several lines (from Notes, Notion, Slack, a list…) asks whether to create one task per line; bullets, numbers and `[ ]` checkboxes are removed, and each line keeps its shortcuts.

Keyboard: `t` add a task (`n` on the Notes side) · `/` search · `↑↓` move in menus · `Esc` close · `⌘Z` undo the last delete or completion · `⌘`-click a note to open it in its own window.

### Search

Press `/` and type. Case and accents don't matter (`reunion` finds "Reunión"), and every word must appear somewhere in the task or note. Also: `"exact phrase"`, `-word` to leave out, and the quick-add shortcuts as filters: `#ClientX`, `@Ana`, `!high`, `^today`, `^friday`, `^2026-12-24`, `^overdue`, `^week` (today to 7 days ahead), `^none` (no deadline).

### Notes

Switch to **Notes** in the top bar. Each side keeps its own views, filters and layout.

- Click **New note…** (or press `n`) and start writing: the note opens right in the list, titled with the date and time until you rename it. Or type a title with shortcuts (`Kickoff #ClientX @Ana`) and press Enter. A new note left empty is discarded.
- Click a note to open it. **Focus mode** ([spec](docs/specs/focus-mode.md)): the note is all you see, in a centred column that fills the screen, with no top bar, filters, quick add or other notes. While you type, the note's own controls fade too (header, chips, toolbar, the meeting's line, "Edited…"; a meeting's tabs stay). Move the mouse, click or tap, or Tab to a control to bring them back. Esc, ✕, clicking its title at the top or clicking beside the column closes it, and the list is back where it was. `/` closes it and goes to search. A storage problem (Couldn't save, Reconnect) still shows above the note. On the Board layout the note's panel covers the window. Turn it off in **Settings › Notes**: the note then expands in place in the list (⌃ folds it) and on the Board opens in a panel on the right.
- **Open in new window** (in an open note's header, or ⌘-click / middle-click a note) puts the note in a window of its own, so several notes can be open side by side. Each window has everything the note has (fields, pin, copy, Make task, images, delete with Undo); the text fills the window, so resize the window instead of using the height bar. The list says "Open in another window" on that note, and clicking it brings the window to the front. Windows keep each other up to date as you type (titles, fields, tasks made from a note), and a note is only edited in one window at a time. Close it with ✕ or ⌘W (Esc doesn't close it). Chrome on a computer, with a folder chosen.
- With focus mode off, drag the bar under the text down to give a note more room to write (or up for less); the page scrolls along. This browser remembers each note's height; double-click the bar to go back to the default. Keyboard: focus the bar, then ↑/↓ or Page Up/Down, Home to reset.
- The title is the first line of the text. Fields are tucked away under **Edit fields** (the note's values show as chips above the text).
- **Writing works like Apple Notes** ([spec](docs/specs/apple-notes-editing.md)). The toolbar has **Aa** (text styles), Checklist, Table, Link, Image and Make task. Aa holds the paragraph styles Title, Heading, Subheading, Body and Monostyled; Bold, Italic, Underline, Strikethrough and Highlight; bulleted (•), dashed (–) and numbered lists; Block quote; indent; and Collapse section / Expand all sections, Check all / Uncheck all. It stays open while you apply styles; Esc or a click outside closes it.
- Apple's shortcuts: ⇧⌘T Title · ⇧⌘H Heading · ⇧⌘J Subheading · ⇧⌘B Body · ⇧⌘M Monostyled · ⇧⌘7 bulleted · ⇧⌘8 dashed · ⇧⌘9 numbered · ⇧⌘L checklist · ⇧⌘U check/uncheck · ⌘' quote · ⌘] / Tab indent, ⌘[ / ⇧Tab outdent · ⌃⌘↑ / ⌃⌘↓ move a list item · ⌘L divider · ⌥⌘T table (⌥⌘ + arrows add rows and columns) · ⌘B ⌘I ⌘U · ⇧⌘X strikethrough · ⇧⌘E highlight · ⌘K link (⌘-click opens it) · ⇧⌘. / ⇧⌘, bigger / smaller text, ⇧⌘0 default. In a Chrome tab, Chrome may keep some of these for itself (⇧⌘T reopens a closed tab): use Aa instead.
- Or type Markdown: `# ` Title, `## ` Heading, `### ` Subheading, `* ` bulleted list, `- ` dashed list, `1. ` numbered, `[] ` or `- [ ] ` checkbox, `> ` quote, ```` ``` ```` Monostyled, `**bold**`, `*italic*`, `==highlight==`, `---` divider.
- Hover a heading and click the chevron to its left to collapse its section (this browser remembers it; the file doesn't change). ⌘-click a checkbox to check the whole checklist, or uncheck it if it was all checked.
- How the styles are saved, so Obsidian shows the same note: Underline `<u>text</u>`, Highlight `==text==`, bulleted `* item`, dashed `- item`, Monostyled a ```` ``` ```` block.
- In the text, `#word` and `@name` (after a space) show your projects and owners; pick one to insert a colored tag and add it to the note's fields. `# ` with a space is still a heading, and `#12`, `C#` or emails are left alone. Esc keeps what you typed as plain text.
- Paste or drop a screenshot, or use the image button.
- **Make task** turns the checklist items in the selection (or the line the cursor is on) into tasks, with the note's project and other values.
- Notes are listed pinned first, then most recently edited. **Sort** (next to Group) switches to newest created first; each row then shows when it was created instead of edited. Saved views keep their sort, and `run_view` in the connector uses it.
- Notes have exactly the same fields as tasks, Deadline included.

### Meetings recorded with Yogurt

In Yogurt, turn on saving a copy of each meeting to a folder and pick TuDú's `notes/` folder. Nothing else to set up: no script, no connector.

- **Write your notes in TuDú during the meeting**, in a new note as usual. Yogurt writes its file when the recording ends; when you come back to TuDú the meeting shows up in the list with a microphone and its time.
- **Joining:** under the meeting, TuDú asks “Same meeting as “Your note”?” (a note created from 15 minutes before it started until it ended). **Join** links them: one row in the list, your note's text and fields, the meeting's title if your note still had the date as title, and the meeting's fields it lacked. **No** stops asking for that note. The same suggestion shows inside the open note (Join / Not this one), and the microphone button in a note's header joins it to any meeting by hand. Undo works for all of them.
- **Tabs** in a joined note: **My notes** (your text; what you typed in Yogurt during the meeting is added to it once, at the end, as your own text), **Summary** and **Transcript**, all three editable with the same editor (toolbar, `#`/`@`, images, Make task). ←/→ move between tabs. **Copy** copies all three together (title, then My notes, Summary and Transcript, each under its heading), formatted or as Markdown; with text selected in the tab you're on, it copies just that. Opening a meeting nobody joined yet shows My notes with only what you typed in Yogurt: what you write there becomes your note for it.
- **Editing the summary or transcript** saves your own copy next to the note's images on the first change (the line above the text says “Your summary · Yogurt’s stays as it was”); later changes in Yogurt don't overwrite it. **Use Yogurt’s summary** / **Use Yogurt’s transcript** goes back to Yogurt's, with Undo (your copy's file stays). Search, Copy and the list use your copy.
- **Replace transcript…** on the Transcript tab: paste one from Zoom, Google Meet, Gemini or anywhere else. Captions from a `.vtt` or `.srt` file are tidied into turns (speaker, time, words); anything else is kept as pasted. It's saved next to the note's images and shown instead of Yogurt's; **Use Yogurt’s transcript** goes back. Yogurt's summary was written from its own transcript and isn't redone.
- **Separate from meeting** (on the meeting's line) makes it a plain note again. Deleting a joined note from the list deletes the meeting's file too (it stays in Yogurt), with Undo; from the note's own window it deletes only your note.
- **Filters › Type:** All, Notes or Meetings. Search also finds a meeting by its summary and transcript.
- **AI summaries (with Claude):** the MCP prompt `/mcp__tudu__summarize_meetings` (or just asking, in apps that don't show MCP prompts, such as Codex) has Claude summarize every meeting whose transcript has no AI summary yet, in a fixed format (participants with confidence, TL;DR, topics, decisions, action items as `- [ ]` checklist items for Make task, open questions and risks), in the conversation's language. The summary replaces the earlier one (Yogurt's stays in its file: **Use Yogurt’s summary** brings it back) and the Summary tab says “AI generated summary by TuDú MCP”. A meeting is summarized again only if its transcript changes. Keep names and terms as you write them (e.g. R/GA) in a note titled **Glosario de reuniones**: Claude uses it for every summary. A line `Yo: YourName` in it says who "You" is in Yogurt's transcripts and puts `@YourName` on your action items (`me=YourName` on the prompt does the same for one run). A summary that isn't in the format (six `##` sections) is refused, and action items not written as `- [ ] Action — Owner — Due date (mm:ss)` are pointed out in the change to confirm. Each summary is confirmed before it's written ([spec](docs/specs/meeting-summaries.md)).
- TuDú never changes Yogurt's file: Yogurt rewrites it when the meeting changes there (a renamed speaker, a new summary), and TuDú shows the new version (unless you have your own copy of that part).

## Using TuDú from an AI assistant (MCP server)

TuDú comes with a local [MCP](https://modelcontextprotocol.io) connector: any AI app that supports MCP (Claude Code, Claude Desktop, Cursor, VS Code…) can read and change your tasks, notes and fields, working directly on the files in your folder. Nothing leaves your Mac except what you ask the assistant about, which goes to its AI model like anything else you share in a chat. The examples below use Claude Code.

**Set up** (needs [Node.js](https://nodejs.org/en/download) 20 or later, and your tasks saved to a folder): open **Settings › MCP Connector**. TuDú puts the connector, `tudu-mcp.mjs`, in your TuDú folder (next to `todos.json`) and shows one line to copy into Terminal:

- **Claude Code:** the line registers it (`claude mcp add tudu -s user …`, replacing an earlier `tudu`). Restart Claude Code.
- **Other apps:** the line prints the `mcpServers` entry with your folder's full path, to add to the app's MCP settings. Restart the app.

There is nothing to type: the connector works on the folder it's in, and the line finds it with Spotlight (the newest one, if several folders have the same name). If Spotlight can't find it (a folder it doesn't index), type `node `, drag `tudu-mcp.mjs` from your folder into Terminal, add ` setup claude` (or ` setup json`) and press Return. TuDú replaces the file when a new version of the app has a newer connector, so it always matches the app; keep it in the folder.

From this repository you can also run the source directly: `claude mcp add tudu -s user -e TUDU_DIR="$HOME/Documents/Todos" -- node "$PWD/mcp/server.js"`.

Then ask Claude things like "what's overdue?", "find my notes about the ClientX budget", "add a task to call Ana on Friday #ClientX", or use the prompts `/mcp__tudu__suggest_tags` (fill in missing projects or owners) `/mcp__tudu__capture` (turn an email or meeting from another connector into tasks or a note) and `/mcp__tudu__summarize_meetings` (write the AI summary of meetings recorded with Yogurt: see below).

| Tools | What they do |
|---|---|
| `list_tasks`, `list_fields`, `run_view` | Read tasks (filters, search, details by id), fields and their values, your saved views |
| `search_notes`, `get_notes` | Find notes (titles, fields and short snippets only), then read up to 5 at a time, whole or only the matching sections. A meeting recorded with Yogurt is one note: your notes plus its summary and transcript (your edited copies when you have them); the transcript is read only when asked for |
| `quick_add`, `update_task`, `complete_task`, `add_subtask`, `add_comment` | Prepare task changes |
| `list_meetings_to_summarize`, `set_meeting_summary` | Meetings whose transcript has no AI summary yet (or changed since), and writing one, marked "AI generated summary by TuDú MCP" (used by `summarize_meetings`). The list also returns the summary format, so it works in apps that don't show MCP prompts |
| `create_note`, `append_to_note`, `update_note`, `note_to_tasks` | Prepare note changes (`update_note` replaces one exact passage). For a meeting, `part` picks your notes, its summary or its transcript; changes to the summary or transcript are saved as your own copy, and Yogurt's file is never written |
| `add_field` | Prepare a new field (pick-list, date or text) |
| `apply_changes` | Write prepared changes, after you confirm |

**Nothing is written without your confirmation.** The write tools only prepare a change and show a summary (before → after). `apply_changes` then asks you in a dialog with every summary; only *Accept* writes. Claude is also told to ask which notes to read (and how many tokens they are) before reading them.

If your client can't show that dialog, the server refuses to write. You can instead start it with `TUDU_CONFIRM=client` (put `TUDU_CONFIRM=client ` in front of `node` in the Terminal line from Settings, and run it again) and make Claude Code always ask before `apply_changes`, in `~/.claude/settings.json`:

```json
{ "permissions": { "ask": ["mcp__tudu__apply_changes"] } }
```

That is weaker: modes that skip permission prompts skip this one too.

**With TuDú open:** TuDú saves when its window loses focus and reloads changed files when it gets focus back, so changes from Claude show up when you return. If both change the same file at once, nothing is lost: TuDú keeps the other version in `.tudu-backups/` and tells you.

**Backups:** before every change it applies, the server copies the files it's about to change (and `todos.json`) to `.tudu-backups/<date and time>/` in your folder. Backups older than 7 days, and all but the latest 20, are deleted automatically. To undo a change, quit TuDú (or switch away from it), copy the files from a backup folder back to the same places, and return to TuDú.

Spec: [docs/specs/mcp.md](docs/specs/mcp.md).

## Where your data lives

| Place | What |
|---|---|
| `todos.json` in your chosen folder | Tasks, fields (with the order of their groups) and views. Plain JSON, so it works with Time Machine and iCloud Drive |
| `notes/*.md` in your chosen folder | One Markdown file per note; images and your meeting summaries and transcripts (edited or pasted) in `notes/attachments/`. Meeting files Yogurt writes live here too (TuDú reads them, never changes them) |
| `.tudu-backups/` in your chosen folder | Copies of files from before the MCP server changed them, or from a conflict between TuDú and another app. Pruned automatically (7 days, at most 20) |
| Browser storage (`localStorage`, IndexedDB) | A safety copy of tasks, updated instantly. Without a folder (and in Safari/Firefox), also your notes and their images |

When both exist, the one changed most recently wins. A multiple-value field stores a list of ids (`"project": ["…", "…"]`); other fields store a single string. **No task data is ever sent anywhere or stored in this repository.** `.gitignore` blocks `todos*.json` as an extra guard.

Avoid editing tasks in two browser windows at the same time: the last save wins.

**Note files** work with Obsidian, Bear, iA Writer, VS Code and other Markdown apps. The header holds the note's fields by label, and keys TuDú doesn't use are left as they were:

```markdown
---
id: 7f3a…
title: Kickoff
created: 2026-11-28T10:14:00.000Z
updated: 2026-11-28T10:20:00.000Z
pinned: false
project: ClientX          # a list, [ClientX, Home], when the field allows several
owner: Ana
meeting: 4f1c…            # joined to the Yogurt meeting with this yogurt-id (optional)
summary: attachments/kickoff-summary.md         # your edited (or AI) summary, shown instead of Yogurt's (optional)
summary-by: tudu-mcp      # the summary is an AI summary (summary-of: the transcript it summarizes; summary-at: when)
transcript: attachments/kickoff-transcript.md   # your edited or pasted transcript, likewise (optional)
yogurt-notes-added: mtg-1   # what you typed in Yogurt was added to this note once (not added again)
not-meeting: [9b2e…]      # meetings you said No to for this note (optional)
---

## Decisions
- [ ] Send revised brief to @Ana
![](attachments/kickoff-1.png)
```

A `.md` file another app puts in `notes/` (with or without a header) shows up when you come back to the TuDú window, and isn't changed until you edit it. Syntax the editor doesn't support (`[[wikilinks]]`, footnotes, callouts, HTML) is shown greyed out and saved back exactly as written. Export includes note text, not images. Spec: [docs/specs/notes.md](docs/specs/notes.md).

## Development

Requirements: Node.js 20+ (only for the dev server and tests; the app itself has **no runtime dependencies** and no build step).

The note editor is [Tiptap](https://tiptap.dev) (MIT), prebuilt into `vendor/editor.js` and committed, so the app runs as-is. Only rebuild it after changing `editor/index.js` or updating its packages:

```bash
npm install            # dev dependencies (Tiptap, esbuild), 3-day release cooldown in .npmrc
npm run build:editor   # editor/index.js → vendor/editor.js (fails on a non-permissive license)
npm run build:mcp      # mcp/ (+ the src/ modules it uses) → vendor/tudu-mcp.mjs, after changing any of them
```

```bash
npm start        # http://localhost:8080
npm test         # unit tests (node:test)
npm run check    # syntax check + service-worker file list + MCP connector up to date + tests
```

The service worker (offline cache) is only registered on the deployed site, not on `localhost`, so you always see fresh code while developing.

### Structure

```
index.html            App shell
styles.css            All styles; light/dark tokens at the top
sw.js                 Offline cache (bump CACHE when shipping big changes)
src/
  model.js            Data shape + operations (tasks, subtasks, fields, views)
  query.js            Filtering, sorting, grouping (pure)
  dates.js            Date helpers and deadline buckets (pure)
  quickadd.js         Quick-add parser (pure)
  search.js           Search: accents, phrases, exclusions, #@!^ filters, ranking, snippets (pure; app and MCP server)
  backups.js          Backup folder names and pruning (pure; app and MCP server)
  merge.js            Merges todos.json when two TuDú windows change it at once (pure)
  windows.js          A note in its own window: address, window and lock names, messages between windows (pure)
  autocomplete.js     Shortcut suggestions (pure)
  celebrate.js        Which celebration plays when a task is completed (pure)
  paste.js            Split pasted text into task lines (pure)
  emoji-data.js       Generated Unicode emoji list (scripts/build-emoji.js)
  emoji-search.js     Emoji search by name (pure)
  focus.js            Focus mode for notes: the setting, which keys count as writing (pure)
  notes.js            Notes as Markdown files: read/write, file and image names (pure)
  meetings.js         Meetings recorded by Yogurt: reading its files, suggesting and joining notes, pasted transcripts and captions (pure)
  frontmatter.js      YAML header of note files, keeping other apps' keys (pure)
  storage.js          Folder (File System Access API), localStorage, IndexedDB, export/import
  store.js            State, change notifications, debounced saving; notes saved file by file; reloads and conflict backups when other apps change the files; merges with other TuDú windows
  connector.js        Puts the MCP connector in the folder and keeps it current; the Terminal setup line
  app.js              Wiring, keyboard shortcuts
  ui/                 Rendering (drag.js: pointer-based drag to reorder, with press-and-hold on touch; group-drag.js: drag a group or column to reorder groups; swipe.js: swipe a task to complete or delete it): top bar (appbar.js), theme, settings (settings-*.js: fields & tags, storage, MCP connector, notes, celebrations, about), toolbar/filters, quick add, task list/board, task panel, note list, note panel, meetings in notes (meeting.js: suggestions, tabs, editing Summary and Transcript, Replace transcript), note windows (note-window.js: opening them, which notes have one, keeping windows in step), focus mode (focus-mode.js: only the open note on screen, its controls fading while you type), celebrations (celebrate.js: the dog)
mcp/                  Local MCP server (Node, no dependencies), built into vendor/tudu-mcp.mjs
  server.js           MCP over stdio (JSON-RPC), confirmation dialog, apply
  setup.js            `setup claude|json`: register with Claude Code, or print the JSON entry
  tools.js            Tool and prompt definitions, server instructions
  read.js             Read tools (pure)
  changes.js          Write tools: prepare a summary, run on confirm (pure)
  summary-format.js   Meeting AI summaries: the format, the user's name from the glossary, the check (pure)
  common.js           Fields by name, values by label (pure)
  folder.js           Reading the folder, backups, atomic writes
editor/index.js       Note editor source (Tiptap), built into vendor/editor.js
vendor/editor.js      Prebuilt editor, loaded when a note opens (generated: don't edit)
vendor/tudu-mcp.mjs   The MCP server in one file, which TuDú copies into your folder (npm run build:mcp; generated: don't edit)
docs/specs/           Feature specs
tests/                Unit tests for the pure modules, the store, and the MCP server (against a temporary folder)
```

New code that has logic belongs in a pure module with tests; `ui/` should only render and call into it.

## Deployment

Every push to `main` runs `npm run check` and deploys to **GitHub Pages** via `.github/workflows/deploy.yml`. Pull requests run the checks only.

## Project info

- **Purpose:** personal to-do list. Not a client project.
- **Audience / lifetime:** single user, ongoing personal use.
- **Owner:** Cesar Requena.
- **Data:** personal tasks, stored only on the user's machine. The public repo contains code only.
- **Variables / secrets:** none.
- **Dependencies:** none at runtime (the app and the MCP server). Dev only: Tiptap (MIT) and esbuild, to build `vendor/editor.js` and `vendor/tudu-mcp.mjs`; `.npmrc` sets a 3-day release-age cooldown.
- **Recovery:** your data is a plain JSON file. Back it up with Time Machine/iCloud, or **Export**. Changes made through the MCP server can be undone from `.tudu-backups/` (see above). To roll back the app, revert the commit on `main`; the deploy reruns.
