# Focus mode for writing notes

Status: implemented · 2026-12-22

## Goal

When a note opens, the screen is only the note: nothing else to look at while writing. While
typing, even the note's own controls fade away, and they come back when the mouse moves.

## Decisions (with the user, 2026-12-22)

- **Always on.** Every note opened from the list (or the board) opens in focus mode. A switch in
  Settings › Notes turns it off, for when the list beside the note is wanted. Remembered in this
  browser.
- **Everything else goes away completely**, no dimmed list behind: top bar (Tasks | Notes,
  search, Settings, status), view title, filters, Group, Sort, Layout, New note, the other notes,
  group headers, "+ Add note" and the floating button.
- **The note's controls go too while typing**: header (title, Pin, Copy, Fields, meeting, Open in
  new window, Delete, Close), field chips, the open fields, the formatting toolbar, the meeting's
  line or suggestion, the line above an edited summary, and "Edited …" at the bottom. They come
  back, fading in, when the mouse moves, when anything is pressed or tapped, or when focus moves
  to one of them with Tab.

## Behavior

- The note sits alone in a centred column (about 760 px), without the card's border and shadow,
  with its text a little larger (16 px instead of 15 px, still scaled by ⇧⌘. / ⇧⌘,). The writing
  area fills the screen; clicking below the text puts the cursor at the end.
- **Leaving** is as before: Esc, the close button (✕ in focus mode instead of ⌃, same action),
  clicking the title at the top, or clicking outside the column. The list comes back scrolled to
  where it was.
- **Meetings**: the tabs My notes · Summary · Transcript stay visible while typing (they're part
  of what's being written); everything else in the note fades as above.
- **Board layout**: the note's panel covers the whole window, with the same centred column.
  Clicking the empty sides closes it, as clicking beside the panel did.
- **A note in its own window** already shows only the note; there the controls fade while typing
  too (focus mode's second half), unless focus mode is off.
- **Phone width and touch**: the same. With no mouse, a tap anywhere brings the controls back.
- **Banner**: a storage problem (Couldn't save to the folder, Reconnect the folder) still shows
  above the note: focus mode never hides it. The "Keep your tasks and notes safe" folder tip is a
  suggestion, not a problem, and waits until the note closes. Toasts (Undo) still show.
- **Keyboard**: `/` (with focus outside the text) closes the note and goes to search; `t` and `n`
  work as before (they leave the note). Tab from the text reaches the header and toolbar, which
  show as soon as one of them has focus.
- What counts as typing: letters, numbers, punctuation, space, Enter, Backspace, Delete, and
  accents typed with dead keys (´ then a). Shortcuts with ⌘, Ctrl or ⌥ (⌘B, ⌘Z…) and arrow keys
  don't hide anything. Scrolling doesn't bring the controls back; moving the mouse a few pixels does.
- Reduced motion: no fades, the controls just hide and show.

## What moved (nothing removed)

| Was | In focus mode |
| --- | --- |
| Note height bar under the text | Not shown: the text fills the screen. Still there with focus mode off (Settings › Notes), and the remembered heights are kept. |
| Fold button ⌃ | ✕ "Close note (Esc)", same action |
| Top bar, view header, quick add, other notes | Back as soon as the note closes |

## Acceptance criteria

1. Clicking a note in the list shows only that note: no top bar, filters, quick add, other notes,
   group headers or floating button are visible or reachable with Tab.
2. Typing a letter in the text fades the header, chips, toolbar and footer; moving the mouse
   brings them back. Arrow keys, ⌘B and scrolling don't hide or show them.
3. Tab from the text to the toolbar or header shows the controls, with the focus ring visible.
4. Esc, ✕, the title and a click outside the column close the note; the list is back at the same
   scroll position, with the note's row focused (Esc, ✕).
5. A storage-error banner stays visible above the note.
6. Board layout: the panel is full width with the centred column; Esc and clicking the sides close it.
7. A note's own window fades its controls while typing (focus mode on); it has no list to hide.
8. With Settings › Notes › Focus mode off, notes open exactly as before (in the list, with the
   height bar), and their controls stay visible while typing.
9. Light and dark mode, phone width with touch (a tap brings the controls back), meetings' tabs
   stay visible.
