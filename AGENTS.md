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

`app.js` is generated — edit `src/`, never `app.js`. `sw.js`, `utils.js`, `zip.js` and `mime.js` are loaded as they are, so they need no build step. Bump `OFFLINE_VERSION` in `sw.js` whenever a file is added to or removed from `APP_ASSETS`.

## Layout

- `index.html` — shell only: `#root`, the `idb-keyval.js` classic script, and `app.js`
- `src/main.jsx` — mounts `App` into `#root`
- `src/App.jsx` — page frame (backdrop, topbar, hero, features, footer) plus the service-worker wiring: the global host list, answering `fetch` messages for hosts this page serves, dropping handles for hosts stopped elsewhere, and stopping this page's hosts on `pagehide`
- `src/SourcePanel.jsx` — source picker, memory options, start button, recently browsed list, running-host list, and the "How it works" text
- `src/PreviewOverlay.jsx` — full-page preview frame, path box, and its own back/forward trail
- `src/serve.js` — turns a picked source into a folder handle (RAM copies, zip opening), keeps `hostName -> handle`, and resolves each request: `index.html` or a generated listing for a folder, a trailing-slash redirect, a file with the type its name implies
- `src/sw-client.js` — messages to the service worker (`host-start`, `host-stop`, `host-list`, `offline-status`) and host URLs
- `src/recents.js` — recently browsed list (IndexedDB, last ten)
- `src/listing.js` — generated directory listing page for a folder without `index.html`
- `index.css` — the whole theme
- `mime.js` — extension -> Content-Type table, shared by `zip.js` and `src/serve.js`
- `zip.js` — dependency-free zip reader: central directory parsing, zip64, `DecompressionStream` inflate, and a directory tree that mimics the File System Access API
- `utils.js` — service worker registration, the persistent storage request, storage helpers, and the `FakeDirectory` polyfill
- `sw.js` — keeps the offline copy of the page, hosts sources under `/host<N>/`, and builds the fetch responses: content type, HEAD, byte ranges, redirects and error pages
- `privacy-policy.html` — shares `index.css` via the `.doc-page` / `.doc` classes
- `fonts/` — self-hosted Newsreader, Archivo, IBM Plex Mono (SIL OFL)

## Gotchas

- The page is served from a stored copy first. `install` precaches `APP_ASSETS` into `localbrowse-offline-<OFFLINE_VERSION>` and the fetch handler answers those paths from it, so loading the page never waits for the network. The network is only used to refresh a stored file in the background, which is why a deployed change lands on the second load.
- Every file the page fetches must be in `APP_ASSETS` or it will be missing offline. `app.js` already bundles `src/`, `zip.js` and `mime.js`, so those are not listed; `index.html`, `index.css`, `idb-keyval.js`, the manifest, the icons, the privacy page and the fonts are. Bump `OFFLINE_VERSION` when the list changes so a fresh cache is built.
- `IsUsableResponse()` decides whether a response may replace a stored file: not ok, not same-origin, HTML for a non-HTML path, HTML without the expected marker, or an empty body is a proxy notice, a login page or a captive portal, and none of those may reach the page or the cache. `Precache()` checks every file before storing any of them, so a failed install leaves the working copy in place, and `activate` drops older `localbrowse-offline-*` caches only after a complete install.
- Browsers trim stored files when space runs short. A navigation served from the cache calls `TopUpCache()` to put back whatever `APP_ASSETS` says is missing, and `RegisterSW()` asks for persistent storage (`RequestPersistentStorage`) so eviction is less likely. If someone says the page stopped opening offline, read the "How it works" line first: it comes from the `offline-status` message and counts what is actually stored. A different `work-N-<hash>` host is a different site to the browser, so it has no worker and no cache.
- Writes use fixed keys from `CacheKey(path)`, so a `?query` request cannot add a second entry, and reads use `ignoreSearch`.
- The host path is checked before the offline assets, so `/host<N>/` still reaches the page that owns it when the network is gone; a source picked from disk or a zip keeps serving offline.
- `sw.js` keeps host records in the service-worker IndexedDB store (`service-worker-db` / `service-worker-store`); the page's recently browsed list uses a different store (`host-page` / `host-store`, key `recent`). Do not mix them.
- One page can run many hosts. `StartHost` gives every start a new name — the lowest free one (`host`, `host2`, …) — and only reuses a name when the page passes its own back in `hostName`, which is how a memory-option change keeps its address. Each host is stored as `{ clientId, name, startedAt }`, and entries whose client is gone are pruned on read. Never derive a name from the key count: that let a starting tab take another tab's URL.
- Starting and stopping take `WithHostLock` in `sw.js`, because both read the host table and then write to it. Without it two tabs starting at once can both pick the same free name.
- The host list is global. `host-list` answers with every host newest first, and `hosts-changed` is broadcast to all clients on start and stop, so every tab shows the same list. `StopHost` accepts any host name, so one tab can stop another tab's host.
- `fetch` messages carry `hostName` and the still-percent-encoded path; `src/serve.js` keeps the handle per host name. Serving the wrong handle would show one source's files on another's address.
- `src/serve.js` splits the path before decoding, and decodes each segment on its own. Decoding the whole path first turns an encoded `/` into a folder separator and an encoded `?` or `#` into a query or fragment, so file names containing them cannot be reached. `.` and `..` segments are rejected.
- A folder is served as its `index.html` when it has one, and as a generated listing otherwise, at every level. A folder requested without a trailing slash is a 301 to the slash form, because relative links in a listing need it. A trailing slash on a file is a 404. `HostUrl()` is therefore always the host root, `/host<N>/`, and adding or removing `index.html` never changes the address.
- The page answers a fetch with `{ type: "file" }`, `{ type: "redirect" }` or `{ type: "error", status, message }`. The worker turns that into the response: `Content-Type` from the file name, `Cache-Control: no-store`, `Accept-Ranges: bytes`, `Range` and `HEAD` handling, and an error page with everything escaped (a path from the request must not inject markup). A page that never answers gives a 504 after 30 seconds.
- `src/serve.js` never sends a directory listing anywhere except a folder URL, so a missing file is a 404 rather than an HTML page standing in for the file. The status is part of the reply: 404 for missing, 400 for a malformed path, 500 for an unreadable source.
- Hosts die with the page that started them. `pagehide` sends `host-stop` for this page's hosts (skipped when the page goes into the back/forward cache), and the worker prunes records whose client is gone. `RetainHosts()` keeps this page's `hostName -> handle` map in step with the global list, so a host stopped in another tab also stops being served here. `SourcePanel` forgets its most recent start when that host leaves the list, so toggling a memory option cannot bring a stopped host back.
- Picking a source only stages it (`pending`); hosting starts from the start button, so the memory options are chosen before `PrepareSource()` runs. `RestartIfHosting()` re-runs `PrepareSource()` for the most recent host this page started when an option is toggled.
- Recently browsed entries live in the page-side IndexedDB store. Each entry is `{ kind, name, handle }` where `handle` is a `FileSystemDirectoryHandle` or a zip `File`; `CanRemember()` filters out the `webkitdirectory` fallback, which cannot be stored. The list keeps ten.
- Content types live in `mime.js`. Zip entries and folder files go through the same table, so the same name gets the same type from either source; unknown extensions fall back to the file's own type and then to `application/octet-stream`.
- Anything served from a zip must expose `kind`, `name`, `getDirectoryHandle`, `getFileHandle` and `entries`, since `src/serve.js` and the directory listing only use those. `Utils.FakeDirectory` (webkitdirectory fallback and folder-into-RAM copy) and `ZipDirectory` both implement that subset. Both expose `name` as the File System Access API does.
- Empty folders inside a zip are kept in the tree from their directory entries, so they are browsable like folders on disk.
- Design tokens live at the top of `index.css` (`--paper`, `--ink`, `--accent`, font stacks). Reuse them instead of hardcoding colors.
- `sw.js` imports `idb-keyval.js` with `importScripts`, and registration passes `updateViaCache: "none"` so a new worker never runs a stale copy of that script out of the browser's HTTP cache.
