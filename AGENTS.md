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
- After changing any cached asset, bump `SW_VERSION` in `sw.js`. The offline cache name is derived from it and the script byte change is what makes the browser install the new worker. `sw.js` also imports `offline.js?v=SW_VERSION`: a bare `importScripts("offline.js")` is served from the browser's HTTP cache, so a new worker can run the previous version's caching code. Registration passes `updateViaCache: "none"` for the same reason.
- The page is served cache-first. A load must not depend on the network: `OfflineFetch` in `offline.js` answers from the offline cache and refreshes that copy in the background (`RefreshFromNetwork`, which fetches with `cache: "no-store"`, because a body handed back by the browser's HTTP cache can be older than the file it is meant to replace). A deployed change therefore lands on the second load. Never make this network-first: a slow or degraded network then delays or breaks a page that works perfectly well offline.
- Nothing replaces a stored file unless it really is that file. `IsUsableResponse()` rejects a response that is not `ok`, is redirected, is HTML for a non-HTML path, is HTML without the expected marker, or is empty - that is what a proxy notice, a login page or a captive portal looks like, and none of those may reach the page or the cache. Writes use fixed keys from `CacheKey(path)`, so a `?query` request cannot add a second entry.
- Browsers trim stored files when space runs short, so `TopUpOfflineCache()` runs on every navigation served from the cache and puts back whatever `FILE_LIST` says is missing. That is how an install heals itself days later instead of quietly becoming a partial cache. The page also calls `navigator.storage.persist()` (`RequestPersistentStorage` in `utils.js`) so the browser is less likely to evict it at all.
- The install-time precache builds into `localbrowse-offline-build` and only copies into `localbrowse-offline-<version>` once every file validated, so an install that fails part way cannot damage the copy that is keeping the page working. `activate` drops older caches only when `OfflineCacheIsComplete()` confirms the new one is whole.
- The "How it works" panel reports how many files are stored (message `offline-status`, answered by `ReplyOfflineStatus`). If someone says the page stopped working offline, read that line first. A different `work-N-<hash>` host is a different site to the browser, with no service worker and no cache, which is the usual reason a copy that worked yesterday is gone today.
- One page can run many hosts. `StartHost` in `sw.js` gives every start a new name — the lowest free one (`host`, `host2`, …) — and only reuses a name when the page passes its own back in `hostName`, which is how a memory-option change keeps its address. Each host is stored as `{ clientId, name, hasIndexHtml, startedAt }`, and entries whose client is gone are pruned on read. Never derive a name from the key count: that let a starting tab take another tab's URL.
- The host list is global. `host-list` answers with every host newest first, and `hosts-changed` is broadcast to all clients on start and stop, so every tab shows the same list. `StopHost` accepts any host name, so one tab can stop another tab's host.
- `fetch` messages carry `hostName`; `src/serve.js` keeps the handle per host name. Serving the wrong handle would show one source's files on another's address.
- Picking a source only stages it (`pending`); hosting starts from the start button, so the memory options are chosen before `PrepareSource()` runs. `RestartIfHosting()` re-runs `PrepareSource()` for the most recent host this page started when an option is toggled.
- Recently browsed entries live in the page-side IndexedDB store (`host-page` / `host-store`, key `recent`), not the service worker store. Each entry is `{ kind, name, handle }` where `handle` is a `FileSystemDirectoryHandle` or a zip `File`; `CanRemember()` filters out the `webkitdirectory` fallback, which cannot be stored. The list keeps ten.
- Design tokens live at the top of `index.css` (`--paper`, `--ink`, `--accent`, font stacks). Reuse them instead of hardcoding colors.
- Anything served from a zip must expose `kind`, `name`, `getDirectoryHandle`, `getFileHandle` and `entries`, since `src/serve.js` and the directory listing only use those. `Utils.FakeDirectory` (webkitdirectory fallback and folder-into-RAM copy) and `ZipDirectory` both implement that subset.
