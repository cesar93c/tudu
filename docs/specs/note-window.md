# Note in its own window

Status: built · 2026-12-11 (approved by the user the same day, built on main)

## Goal

Let the user keep several notes open at the same time by opening a note in its own browser
window, which they can place anywhere on the screen (next to another note, next to TuDú, next to
another app). Today TuDú shows one open note at a time: opening another folds the first.

**Context:** personal app, single user. Main risk: two TuDú windows saving the same files
(`todos.json`, `notes/*.md`) and one overwriting the other's change. Failure impact: losing note
text or a task. Recovery: `.tudu-backups/` (conflict copies) and the user's folder backups.

**Decisions made with the user** (2026-12-11):

- A separate window, not several notes expanded in the list, not tabs, not columns side by side.
- A normal Chrome window (popup style, no toolbars), one per note, as many as the user wants. Not
  the always-on-top picture-in-picture window.
- The window shows only the note, with everything the open note has today; no list or top bar.
- Windows keep each other up to date as you type ("live"), and a note is edited in one window at
  a time.
- Only in Chrome on a computer with a folder chosen. Hidden on phones and in Safari/Firefox
  (browser storage), which keep working exactly as today.

**Other decisions** (sensible defaults, the user can change them on review):

- Esc does not close the note window (one stray key would close it); the ✕ button and ⌘W do.
- Reloading TuDú doesn't reopen note windows; windows that are already open stay open on their own.
- The MCP connector needs no change: it writes files, and every window already rereads files
  when it comes back to the front.
- A window opened for a note that already has one (e.g. from a second TuDú tab, which can't find
  the first tab's windows by name) brings the existing one to the front and closes itself.

**How windows stay in step** (implementation): each note window holds a Web Lock named after its
note while open, so every window knows which notes have a window and hears when one closes. After
each save a window posts "saved" on a BroadcastChannel and the others re-read the folder. A note
window writes only its own note's file. When todos.json changed under a window and the shared
localStorage record says another TuDú window wrote it, the two windows' changes are merged
(`src/merge.js`); a change by another app keeps the old rule (the file wins, a backup is kept).

## What the open note has today (must all exist in the window)

Formatting toolbar · add image / paste / drop images · `#project` and `@owner` suggestions ·
checklist items · **Make task** · Fields (show, hide, edit; chips above the text) · Pin / Unpin ·
Copy (with its formats) · Delete note (with Undo) · Close · the bar to change the note's height ·
tooltips on every icon · the window title shows the note's title.

Moves in the window: the **height bar** is not shown there because the text fills the window and
the user resizes the window instead; it stays as it is in the list. **Fold** becomes **Close
window**.

## Acceptance criteria

### Opening

1. An open note (expanded in the list, or in the Board panel) has an **Open in new window** icon
   button with a tooltip and an accessible label. Clicking it opens a new window of about
   560 × 720 px with that note, and folds or closes the note in the main window.
2. ⌘-click or middle-click on a note's title in the list also opens it in a new window, as with
   links in the browser.
3. Opening a note that already has a window brings that window to the front; it never opens a
   second one for the same note.
4. Several notes can be open, each in its own window, at the same time.
5. The window's title (in the Dock and ⌘` switcher) is the note's title, and updates when the
   title changes.

### In the window

6. The window shows the note with every control listed above, except the height bar, which the
   window size replaces. Light/dark theme matches the main window, and changes with it.
7. Keyboard-only use works: Tab reaches every control with visible focus, the cursor starts in
   the text, ⌘W or the ✕ button closes the window, and Esc does not close it.
8. If Chrome asks again for access to the folder, the window shows a clear "Allow access to your
   TuDú folder" button instead of an empty or broken note.
9. If the note is deleted (in another window, in another app or by the connector), the window says
   "This note was deleted" and offers to close; it does not recreate the file.

### Keeping windows in step

10. While the user types in a note window, the main window's list shows the new title, first
    line and fields within 2 seconds, without reloading the page.
11. In the main window, a note that is open in its own window shows "Open in another window"
    in its row instead of expanding; clicking it brings that window to the front.
12. When the note window closes, the main window shows the note as usual again, and opening it
    there shows the latest text.
13. **Make task** in a note window adds the tasks, and the main window shows them within 2
    seconds. If the main window had an unsaved task change at that moment, both changes are kept
    (no task lost, nothing sent to `.tudu-backups/`).
14. Deleting the note in its window closes the window, and the main window shows the usual
    "Undo" message, which restores the note.
15. Changing fields, projects or owners in Settings (main window) shows in open note windows
    within 2 seconds (chips, suggestions, colors).
16. Closing the main window leaves note windows working and saving.
17. A note file changed by another app while it is open in a note window behaves as it does today
    in the main window (reloaded if unchanged here; otherwise our version kept and the other
    copy in `.tudu-backups/`, with a message).

### Where it is offered

18. The **Open in new window** button and ⌘-click are only offered in Chrome on a computer with
    a folder chosen. On a phone width, with touch only, or in browser-storage mode (Safari,
    Firefox, or no folder yet) they don't appear, and the app behaves exactly as before.

### Housekeeping

19. Logic for messages between windows and who owns which note lives in a pure module with
    tests in `tests/`. Any new file the app loads is added to `SHELL` in `sw.js` and to "Collect
    site files" in the deploy workflow. `npm run check` passes.
20. The README describes the feature (Notes section and keyboard line) and the structure list
    names the new modules.
21. Checked in the real app with Playwright: two and three note windows at once, light and dark,
    keyboard only, Make task with the main window open, delete + Undo, closing the main window
    first, and Safari-mode fallback (no button).
