// Directory listing page for a folder that has no index.html. Returns an HTML Blob, which
// the service worker serves as the response body.
export async function GenerateDirectoryListing(dirHandle, relativeUrl)
{
        // Display folder with / at end
        if (relativeUrl && !relativeUrl.endsWith("/"))
                relativeUrl += "/";

        const displayPath = "/" + relativeUrl;
        const entries = [];

        for await (const [name, handle] of dirHandle.entries())
                entries.push({ name, isDir: handle.kind === "directory" });

        // Folders first, then files, each alphabetically
        entries.sort((a, b) => (a.isDir === b.isDir) ? a.name.localeCompare(b.name) : (a.isDir ? -1 : 1));

        const rows = entries.map(({ name, isDir }) => `
                <li class="row">
                        <span class="kind">${isDir ? "DIR" : "FILE"}</span>
                        <a href="${encodeURIComponent(name)}${isDir ? "/" : ""}">${EscapeHtml(name)}${isDir ? "/" : ""}</a>
                </li>`).join("");

        const empty = entries.length === 0 ? `<p class="empty">This folder is empty.</p>` : "";

        const str = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Index of ${EscapeHtml(displayPath)}</title>
<style>
:root{--paper:#f1ebdf;--paper-raised:#faf6ec;--ink:#19211c;--ink-soft:#3f4942;--muted:#6d7369;--faint:#8b8f84;--line:rgba(25,33,28,.16);--line-strong:rgba(25,33,28,.36);--accent:#c94728;--accent-deep:#9d2f17;--serif:"Newsreader","Iowan Old Style",Georgia,serif;--sans:"Archivo","Helvetica Neue",Arial,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;padding:40px 24px 64px;background:radial-gradient(circle at 100% 0%,rgba(201,71,40,.09),transparent 30rem),radial-gradient(circle at 0% 72%,rgba(29,91,74,.08),transparent 34rem),var(--paper);color:var(--ink);font:16px/1.6 var(--sans)}
main{max-width:820px;margin:0 auto;padding:34px 34px 30px;background:var(--paper-raised);border:1px solid var(--ink);border-radius:5px;box-shadow:8px 8px 0 rgba(25,33,28,.1)}
.eyebrow{display:inline-block;margin:0 0 16px;padding:6px 10px;border:1px solid var(--ink);border-left:4px solid var(--accent);color:var(--ink-soft);font:500 10px/1.4 var(--mono);letter-spacing:.14em;text-transform:uppercase;box-shadow:3px 3px rgba(25,33,28,.12)}
h1{margin:0 0 8px;font-family:var(--serif);font-size:clamp(28px,4.5vw,42px);font-weight:600;letter-spacing:-.04em;line-height:1.05;overflow-wrap:anywhere}
.meta{margin:0 0 22px;color:var(--muted);font:10px/1.5 var(--mono);letter-spacing:.12em;text-transform:uppercase}
ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--line-strong)}
.row{display:grid;grid-template-columns:44px minmax(0,1fr);gap:12px;align-items:baseline;padding:11px 4px;border-bottom:1px solid var(--line)}
.row:hover{background:#fffdf899}
.kind{color:var(--faint);font:9px/1.5 var(--mono);letter-spacing:.1em}
.row a{color:var(--ink);font:13px/1.5 var(--mono);text-decoration:none;overflow-wrap:anywhere}
.row a:hover{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.empty{margin:26px 0 0;padding:26px 18px;border:1px dashed var(--line-strong);color:var(--muted);font:11px/1.6 var(--mono);letter-spacing:.08em;text-transform:uppercase;text-align:center}
footer{margin-top:26px;padding-top:14px;border-top:1px solid var(--line);color:var(--faint);font:9.5px/1.6 var(--mono);letter-spacing:.06em;text-transform:uppercase}
</style>
</head>
<body>
<main>
        <p class="eyebrow">LocalBrowse · index</p>
        <h1>${EscapeHtml(displayPath)}</h1>
        <p class="meta">${entries.length} ${entries.length === 1 ? "entry" : "entries"}</p>
        ${entries.length > 0 ? `<ul>${rows}</ul>` : empty}
        <footer>Served from your disk · nothing uploaded</footer>
</main>
</body>
</html>`;

        return new Blob([str], { type: "text/html" });
}

function EscapeHtml(str)
{
        return str.replace(/&/g, "&amp;")
                  .replace(/</g, "&lt;")
                  .replace(/>/g, "&gt;")
                  .replace(/"/g, "&quot;");
}
