# TuDú — notes for AI agents

TuDú is a personal to-do and notes app that runs in the browser and saves to a folder on the
user's computer (`todos.json` + `notes/*.md`). No account, no server, no tracking. It ships with a
local MCP connector so AI assistants can read and change the same files. Single user, ongoing
personal use, public repository (code only, never task data). Owner: Cesar Requena.

The README is the source of truth for features, data layout and structure. Read it before a
non-trivial change and keep it current.

## Commands

```bash
npm start              # dev server, http://localhost:8080 (no service worker on localhost)
npm test               # unit tests (node:test)
npm run check          # syntax, sw.js file list, MCP connector up to date, then tests
npm run build:editor   # editor/index.js → vendor/editor.js (only after changing the editor)
npm run build:mcp      # mcp/ + the src/ modules it uses → vendor/tudu-mcp.mjs
```

Node.js 20+. `npm run check` must pass before calling anything done; CI runs it on every push and
pull request.

## How the code is built

- **No runtime dependencies and no build step for the app.** Plain ES modules loaded by
  `index.html`. Don't add a framework, bundler or runtime package. Dev dependencies (Tiptap,
  esbuild) exist only to produce the two files in `vendor/`.
- **Logic lives in pure modules with tests** (`src/model.js`, `query.js`, `search.js`, …).
  `src/ui/` only renders and calls into them. New logic → a pure module + a test in `tests/`.
- **Generated files, don't edit by hand:** `vendor/editor.js`, `vendor/tudu-mcp.mjs`,
  `src/emoji-data.js`. Rebuild with the scripts above. After touching `mcp/` or any `src/` module
  the connector imports, run `npm run build:mcp` or `check` will fail.
- **Service worker:** a new file the app loads must be added to `SHELL` in `sw.js` and published
  by "Collect site files" in `.github/workflows/deploy.yml` (`check` verifies both). Bump `CACHE`
  for big changes.
- **MCP server** (`mcp/`) is Node with no dependencies. Write tools only *prepare* a change;
  `apply_changes` writes after the user confirms, and backs up to `.tudu-backups/` first. Keep it
  that way.

## User data

- Never read, create or commit real task data. `todos*.json` is gitignored as a guard; tests use
  temporary folders and synthetic data.
- Note files are shared with other apps (Obsidian, Bear, VS Code…). Preserve header keys TuDú
  doesn't use and Markdown it doesn't support; never rewrite a file the user didn't edit.
- Changing the shape of `todos.json` or the note header needs a migration in `normalizeData` (or
  the note reader) so existing folders keep loading.

## Changing features

- **Never lose functionality.** A redesign may move or restyle a control, shortcut, state or
  label, never remove it. Inventory the area before changing it and check every item afterwards;
  say what moved.
- Bigger features get a spec in `docs/specs/<feature>.md` (goal, decisions made with the user,
  testable acceptance criteria) before building. Small fixes don't need one.
- Update the README (features list, shortcuts, structure, data table) in the same change.

## Verifying UI changes

Unit tests aren't enough for UI. Run the real app in the browser with Playwright and click
through the flow: keyboard only, light and dark mode, phone width with touch, empty and error
states.

- The folder picker can't be automated: stub `window.showDirectoryPicker` with an OPFS directory
  (`navigator.storage.getDirectory()`).
- If Playwright's browser is "already in use", close the leftover Playwright Chrome (the
  `ms-playwright-mcp` profile, never the user's own Chrome) and take it over.
- Accessibility target is WCAG 2.2 AA: visible focus, contrast in both themes, 24 px targets,
  labels on icon buttons. External scripts (e.g. axe from a CDN) are blocked in the page; check
  with the accessibility snapshot and computed contrast.
- Primary platform is Chrome on macOS. Safari and Firefox have no folder access and fall back to
  browser storage; don't break that path.

## Dependencies

- Only MIT, Apache-2.0 or BSD licenses (`build:editor` fails on anything else).
- `.npmrc` sets a 3-day release-age cooldown. Don't bypass it without the user's approval for a
  named package.

## Git and deployment

- Every push to `main` runs the checks and deploys to GitHub Pages
  (github.com/cesar93c/tudu). Pull requests only run the checks.
- Commit or push only when the user asks. Small changes can go straight to `main`; larger
  features go on a short-lived `feat/…` branch.
- Commit messages: `Area: what changed, in the user's words` as the subject (e.g.
  `Subtasks: clicking away from "Add subtask" adds it too`), then short bullets on the what and
  why.
- No secrets or environment variables exist. Never commit `.env*`, keys or credentials.
- To roll back the app, revert the commit on `main`; the deploy reruns.
