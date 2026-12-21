# LocalBrowse — repository notes

Static, build-free site (fork of servefolder.dev). No package manager, no bundler: files are served as-is.

## Run locally

```sh
python3 -m http.server 12000 --bind 0.0.0.0
```

Service Workers require `localhost` or HTTPS, so `file://` will not work.

## Layout

- `index.html` / `index.css` — landing page and the whole theme
- `index.js` — folder picker, host URL, and the generated directory listing page
- `sw.js` — hosts folders under `/host<N>/` and serves the offline cache; `offline.js` holds the cache name and `FILE_LIST`
- `privacy-policy.html` — shares `index.css` via the `.doc-page` / `.doc` classes
- `fonts/` — self-hosted Newsreader, Archivo, IBM Plex Mono (SIL OFL)

## Gotchas

- Every shipped asset must be added to `FILE_LIST` in `offline.js`, or offline loading breaks silently.
- After changing any cached asset, bump `SW_VERSION` in `sw.js`. The offline cache name is derived from it, and the script byte change is what makes the browser install the new worker.
- Design tokens live at the top of `index.css` (`--paper`, `--ink`, `--accent`, font stacks). Reuse them instead of hardcoding colors.
