// Offline support: serve the app from cache when there's no network.
// Network first, so a new deploy is picked up on the next load when online. Requests ask the server
// whether each file changed (no-cache), so a deploy never mixes new files with stale ones.
// Your tasks and notes are never cached here; they live in your folder / browser storage.

const CACHE = 'simple-todo-v42';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/brand.png', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/icon-512.png', 'sounds/bark-1.m4a', 'sounds/bark-2.m4a', 'sounds/bark-3.m4a', 'sounds/bark-4.m4a', 'sounds/bark-5.m4a',
  'src/app.js', 'src/autocomplete.js', 'src/backups.js', 'src/celebrate.js', 'src/connector.js', 'src/dates.js', 'src/emoji-data.js', 'src/emoji-search.js', 'src/focus.js', 'src/frontmatter.js', 'src/links.js', 'src/meetings.js', 'src/merge.js', 'src/model.js', 'src/notes.js', 'src/paste.js', 'src/query.js', 'src/quickadd.js', 'src/search.js', 'src/storage.js', 'src/store.js', 'src/theme-boot.js', 'src/windows.js',
  'src/ui/appbar.js', 'src/ui/celebrate.js', 'src/ui/dom.js', 'src/ui/drag.js', 'src/ui/focus-mode.js', 'src/ui/group-drag.js', 'src/ui/meeting.js', 'src/ui/settings-dialog.js', 'src/ui/settings-fields.js', 'src/ui/settings-mcp.js', 'src/ui/swipe.js', 'src/ui/note-list.js', 'src/ui/note-panel.js', 'src/ui/note-window.js', 'src/ui/popover.js', 'src/ui/quick-add.js', 'src/ui/task-list.js', 'src/ui/task-panel.js', 'src/ui/theme.js', 'src/ui/toolbar.js',
  'vendor/editor.js', 'vendor/tudu-mcp.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }).then((hit) => hit ?? caches.match('index.html'))),
  );
});
