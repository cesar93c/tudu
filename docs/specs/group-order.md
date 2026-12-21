# Reorder groups

Status: implemented · 2026-12-21

## Goal

When tasks or notes are grouped (by Project, Owner, Importance, Deadline or a field of your own),
put the groups in the order you want, by dragging them, in the list and on the board.

## Decisions (with the user)

- **One order per field, everywhere.** Reordering the groups of a field changes that field's order
  for tasks and notes, list and board, every saved view, the connector's `run_view`, and the
  field's values in menus, Filters and Settings. Reorder once, see it everywhere. It is not part of
  a view, so it never shows "Unsaved changes".
- **Every group can move**, the "No project" (no value) group and the Deadline groups (Overdue,
  Today, Tomorrow, Next 7 days, Later, No date) included.

## Behavior

- Each group header (list) and column header (board) has a ⋮⋮ handle, shown on hover or focus
  (always on touch). Drag it to move the group; the other groups glide out of the way. Esc cancels.
- In the list, the groups fold down to their headers while one is dragged, so long groups don't get
  in the way; they open again on drop. The board's columns move sideways and it scrolls at the
  edges.
- Keyboard: on the handle, ↑/↓ (list) or ←/→ (board) move the group one place; either pair works
  in both layouts. A screen reader hears "Position 2 of 5".
- Groups hidden because they are empty (the list hides them) keep their place: a moved group lands
  right before the group it was dropped in front of (or right after the last one).
- No drag or handle when the view isn't grouped.
- A new value goes to the end of its field, before "No value" when that is last.

## Data

- Pick-list field: the order of `options` is the order of the groups. The "No value" group sits
  last unless `noneIndex` (its position among the groups, 0 = first) says otherwise.
- Date field: `groupOrder`, the bucket keys in order. Absent means the default order.
- Both are optional and absent by default, so existing folders load unchanged; `normalizeData`
  drops invalid values and fills in missing buckets.

## Acceptance criteria

1. Grouped by Project in the list, dragging "Home" above "Work" shows Home first; after a reload,
   on the board, on the Notes side and in the Project menu of a task too.
2. "No project" can be dragged to the top and stays there when a new project is added.
3. Grouped by Deadline, "No date" can be moved first; the default order comes back if moved back.
4. Keyboard: focus a group's handle, ↓ moves it one place down and keeps focus on its handle.
5. Esc during a drag puts the group back; nothing is saved.
6. A file with an invalid `groupOrder` or `noneIndex` still loads.
7. Light and dark mode, phone width with touch, list and board, tasks and notes.
