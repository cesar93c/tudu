# Lean UI

Status: implemented on feat/lean-ui · 2026-12-05

## Goal

Less chrome around the tasks, with **no feature lost**. Chosen from the design exploration
(proposals C and D, with A's one-line rows):

- **No sidebar, no menu.** A slim top bar holds the Tasks | Notes tabs, search and Settings. The
  tabs hang from the bar's bottom edge like a browser's: the selected one opens onto the page, and
  the dog from the logo is its icon, hopping across when you switch (2026-12-05, chosen from eight
  switch ideas). About, which the logo used to open, is in Settings › About. Views are picked from the title ("All tasks ▾"). Everything occasional lives in **Settings**, in tabs: Fields & tags (where it
  opens), Storage & backup, MCP Connector, About. When the data isn't safe in a folder (only in this
  browser, the folder needs a click, or saving failed), a dot on Settings (amber, or red for an
  error) asks for attention and Settings opens on Storage & backup, whose tab carries the same dot.
- **One-line tasks** in the list: title, then the first line of the description (muted), then the
  fields on the right. They wrap under the title only when the window is narrow.
- **Task panel as a card:** the round checkbox completes, fields are chips under the title, "+"
  adds a field the task doesn't have yet.
- **New: theme** System / Light / Dark, in Settings' header (next to the title, on every tab).
  System by default until changed. Remembered in this browser.
- **New: Settings › MCP Connector** (named "AI assistant" until 2026-12-07): puts the local MCP
  server in the folder and shows one Terminal line that registers it, nothing to type (see
  `docs/specs/mcp.md`, "Connector in the folder").
- **New: Settings › About**: what TuDú is, the signature (open source, local, author with link to
  LinkedIn) and the keyboard shortcuts.

## Where everything goes

Every item below must still work after the change (acceptance criteria).

| Today | After |
|---|---|
| Sidebar: Tasks \| Notes switch with counts | Tabs in the top bar, same counts; ←/→ switch sides from the keyboard |
| Sidebar: All tasks / All notes, with count | Title menu ("All tasks ▾"), with counts |
| Sidebar: My views (select, count, delete with confirm, empty hint) | Title menu: same rows, delete button per view, same hint when empty |
| Sidebar: Show completed tasks (Tasks only) | Filters menu, a switch at the top (Tasks side) |
| Sidebar: Fields & tags | Settings (⚙ in the top bar), first tab |
| Sidebar: storage status, Choose/Change folder, Export, Import | Settings › Storage & backup: folder, state, Choose/Change/Reconnect, Export, Import. A dot on Settings when it needs attention; its name says the status. Banner unchanged |
| Mobile: ☰ button opens the sidebar drawer | Not needed: the top bar works at phone width |
| Header in a grey box | Plain header, same controls |
| Search, `/` focuses, Esc clears | Top bar, same shortcuts |
| Filters, Group by, List/Board, Save / Save as new / Save view / Reset | Same, next to the title |
| Quick add: input, Add button, shortcut hint, notes hint | Input; Add button appears once there's text; hints show while the input has focus |
| Suggestions, multi-line paste, `q` / `n` | Unchanged |
| Task row: drag handle, keyboard move, checkbox (importance color), title, description first line (links, click opens), fields, subtasks count toggle, delete, shortcut toggles | Same, on one line |
| Subtasks under the task, group headers (collapse, count), "+ Add task" per group, board | Unchanged |
| Panel: Complete / Mark not done | Round checkbox before the title |
| Panel: delete (confirm), close, title (Enter closes), description, links in it | Unchanged |
| Panel: fields (pick a value, + New…, multi-value add/remove, date with Today and clear, text) | Chips; each opens a menu with the same choices; "+" lists the fields not set yet |
| Panel: subtasks (done, rename, description, delete, add, done count) | Unchanged; heading only when there are subtasks |
| Panel: comments (list with date, delete, Enter posts, Shift+Enter new line, count) | Unchanged; heading only when there are comments, hint shows while typing |
| Panel: created date | Unchanged |
| Notes panel fields | Unchanged (form rows) |

## Accessibility

- Chips and menus are real buttons with names that include the field ("Project: Interno").
- Importance stays readable without color: its label stays in the row.
- Both themes keep text contrast at 4.5:1 or more.
- Focus returns to the chip after picking a value.
