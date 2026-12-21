
import * as Utils from "./utils.js";

let hostName = "";				// name of host folder, e.g. "host", "host2"...
let swScope = "";				// scope of Service Worker
let folderHandle = null;		// File system API handle (or polyfill) of folder to serve
let folderName = "";
let hasIndexHtml = false;		// True if root directory has index.html

const pickFolderButton = document.getElementById("pickfolder");
const inputFolderElem = document.getElementById("inputfolder");

// Use File System API if available
if (window.showDirectoryPicker)
{
	async function InitFolderHandle()
	{
		folderName = folderHandle.name;
		
		// Check if folder has index.html file
		try {
			await folderHandle.getFileHandle("index.html");
			hasIndexHtml = true;
		}
		catch
		{
			hasIndexHtml = false;
		}
		
		// Ensure SW ready then tell it to start hosting for this client
		await Utils.WaitForSWReady();
		
		Utils.PostToSW({
			type: "host-start"
		});
	};
	
	pickFolderButton.removeAttribute("hidden");
	pickFolderButton.addEventListener("click", async () =>
	{
		try {
			// Pick folder
			folderHandle = await window.showDirectoryPicker();
		}
		catch (err)
		{
			console.log("Exception picking folder: ", err);
		}
		
		if (!folderHandle)
			return;
		
		await InitFolderHandle();
		
		// Write this folder handle to storage so it can be re-used next time
		await Utils.storageSet("folder", folderHandle);
	});
	
	// Check if a folder handle is in storage. If so show a button to re-use it,
	// since it will require a gesture to request permission to read from it.
	const savedFolderHandle = await Utils.storageGet("folder");
	if (savedFolderHandle)
	{
		const useLastFolderButton = document.getElementById("uselastfolder");
		useLastFolderButton.textContent = `Use last folder (${savedFolderHandle.name})`;
		useLastFolderButton.removeAttribute("hidden");
		useLastFolderButton.addEventListener("click", async () =>
		{
			const permission = await savedFolderHandle.requestPermission({
				mode: "read"
			});
			
			if (permission === "granted")
			{
				useLastFolderButton.setAttribute("hidden", "");
				folderHandle = savedFolderHandle;
				await InitFolderHandle();
			}
		});
	}
}
else
{
	// If File System API not supported, fall back to file input with webkitdirectory attribute
	async function InitFileList()
	{
		// Use a polyfill to make these files look like the File System Access API
		folderName = "";
		folderHandle = new Utils.FakeDirectory("");
		
		for (const file of inputFolderElem.files)
		{
			let pathStr = file.webkitRelativePath;

			// Every path begins with the folder name. Parse off the folder name from
			// the first path, and always remove the folder name from the path.
			let i = pathStr.indexOf("/");
			if (i !== -1)
			{
				if (!folderName)
					folderName = pathStr.substr(0, i);
				
				pathStr = pathStr.substr(i + 1);
			}
			
			// Add this file to the folder structure
			folderHandle.AddFile(pathStr, file);
		}
		
		hasIndexHtml = folderHandle.HasFile("index.html");
		
		// Ensure SW ready then tell it to start hosting for this client
		await Utils.WaitForSWReady();
		
		Utils.PostToSW({
			type: "host-start"
		});
	};
	
	inputFolderElem.removeAttribute("hidden");
	inputFolderElem.addEventListener("change", InitFileList);
	
	// If browser has remembered file list, e.g. Firefox reloading page, init immediately
	if (inputFolderElem.files.length > 0)
		InitFileList();
}

Utils.RegisterSW();
await Utils.WaitForSWReady();

console.log("SW ready");

// When closing this client tell the SW to stop hosting for it
window.addEventListener("unload", () =>
{
	Utils.PostToSW({
		type: "host-stop",
		hostName
	});
});

// Handle messages from SW
navigator.serviceWorker.addEventListener("message", e =>
{
	switch (e.data.type) {
	case "start-ok":
		OnHostStarted(e.data);
		break;
	case "fetch":
		HandleFetch(e);
		break;
	default:
		console.warn(`Unknown message from SW '${e.data.type}'`);
		break;
	}
});

// SW indicates hosting started OK: get info and display URL
function OnHostStarted(data)
{
	hostName = data.hostName;
	swScope = data.scope;
	
	document.getElementById("hostinfo").style.display = "block";
	document.getElementById("foldername").textContent = folderName;
	
	const hostLinkElem = document.getElementById("hostlink");
	const hostUrl = `${swScope}${hostName}/${hasIndexHtml ? "index.html" : ""}`;
	hostLinkElem.setAttribute("href", hostUrl);
	hostLinkElem.textContent = hostUrl;

	document.title = `Serving '${folderName}' — LocalBrowse`;
}

// Message from SW to read a file for a fetch
async function HandleFetch(e)
{
	try {
		
		let relativeUrl = decodeURIComponent(e.data.url);
		const urlEndsWithSlash = relativeUrl.endsWith("/");
		
		// Strip trailing / if any, so the last token is the folder/file name
		if (urlEndsWithSlash)
			relativeUrl = relativeUrl.substr(0, relativeUrl.length - 1);
		
		// Strip query string and hash if any, since it will cause file name lookups to fail
		const q = relativeUrl.indexOf("?");
		if (q !== -1)
			relativeUrl = relativeUrl.substr(0, q);
		
		const h = relativeUrl.indexOf("#");
		if (h !== -1)
			relativeUrl = relativeUrl.substr(0, h);
		
		// Look up through any subfolders in path.
		// Note this uses File System Access API methods, either the real kind or a mini
		// polyfill when using webkitdirectory fallback.
		const subfolderArr = relativeUrl.split("/");
		
		let curFolderHandle = folderHandle;
		for (let i = 0, len = subfolderArr.length - 1 /* skip last */; i < len; ++i)
		{
			const subfolder = subfolderArr[i];
			curFolderHandle = await curFolderHandle.getDirectoryHandle(subfolder);
		}
		
		// Check if the name is a directory or a file
		let file = null;
		const lastName = subfolderArr[subfolderArr.length - 1];
		if (!lastName)		// empty name, e.g. for root /, treated as folder
		{
			file = await GenerateDirectoryListing(curFolderHandle, relativeUrl);
		}
		else
		{
			try {
				const listHandle = await curFolderHandle.getDirectoryHandle(lastName);

				// Require that directory listing URLs end with a slash, for relative URLs in the
				// directory listing to resolve correctly. Without a slash, it will return 404.
				if (listHandle && !urlEndsWithSlash)
					throw new Error("expected trailing slash");
				
				file = await GenerateDirectoryListing(listHandle, relativeUrl);
			}
			catch
			{
				const fileHandle = await curFolderHandle.getFileHandle(lastName);
				file = await fileHandle.getFile();
			}
		}
		
		// Post file content back to SW down MessageChannel it sent for response
		e.data.port.postMessage({
			type: "ok",
			file
		});
	}
	catch (err)
	{
		console.error(`Unable to serve file '${e.data.url}': `, err);
		
		e.data.port.postMessage({
			type: "not-found"
		});
	}
}

// For generating a directory listing page for a folder
async function GenerateDirectoryListing(dirHandle, relativeUrl)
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
