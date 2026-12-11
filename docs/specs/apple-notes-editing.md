# Writing like Apple Notes

Status: building · 2026-12-11

## Goal

Make writing and formatting a note feel like Apple Notes on the Mac: the same text styles, the
same keyboard shortcuts, the same list types, collapsible sections and checklist habits, while
the note stays a plain Markdown file other apps can read.

**Context:** personal app, single user. Notes are personal data on the user's machine. Failure
impact: a note that reads back differently than it was written. Every new format has a Markdown
form that Obsidian also understands, so nothing is stored only in TuDú.

**Decisions made with the user** (2026-12-11):

- The toolbar follows Apple: one **Aa** button opens the text styles; Checklist, Table, Link,
  Image and Make task stay as buttons. Nothing is removed: what moved into Aa keeps its shortcut.
- Highlight has **one color**, saved as `==text==` (Obsidian's highlight).
- Checklists get Apple's round checkboxes but **checked items stay struck through** and don't move.
- Two plain list types, like Apple: `* ` is a **bulleted** list (•) and `- ` a **dashed** list (–),
  in typing and in the file. Existing `- ` lists therefore show as dashed.

Apple's shortcut list: support.apple.com/guide/notes/keyboard-shortcuts-and-gestures-apd46c25187e/mac.

## Acceptance criteria

### Toolbar and the Aa menu

1. The open note's toolbar is: **Aa**, Checklist, Table, Link, Image, then Make task on the right.
   It stays one Tab stop with arrow keys between buttons.
2. **Aa** opens a menu (a sheet on a phone) with: the paragraph styles Title, Heading, Subheading,
   Body, Monostyled (the current one checked); Bold, Italic, Underline, Strikethrough, Highlight;
   Bulleted list, Dashed list, Numbered list, Block quote; Decrease / Increase indent;
   Collapse section / Expand all sections. Buttons show whether they're on at the cursor, and update
   while the menu is open.
3. Choosing in the menu applies to the text that was selected before it opened; the selection
   stays visible (tinted) while focus is in the menu. A selection that starts in the title line
   (⌘A) is styled from the first line of the body: the title takes no styles. The menu stays open so several styles can be
   applied; Esc or a click outside closes it and the cursor is back in the text.
4. Every item shows its shortcut. Each button that moved into Aa (Heading, Subheading, Bold,
   Italic, Strikethrough, Bulleted list, Numbered list, Quote) is still there, in the menu.

### Styles and how they're saved

5. Title = `# `, Heading = `## `, Subheading = `### ` (Obsidian's `####`–`######` count as
   Subheading), Body = a plain line (also takes the line out of a list or quote), Monostyled = a
   fenced code block. Typing `# `, `## `, `### ` or ```` ``` ```` at a line start converts as before.
6. Underline is saved as `<u>text</u>` and reads back as underline (not as greyed "from another
   app" text). Highlight is saved as `==text==` and reads back highlighted; typing `==text==`
   converts as you type. Text that literally contains `==word==` is saved escaped so it stays text.
7. Typing `* ` starts a bulleted list (•), `- ` or `+ ` a dashed list (–). The file keeps the marker
   (`* item` / `- item`); a file's `*` and `-` lists show as bulleted and dashed. Choosing the
   other list type in Aa switches the marker without leaving the list.
8. The note list's preview line shows highlighted and underlined text without `==` or `<u>`.

### Keyboard (Apple's shortcuts)

9. ⇧⌘T Title · ⇧⌘H Heading · ⇧⌘J Subheading · ⇧⌘B Body · ⇧⌘M Monostyled · ⇧⌘7 Bulleted list ·
   ⇧⌘8 Dashed list · ⇧⌘9 Numbered list · ⇧⌘L Checklist · ⇧⌘U check/uncheck the item(s) ·
   ⌘' Block quote · ⌘] / Tab indent · ⌘[ / ⇧Tab outdent · ⌃⌘↑ / ⌃⌘↓ move the list or checklist item
   up / down · ⌘L divider line · ⌥⌘T table · ⌘K link · ⌘B ⌘I ⌘U bold, italic, underline ·
   ⇧⌘X strikethrough (⇧⌘S still works) · ⇧⌘E highlight (TuDú's own: Apple has none) ·
   ⇧⌘. / ⇧⌘, bigger / smaller text, ⇧⌘0 default size.
10. Moving an item takes its nested items with it and keeps the cursor in it; at the top or bottom
    of its list it doesn't move.
11. Text size is a view setting of this browser for all notes (80–160 %), not saved in the files.

### Sections

12. Hovering a Title, Heading or Subheading shows a chevron to its left; clicking it collapses
    everything under it up to the next heading of the same or a higher level. A collapsed heading
    keeps the chevron visible, pointing right.
13. The cursor never sits in hidden text: ↑/↓ skip a collapsed section (as in Apple Notes), and a
    change that puts the cursor inside it (Enter at the end of the heading, a click in the
    section's place after it reopens) expands it. Collapsing from inside a section moves the
    cursor to its heading. Collapsing never changes the file; this browser remembers which
    sections of each note are collapsed, by heading text.
14. Aa › Collapse section toggles the section the cursor is in; Expand all sections opens all.

### Checklists

15. Checkboxes are round, 18 px, with a visible border in both themes; checked is filled with the
    accent color and a white check; checked text stays muted and struck through.
16. ⌘-click on a checkbox checks every item of that checklist (the whole list, nested items
    included), or unchecks them all if they were all checked. Aa › Check all / Uncheck all do the
    same for the checklist the cursor is in.

### Tables

17. ⌥⌘T or the Table button inserts a 2 × 2 table (first row as header). With the cursor in a table
    the Table button opens a menu instead: Add row above / below, Add column left / right, Delete
    row, Delete column, Delete table. ⌥⌘↑ ⌥⌘↓ ⌥⌘← ⌥⌘→ add a row or column there.

### Look

18. Text styles look like Apple Notes: Title 24 px bold, Heading 19 px bold, Subheading 16 px
    semibold, Monostyled in a tinted rounded box in a monospace font, block quotes with a bar on the
    left and normal text color, dashed lists with "–", highlight as a soft tint behind the text.
    Contrast stays WCAG AA in light and dark mode.

## Verification

- `npm run check` passes; unit tests for the preview line (8).
- Round trip in the real editor (Playwright, Chrome): Markdown with every style above → editor →
  Markdown gives the same text (5–7).
- Browser run of the real app: Aa menu with mouse and keyboard only, each shortcut in 9, moving
  items, collapsing sections and reopening the note, checklists with ⌘-click, tables; light and
  dark mode; phone width (menu as a sheet).

## Results (2026-12-11)

`npm run check` passes (including the preview-line test for 8). Playwright runs of the real app in
Chrome (notes kept in browser storage, synthetic notes):

- Round trip through the editor of Markdown with every style: identical, except `+ item` saved as
  `- item` (7) and a literal `\==word==` saved as `\==word\==` (reads back the same).
- Typing `## `, `* `, `- ` (also right after a bulleted list: a separate list), Tab in a dashed list
  (nested items stay dashed), `[] `, `> `, ```` ``` ````, `==text==`, ⌘U.
- Each shortcut in 9 with the cursor in a line, and with ⌘A (whole body): Title, Heading,
  Subheading, Body, Monostyled, the three lists, checklist, quote, bold, highlight, underline. No
  text lost in any case. ⌃⌘↑ moves an item; ⇧⌘U checks it; switching checklist → bulleted →
  dashed → numbered keeps the items.
- Aa with the mouse (stays open, selection tinted, Esc back to the text, note stays open) and
  keyboard only (⇧Tab to the toolbar, Enter, focus on the current style, ↑↓, Enter, Esc, typing
  continues in the line).
- Sections: chevron on hover, collapse hides up to the next heading of the same level, remembered
  in this browser; ↓ skips the collapsed lines.
- ⌘-click on a nested checkbox checks the whole checklist; a plain click checks one.
- Table: ⌥⌘T, Tab between cells, ⌥⌘↓ adds a row; the Table button's menu in a table.
- Text size: 15 → 18 px (⇧⌘. twice), 16.5 px (⇧⌘,), 15 px (⇧⌘0).
- Light and dark mode screenshots; highlight text contrast ~13:1 (light) and ~7.8:1 (dark).
  390 px with touch: Aa opens as a bottom sheet without shortcut hints, no sideways scroll. Board
  drawer: the chevron fits in the panel's padding.

Not checked: whether Chrome lets each shortcut through in a normal tab (Playwright's keys don't
pass through Chrome's own menu shortcuts), VoiceOver, Safari and Firefox.

## Known limits

- Chrome keeps some shortcuts for itself in a normal tab (⇧⌘T reopens a closed tab); use Aa there.
  Installed as an app, more of them reach TuDú.
- Apple's colored highlights, text color and fonts aren't stored: Markdown has no portable form.
