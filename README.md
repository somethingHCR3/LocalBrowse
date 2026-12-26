# LocalBrowse

Serve a local folder or a zip archive at an `http://` address inside your browser — no server, no upload, no account.

LocalBrowse is a restyled fork of [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by Ashley Gullen.

## What is this?

LocalBrowse lets you host a local folder — or a zip of one — with web development files (HTML, JavaScript, CSS and assets) directly in your browser. It works using Service Workers: everything is served from your local system only, nothing is uploaded to a server, and your files are not shared with anybody else.

## Why is it useful?

Web development files must be served over the HTTP protocol for most modern web platform features to work. Features like `fetch` and JavaScript modules don't work when loaded from disk (on the `file:` protocol). In some environments running an HTTP server may be difficult or inconvenient, for example on a system with limited permissions. It's also just a quick way to test some web development files.

## How does it work?

Choose **Folder** and pick a directory, or choose **ZIP file** and pick an archive. Nothing is served yet: set the memory options first, then press **Start hosting**. The source then appears under **Hosting** with its address, a **Preview** button and a **Stop** button. Opening the address in a new tab loads that folder's `index.html` if there is one, otherwise it shows a directory listing, and the same applies inside every subfolder. HTML files can load all their sub-resources like they would on a normal web server, even though no HTTP server is involved.

Start another source and it is added to the same list, newest first, so one page can serve as many folders and archives as you like, each on its own address. **Stop** takes one of them down again; the rest keep serving. The list shows every host running in the browser, so a second tab of this page lists the same addresses and can stop any of them.

An address only works so long as the page that serves it remains open — close that page and its addresses stop working. The page also works offline and is installable in supported browsers.

## Recently browsed

The last ten folders and zips you opened are listed under **Recently browsed**, newest first. Click an entry to serve it again, press the **×** beside one to remove just that entry, or **Clear** to empty the list. Folder entries ask for read permission again, because browsers require a user gesture. Entries are kept in IndexedDB, so they survive a reload — a zip is re-read from the copy stored there, a folder from disk.

Folders picked through the `webkitdirectory` fallback (browsers without the File System Access API) are not listed, since that handle can't be stored.

## Preview

**Preview** opens the served site in a full-page frame with a slim bar on top: back and forward buttons for moving around the pages you have visited, a path box showing the current location relative to the host root (for example `/blog/post.html`), a button to open the same page in a new tab, and **Close** (or press Esc) to leave the preview. Type another path into the box and press Enter to jump there.

## Serving details

Each hosted source behaves like a small static file server rooted at its address:

- A folder is served as its `index.html` when it has one, and as a generated directory listing otherwise. The same rule applies inside every subfolder.
- A folder address without a trailing slash redirects to the slash form, so relative links in a listing resolve correctly.
- Files are served with the `Content-Type` their extension implies, so modules, CSS, fonts, WebAssembly and media all work. Byte-range requests are supported, which lets audio and video seek, and `HEAD` requests return headers without a body.
- Nothing is cached by the browser. A file changed on disk or in the archive is picked up on the next request.
- A missing file is a `404`, a malformed path is a `400`, and an unreadable source is a `500`. Error pages never stand in for another file.

## Offline use

The first time the page loads, the service worker stores every file it needs, so the window itself opens with no network at all. A source picked from disk or a zip keeps serving at its address while offline too, since the files never leave the machine.

The stored copy answers straight away and is refreshed from the network in the background, so loading the page never waits on a slow connection. A deployed change therefore appears on the second load. The **How it works** panel says how many files are stored.

## Memory options

By default every file is read when a page requests it, which keeps memory use low and works for sources of any size.

- **Folders:** *Load folder into RAM* copies every file into memory before hosting starts.
- **Zips:** *Copy zip into RAM* keeps the raw archive in memory, so entries never touch disk again; *Also unzip into RAM* additionally decompresses every entry up front.

Anything held in RAM loads pages faster, at the cost of memory and a short setup pause. Toggling an option while hosting re-opens the same source at the same URL.

## Limitations

- The files are served from a subfolder. Serving from the origin root is not supported, as it complicates loading this page and supporting multiple hosts.
- The hosted files cannot register their own service worker. The browser enforces that the SW script is loaded from the network, where it will return 404.
- The page is served from a stored copy first, so an updated deployment appears on the second load. A different `work-N-<hash>` address is a different site to the browser, so it starts with an empty copy.
- Zip support needs `DecompressionStream` (Chrome 103+, Firefox 113+, Safari 16.4+) and handles stored and deflated entries, including zip64. Encrypted archives are not supported.

The vast majority of web APIs will work, which covers most client-side web content such as HTML5 games and static websites.

## Is my data kept private?

Yes. Your chosen files never leave your computer. They are not accessible to anyone else, the provided link only works for you, and nothing is transmitted over a network while loading it. See `privacy-policy.html` for details.

## Running locally

Any static file server works, but the page must be served over `localhost` or HTTPS for Service Workers to register:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

## Development

The interface is a React app. `src/` holds the sources and `app.js` is the built bundle that the page loads, so a checkout runs without a build step.

```sh
npm install
npm run build     # rebuild app.js from src/
npm run watch     # rebuild on change, with source maps
```

`index.html` is a shell: it loads `idb-keyval.js` for storage and `app.js` for everything else. `index.css` holds the whole theme. `sw.js`, `utils.js`, `zip.js` and `mime.js` are served as they are, with no build step. Bump `OFFLINE_VERSION` in `sw.js` when a file is added to or removed from `APP_ASSETS`; other changes reach the browser through the background refresh, one load later.

## Design

The interface uses a paper-and-ink editorial theme: a warm cream background, Newsreader for display type, Archivo for body text and IBM Plex Mono for labels and controls. Fonts are self-hosted in `fonts/` (SIL Open Font License) so the page keeps working offline and no font is requested from a third party.

## Credits

- Original project: [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by [@AshleyGullen](https://twitter.com/ashleygullen)
- License: MIT (see `LICENSE`)
