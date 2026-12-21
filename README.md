# LocalBrowse

Serve a local folder of files at an `http://` address inside your browser — no server, no upload, no account.

LocalBrowse is a restyled fork of [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by Ashley Gullen.

## What is this?

LocalBrowse lets you host a local folder with web development files — HTML, JavaScript, CSS and assets — directly in your browser. It works using Service Workers: everything is served from your local system only, nothing is uploaded to a server, and your files are not shared with anybody else.

## Why is it useful?

Web development files must be served over the HTTP protocol for most modern web platform features to work. Features like `fetch` and JavaScript modules don't work when loaded from disk (on the `file:` protocol). In some environments running an HTTP server may be difficult or inconvenient, for example on a system with limited permissions. It's also just a quick way to test some web development files.

## How does it work?

Click **Choose folder** and pick a folder. Once chosen and any permission prompt approved, a link appears. Click the link and it opens a new tab, loading `index.html` if a file with that name exists, otherwise showing a directory listing of the folder. HTML files can load all their sub-resources like they would on a normal web server, even though no HTTP server is involved.

The link only works so long as this page remains open — close the page and the link stops working. You can open the page in multiple tabs to host different folders simultaneously; each tab gets its own URL. The page also works offline and is installable in supported browsers.

## Limitations

- The files are served from a subfolder. Serving from the origin root is not supported, as it complicates loading this page and supporting multiple hosts.
- The hosted files cannot register their own service worker. The browser enforces that the SW script is loaded from the network, where it will return 404.

The vast majority of web APIs will work, which covers most client-side web content such as HTML5 games and static websites.

## Is my data kept private?

Yes. Your chosen files never leave your computer. They are not accessible to anyone else, the provided link only works for you, and nothing is transmitted over a network while loading it. See `privacy-policy.html` for details.

## Running locally

Any static file server works, but the page must be served over `localhost` or HTTPS for Service Workers to register:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000/>.

## Design

The interface uses a paper-and-ink editorial theme: a warm cream background, Newsreader for display type, Archivo for body text and IBM Plex Mono for labels and controls. Fonts are self-hosted in `fonts/` (SIL Open Font License) so the page keeps working offline.

## Credits

- Original project: [servefolder.dev](https://github.com/AshleyScirra/servefolder.dev) by [@AshleyGullen](https://twitter.com/ashleygullen)
- License: MIT (see `LICENSE`)
