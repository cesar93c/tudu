# Mobile

Status: implemented · 2026-12-05

## Goal

TuDú should feel made for a phone, not shrunk from the desktop: everything reachable with a thumb,
nothing that needs a mouse, and no desktop wording. No feature is removed; some move (noted below).

"Phone" means a window up to 640px wide. "Touch" means a device without hover (`hover: none`),
which includes tablets and phones held sideways, whatever their width.

## Behavior

- **Task and note panels** fill the whole screen on a phone (no strip of the list beside them).
- **Touch, any width:** the row controls that a mouse reveals on hover (delete, drag handle,
  shortcut toggles, note pin and delete) are always visible, and the `/`, `t` and `n` key hints
  are hidden. Text that mentions keys says "tap" instead.
- **Touch targets** are at least 24×24px (WCAG 2.2 AA) and about 36–44px where there's room:
  checkboxes, the Tasks/Notes tabs, header controls, Save view / Reset and icon buttons.
- **Top bar at 320px:** search and Settings on one line; the Tasks/Notes tabs (the dog in the
  selected one) on a line of their own below, hanging from the bar's edge.
- **Add button:** on a phone, once the "Add a task" / "New note" box has scrolled away, a round
  **+** button appears at the bottom right. It jumps back to the box and puts the cursor in it.
- **Swipe a task (list, touch):** right marks it done (or not done), left deletes it with Undo.
  The row shows a colored background with the action's name while you swipe. Short swipes
  spring back.
- **Delete on a phone:** the trash button leaves task rows in the list (moved, not removed: swipe
  left, or the trash in the task panel). Boards and tablets keep it on the card.
- **Drag on a phone:** press and hold a task (about half a second) to pick it up, then move it.
  The ⋮⋮ handle leaves the list rows but appears when it gets keyboard focus, so its arrow-key
  moves still work. Boards keep the handle.
- **Menus** (views, filters, group, save view, field values in the panel, emoji picker) open as a
  sheet from the bottom of the screen on a phone, full width, over a dimmed page. Tapping outside
  or Esc closes them.
- **Opening a task on a touch screen** doesn't put the cursor in its title, so the keyboard
  doesn't come up just to look at a task or change a field.
- **Blank space in a panel** isn't the backdrop: tapping it doesn't close the panel (only a click
  on the dimmed page beside a desktop panel does). A tap on the dimmed page above a menu sheet
  only closes the sheet; it doesn't also reach (and focus) what's underneath.
- **New values** ("+ New owner…" in a task's field menu, "Add owner…" in Settings › Fields &
  tags) have an **Add** button next to the box, and the phone keyboard's Done key works too. In
  the task menu, a single-value field gets the new value and the menu closes; a multiple-value
  field keeps the menu open with the new value ticked, ready for another. In Settings the box is
  ready for the next value.
- **Board on a phone:** each column is most of the screen wide and the board snaps to a column as
  you swipe, with the next one peeking in. Snapping pauses while dragging a task.
- **Settings on a phone** fills the screen. The tab row fades at the edge that has more tabs. The
  storage card puts its button under the text.
- **iPhone and iPad (no folder saving):** Settings › Storage explains that Safari can clear the
  data of a site that isn't added to the Home Screen, and how to add it. TuDú also asks the
  browser to keep its storage (`navigator.storage.persist()`).
- **Undo toast** sits on one line when it fits, and above the + button on a phone.
- **Quick add:** the suggestions list opens under the shortcut hint instead of covering it, and
  the hint drops the keyboard part (↑↓, Enter) on touch.
- Heights use `dvh` where they fill the screen, so Safari's toolbar doesn't hide the bottom.

## Acceptance criteria

1. At 390×844 with touch, opening a task: the panel's left edge is at x = 0.
2. At 844×390 with touch: delete, drag handle and shortcuts are visible on rows; no `/` or `t`.
3. At 390px with touch: checkbox, switch and header controls measure at least 24×24.
4. At 320px: the settings button is on the same line as search, and the tabs on the next one.
5. At 390px, scrolling the list past the quick-add box shows the + button; tapping it focuses the
   box. The button is hidden while the box is visible and on screens wider than 640px.
6. Swiping a list row right by more than ~35% of its width completes it (Undo in the toast);
   left deletes it (Undo restores it). A vertical swipe scrolls the page and does nothing else.
7. Holding a list row still for ~0.5s on touch starts a drag; releasing drops it there.
8. At 390px, every shared menu opens anchored to the bottom edge, full width.
9. At 390px on the board, columns snap; dragging a card to the next column still auto-scrolls.
10. At 390px, Settings fills the screen; the storage button sits below its text.
11. "Task completed · Undo" is on one line at 390px.
12. Desktop (mouse, wide window) looks and behaves as before.
13. At 390px with touch: opening a task leaves the title unfocused; tapping blank space in the
    panel keeps it open; creating a value with Add sets it on the task (multiple-value fields keep
    the menu open); tapping above an open sheet closes only the sheet and focuses nothing under it.
