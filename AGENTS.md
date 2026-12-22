# LocalBrowse — repository notes

Static site, forked from servefolder.dev, with a React interface. `src/` holds the sources and `app.js` is the built bundle committed alongside them, so the page runs from a plain checkout with no build step.

## Run locally

```sh
python3 -m http.server 12000 --bind 0.0.0.0
```

Service Workers require `localhost` or HTTPS, so `file://` will not work.

## Build

```sh
npm install
npm run build     # esbuild src/main.jsx -> app.js (minified, production React)
npm run watch     # rebuild on change, with source maps
```

`app.js` is generated — edit `src/`, never `app.js`. After rebuilding, bump `SW_VERSION` in `sw.js`.

## Layout

- `index.html` — shell only: `#root`, the `idb-keyval.js` classic script, and `app.js`
- `src/main.jsx` — mounts `App` into `#root`
- `src/App.jsx` — page frame (backdrop, topbar, hero, features, footer) plus the service-worker wiring: host list, `fetch` handling, and stopping this page's hosts on unload
- `src/SourcePanel.jsx` — source picker, memory options, start button, recently browsed list, running-host list, and the "How it works" text
- `src/PreviewOverlay.jsx` — full-page preview frame, path box, and its own back/forward trail
- `src/serve.js` — turns a picked source into a folder handle (RAM copies, zip opening), keeps `hostName -> handle`, and answers the service worker's file requests
- `src/sw-client.js` — messages to the service worker (`host-start`, `host-stop`, `host-list`) and host URLs
- `src/recents.js` — recently browsed list (IndexedDB, last ten)
- `src/listing.js` — generated directory listing page for folders without `index.html`
- `index.css` — the whole theme
- `zip.js` — dependency-free zip reader: central directory parsing, zip64, `DecompressionStream` inflate, and a directory tree that mimics the File System Access API
- `utils.js` — service worker registration, storage helpers, and the `FakeDirectory` polyfill
- `sw.js` — hosts sources under `/host<N>/` and serves the offline cache; `offline.js` holds the cache name and `FILE_LIST`
- `privacy-policy.html` — shares `index.css` via the `.doc-page` / `.doc` classes
- `fonts/` — self-hosted Newsreader, Archivo, IBM Plex Mono (SIL OFL)

## Gotchas

- Every shipped asset must be added to `FILE_LIST` in `offline.js`, or offline loading breaks silently. That list names `app.js`, not `src/`.
- After changing any cached asset, bump `SW_VERSION` in `sw.js`. The offline cache name is derived from it, and the script byte change is what makes the browser install the new worker. `offline.js` is network-first (cache only as an offline fallback), so once the new worker is active a plain reload picks up further edits. `sw.js` imports `offline.js?v=SW_VERSION` for the same reason: a bare `importScripts("offline.js")` is served from the browser's HTTP cache, so a new worker can run the previous version's caching code.
- Offline caching has to survive a failed online load, which usually still answers with *something* — a proxy `502`, a login page, a zero-length body. `IsUsableResponse()` in `offline.js` checks that a response really is the file (`ok`, not redirected, not HTML for a non-HTML path, HTML carrying the expected marker, non-empty), and `OfflineFetch` treats a bad response for one of the app's own files as if the network were down: it serves the cached copy instead. Writes go to fixed keys from `CacheKey(path)`, so a `?query` request cannot add a second entry.
- The install-time precache fills the new cache and only then does `activate` drop the older ones, and only if `OfflineCacheIsComplete()` says every file is there. A half-filled cache is deleted, leaving the previous version's cache to serve the page.
- One page can run many hosts. `StartHost` in `sw.js` gives every start a new name — the lowest free one (`host`, `host2`, …) — and only reuses a name when the page passes its own back in `hostName`, which is how a memory-option change keeps its address. Each host is stored as `{ clientId, name, hasIndexHtml, startedAt }`, and entries whose client is gone are pruned on read. Never derive a name from the key count: that let a starting tab take another tab's URL.
- The host list is global. `host-list` answers with every host newest first, and `hosts-changed` is broadcast to all clients on start and stop, so every tab shows the same list. `StopHost` accepts any host name, so one tab can stop another tab's host.
- `fetch` messages carry `hostName`; `src/serve.js` keeps the handle per host name. Serving the wrong handle would show one source's files on another's address.
- Picking a source only stages it (`pending`); hosting starts from the start button, so the memory options are chosen before `PrepareSource()` runs. `RestartIfHosting()` re-runs `PrepareSource()` for the most recent host this page started when an option is toggled.
- Recently browsed entries live in the page-side IndexedDB store (`host-page` / `host-store`, key `recent`), not the service worker store. Each entry is `{ kind, name, handle }` where `handle` is a `FileSystemDirectoryHandle` or a zip `File`; `CanRemember()` filters out the `webkitdirectory` fallback, which cannot be stored. The list keeps ten.
- Design tokens live at the top of `index.css` (`--paper`, `--ink`, `--accent`, font stacks). Reuse them instead of hardcoding colors.
- Anything served from a zip must expose `kind`, `name`, `getDirectoryHandle`, `getFileHandle` and `entries`, since `src/serve.js` and the directory listing only use those. `Utils.FakeDirectory` (webkitdirectory fallback and folder-into-RAM copy) and `ZipDirectory` both implement that subset.
