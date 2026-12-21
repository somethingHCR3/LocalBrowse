# LocalBrowse — repository notes

Static, build-free site (fork of servefolder.dev). No package manager, no bundler: files are served as-is.

## Run locally

```sh
python3 -m http.server 12000 --bind 0.0.0.0
```

Service Workers require `localhost` or HTTPS, so `file://` will not work.

## Layout

- `index.html` / `index.css` — landing page and the whole theme
- `index.js` — source picker (folder or zip), memory options, host URL, and the generated directory listing page
- `zip.js` — dependency-free zip reader: central directory parsing, zip64, `DecompressionStream` inflate, and a directory tree that mimics the File System Access API
- `sw.js` — hosts sources under `/host<N>/` and serves the offline cache; `offline.js` holds the cache name and `FILE_LIST`
- `privacy-policy.html` — shares `index.css` via the `.doc-page` / `.doc` classes
- `fonts/` — self-hosted Newsreader, Archivo, IBM Plex Mono (SIL OFL)

## Gotchas

- Every shipped asset must be added to `FILE_LIST` in `offline.js`, or offline loading breaks silently.
- After changing any cached asset, bump `SW_VERSION` in `sw.js`. The offline cache name is derived from it, and the script byte change is what makes the browser install the new worker. `offline.js` is network-first (cache only as an offline fallback), so once the new worker is active a plain reload picks up further edits.
- Host names are allocated in `StartHost` (`sw.js`): a tab keeps the name it already has, otherwise it takes the lowest name (`host`, `host2`, …) no live tab owns. Liveness comes from `clients.matchAll({ includeUncontrolled: true })`, and `host-stop` only frees a name that still belongs to the sending client. Do not derive the name from the key count — that let a restarting tab take another tab's URL.
- Picking a source only stages it (`pendingSource`); hosting starts from `#startbutton`, so the memory options are chosen before `PrepareSource()` runs. `RestartIfHosting()` re-runs `PrepareSource()` for the already-hosted source when an option is toggled.
- Recently browsed entries live in the page-side IndexedDB store (`host-page` / `host-store`, keys `recent`), not the service worker store. Each entry is `{ kind, name, handle }` where `handle` is a `FileSystemDirectoryHandle` or a zip `File`; `CanRememberSource()` filters out the `webkitdirectory` fallback, which cannot be stored.
- Design tokens live at the top of `index.css` (`--paper`, `--ink`, `--accent`, font stacks). Reuse them instead of hardcoding colors.
- Anything served from a zip must expose `kind`, `name`, `getDirectoryHandle`, `getFileHandle` and `entries`, since `index.js` and the directory listing only use those. `Utils.FakeDirectory` (webkitdirectory fallback and folder-into-RAM copy) and `ZipDirectory` both implement that subset.
