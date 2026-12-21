# LocalBrowse

Serve a local folder or a zip archive at an `http://` address inside your browser — no server, no upload, no account.

LocalBrowse is a restyled fork of [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by Ashley Gullen.

## What is this?

LocalBrowse lets you host a local folder — or a zip of one — with web development files (HTML, JavaScript, CSS and assets) directly in your browser. It works using Service Workers: everything is served from your local system only, nothing is uploaded to a server, and your files are not shared with anybody else.

## Why is it useful?

Web development files must be served over the HTTP protocol for most modern web platform features to work. Features like `fetch` and JavaScript modules don't work when loaded from disk (on the `file:` protocol). In some environments running an HTTP server may be difficult or inconvenient, for example on a system with limited permissions. It's also just a quick way to test some web development files.

## How does it work?

Choose **Folder** and pick a directory, or choose **ZIP file** and pick an archive. Nothing is served yet: set the memory options first, then press **Start hosting**. The source then appears under **Hosting** with its address, a **Preview** button and a **Stop** button. Opening the address in a new tab loads `index.html` if a file with that name exists, otherwise it shows a directory listing. HTML files can load all their sub-resources like they would on a normal web server, even though no HTTP server is involved.

Start another source and it is added to the same list, newest first, so one page can serve as many folders and archives as you like, each on its own address. **Stop** takes one of them down again; the rest keep serving. The list shows every host running in the browser, so a second tab of this page lists the same addresses and can stop any of them.

An address only works so long as the page that serves it remains open — close that page and its addresses stop working. The page also works offline and is installable in supported browsers.

## Recently browsed

The last ten folders and zips you opened are listed under **Recently browsed**, newest first. Click an entry to serve it again, press the **×** beside one to remove just that entry, or **Clear** to empty the list. Folder entries ask for read permission again, because browsers require a user gesture. Entries are kept in IndexedDB, so they survive a reload — a zip is re-read from the copy stored there, a folder from disk.

Folders picked through the `webkitdirectory` fallback (browsers without the File System Access API) are not listed, since that handle can't be stored.

## Preview

**Preview** opens the served site in a full-page frame with a slim bar on top: back and forward buttons for moving around the pages you have visited, a path box showing the current location relative to the host root (for example `/blog/post.html`), a button to open the same page in a new tab, and **Close** (or press Esc) to leave the preview. Type another path into the box and press Enter to jump there.

## Memory options

By default every file is read when a page requests it, which keeps memory use low and works for sources of any size.

- **Folders:** *Load folder into RAM* copies every file into memory before hosting starts.
- **Zips:** *Copy zip into RAM* keeps the raw archive in memory, so entries never touch disk again; *Also unzip into RAM* additionally decompresses every entry up front.

Anything held in RAM loads pages faster, at the cost of memory and a short setup pause. Toggling an option while hosting re-opens the same source at the same URL.

## Limitations

- The files are served from a subfolder. Serving from the origin root is not supported, as it complicates loading this page and supporting multiple hosts.
- The hosted files cannot register their own service worker. The browser enforces that the SW script is loaded from the network, where it will return 404.
- The service worker is network-first: it always tries the live server and falls back to its cache when offline, so a deployed change appears on the next reload.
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

`index.html` is a shell: it loads `idb-keyval.js` for storage and `app.js` for everything else. `index.css` holds the whole theme. After rebuilding, bump `SW_VERSION` in `sw.js` so browsers pick up the new bundle.

## Design

The interface uses a paper-and-ink editorial theme: a warm cream background, Newsreader for display type, Archivo for body text and IBM Plex Mono for labels and controls. Fonts are self-hosted in `fonts/` (SIL Open Font License) so the page keeps working offline.

## Credits

- Original project: [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by [@AshleyGullen](https://twitter.com/ashleygullen)
- License: MIT (see `LICENSE`)
