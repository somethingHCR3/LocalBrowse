
import * as Utils from "./utils.js";
import { ZipDirectory } from "./zip.js";

let hostName = "";				// name of host folder, e.g. "host", "host2"...
let swScope = "";				// scope of Service Worker
let source = null;				// { kind: "folder" | "zip", handle, name } picked by the user
let serveHandle = null;			// directory handle files are served from (may be a RAM copy)
let folderName = "";
let hasIndexHtml = false;		// True if root directory has index.html

const pickFolderButton = document.getElementById("pickfolder");
const inputFolderElem = document.getElementById("inputfolder");
const inputZipElem = document.getElementById("inputzip");
const folderRamCheckbox = document.getElementById("folderram");
const zipRamCheckbox = document.getElementById("zipram");
const zipUnzipCheckbox = document.getElementById("zipunzip");
const zipUnzipLabel = document.getElementById("zipunzip-label");
const loadStatusElem = document.getElementById("loadstatus");
const sourceErrorElem = document.getElementById("sourceerror");
const tabFolderButton = document.getElementById("tab-folder");
const tabZipButton = document.getElementById("tab-zip");
const sourceFolderElem = document.getElementById("source-folder");
const sourceZipElem = document.getElementById("source-zip");

function SelectSource(kind)
{
	const isZip = kind === "zip";

	tabFolderButton.classList.toggle("active", !isZip);
	tabZipButton.classList.toggle("active", isZip);
	tabFolderButton.setAttribute("aria-selected", String(!isZip));
	tabZipButton.setAttribute("aria-selected", String(isZip));
	sourceFolderElem.hidden = isZip;
	sourceZipElem.hidden = !isZip;

	// Switching tabs drops any source that was staged but not started
	if (pendingSource && pendingSource.kind !== kind)
		ClearPendingSource();
}

function ShowLoadStatus(text)
{
	loadStatusElem.textContent = text;
	loadStatusElem.hidden = !text;
}

function ShowSourceError(text)
{
	sourceErrorElem.textContent = text;
	sourceErrorElem.hidden = !text;
}

// Unzipping into RAM only makes sense once the archive itself is kept in memory
function SyncZipRamControls()
{
	const zipInRam = zipRamCheckbox.checked;
	zipUnzipCheckbox.disabled = !zipInRam;
	if (!zipInRam)
		zipUnzipCheckbox.checked = false;

	zipUnzipLabel.classList.toggle("is-disabled", !zipInRam);
}

// Check the root for index.html, then ask the SW to start hosting
async function StartHosting(handle, name)
{
	serveHandle = handle;
	folderName = name;

	try {
		await serveHandle.getFileHandle("index.html");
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
}

// Copy every file of a folder into memory, reusing the webkitdirectory polyfill
async function CopyFolderToRam(dirHandle)
{
	const ramFolder = new Utils.FakeDirectory(dirHandle.name);
	let count = 0;

	async function Walk(handle, prefix)
	{
		for await (const [name, child] of handle.entries())
		{
			if (child.kind === "directory")
			{
				await Walk(child, `${prefix}${name}/`);
				continue;
			}

			ramFolder.AddFile(`${prefix}${name}`, await child.getFile());
			++count;

			if (count % 50 === 0)
				ShowLoadStatus(`Copied ${count} files into RAM…`);
		}
	}

	await Walk(dirHandle, "");
	return ramFolder;
}

// Turn the picked source into the handle to serve from, honouring the RAM options
async function PrepareSource()
{
	ShowSourceError("");

	if (source.kind === "zip")
	{
		const zipInRam = zipRamCheckbox.checked;
		const unzipIntoRam = zipInRam && zipUnzipCheckbox.checked;

		if (zipInRam)
			ShowLoadStatus(unzipIntoRam ? "Reading and unpacking zip into RAM…" : "Reading zip into RAM…");
		else
			ShowLoadStatus("");

		const zipFolder = await ZipDirectory.Open(source.handle, {
			intoRam: zipInRam,
			unzipIntoRam,
			onProgress: (done, total) => ShowLoadStatus(`Unpacked ${done} of ${total} files into RAM…`)
		});

		await StartHosting(zipFolder, source.name);

		if (zipInRam)
			ShowLoadStatus(`Zip held in RAM${unzipIntoRam ? " and unpacked" : ""}.`);
		else
			ShowLoadStatus("");

		return;
	}

	if (folderRamCheckbox.checked)
	{
		ShowLoadStatus("Copying folder into RAM…");
		const ramFolder = await CopyFolderToRam(source.handle);
		await StartHosting(ramFolder, source.name);
		ShowLoadStatus(`Folder held in RAM (${source.name}).`);
	}
	else
	{
		ShowLoadStatus("");
		await StartHosting(source.handle, source.name);
	}
}

const startBarElem = document.getElementById("startbar");
const startNameElem = document.getElementById("startname");

// A chosen source waits here until the user has set the memory options and pressed start
let pendingSource = null;

function SetPendingSource(newSource)
{
	pendingSource = newSource;
	startNameElem.textContent = newSource.name;
	startBarElem.hidden = false;
	startBarElem.scrollIntoView({ block: "nearest" });
	ShowSourceError("");
}

function ClearPendingSource()
{
	pendingSource = null;
	startBarElem.hidden = true;
}

document.getElementById("startbutton").addEventListener("click", () =>
{
	if (pendingSource)
		UseSource(pendingSource);
});

async function UseSource(newSource)
{
	source = newSource;

	try {
		await PrepareSource();
		ClearPendingSource();
		await AddRecent(newSource.kind, newSource.name, newSource.handle);
	}
	catch (err)
	{
		console.error("Unable to host source: ", err);
		ShowLoadStatus("");
		ShowSourceError(`Could not open '${newSource.name}': ${err.message || err}`);
	}
}

// Re-host the same source when a memory option changes. The SW re-uses this
// client's host name, so the URL already shown keeps working.
async function RestartIfHosting()
{
	if (!source || !hostName)
		return;

	try {
		await PrepareSource();
	}
	catch (err)
	{
		console.error("Unable to re-host source: ", err);
		ShowLoadStatus("");
		ShowSourceError(`Could not re-open '${source.name}': ${err.message || err}`);
	}
}

tabFolderButton.addEventListener("click", () => SelectSource("folder"));
tabZipButton.addEventListener("click", () => SelectSource("zip"));
zipRamCheckbox.addEventListener("change", () =>
{
	SyncZipRamControls();
	RestartIfHosting();
});
zipUnzipCheckbox.addEventListener("change", RestartIfHosting);
folderRamCheckbox.addEventListener("change", RestartIfHosting);
SyncZipRamControls();

// Use File System API if available
if (window.showDirectoryPicker)
{
	pickFolderButton.removeAttribute("hidden");
	pickFolderButton.addEventListener("click", async () =>
	{
		let folderHandle = null;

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

		SetPendingSource({
			kind: "folder",
			handle: folderHandle,
			name: folderHandle.name
		});
	});
}
else
{
	// If File System API not supported, fall back to file input with webkitdirectory attribute
	async function InitFileList()
	{
		// Use a polyfill to make these files look like the File System Access API
		let name = "";
		const fakeFolder = new Utils.FakeDirectory("");

		for (const file of inputFolderElem.files)
		{
			let pathStr = file.webkitRelativePath;

			// Every path begins with the folder name. Parse off the folder name from
			// the first path, and always remove the folder name from the path.
			let i = pathStr.indexOf("/");
			if (i !== -1)
			{
				if (!name)
					name = pathStr.substr(0, i);

				pathStr = pathStr.substr(i + 1);
			}

			// Add this file to the folder structure
			fakeFolder.AddFile(pathStr, file);
		}

		SetPendingSource({
			kind: "folder",
			handle: fakeFolder,
			name
		});
	};

	inputFolderElem.removeAttribute("hidden");
	inputFolderElem.addEventListener("change", InitFileList);

	// If browser has remembered file list, e.g. Firefox reloading page, init immediately
	if (inputFolderElem.files.length > 0)
		InitFileList();
}

// Zip source. Works in any browser with DecompressionStream support.
inputZipElem.addEventListener("change", () =>
{
	const file = inputZipElem.files[0];

	// Clear the input so choosing the same archive again still fires a change event
	inputZipElem.value = "";

	if (!file)
		return;

	SetPendingSource({
		kind: "zip",
		handle: file,
		name: file.name.replace(/\.zip$/i, "")
	});
});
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

// Recently browsed sources, so a click can re-open the last few folders and zips.
// Folder handles need permission re-granted from a user gesture, hence the button.
const RECENT_LIMIT = 5;
const recentElem = document.getElementById("recent");
const recentListElem = document.getElementById("recentlist");

let recentEntries = [];

async function LoadRecent()
{
	try {
		const stored = await Utils.storageGet("recent");
		recentEntries = Array.isArray(stored) ? stored.slice(0, RECENT_LIMIT) : [];
	}
	catch (err)
	{
		console.warn("Unable to read the recently browsed list: ", err);
	}

	RenderRecent();
}

function RenderRecent()
{
	recentElem.hidden = recentEntries.length === 0;
	recentListElem.replaceChildren();

	for (const entry of recentEntries)
	{
		const kindElem = document.createElement("span");
		kindElem.className = "recent-kind";
		kindElem.textContent = entry.kind === "zip" ? "ZIP" : "DIR";

		const nameElem = document.createElement("span");
		nameElem.className = "recent-name";
		nameElem.textContent = entry.name;

		const button = document.createElement("button");
		button.type = "button";
		button.title = `Serve '${entry.name}' again`;
		button.append(kindElem, nameElem);
		button.addEventListener("click", () => OpenRecent(entry));

		const item = document.createElement("li");
		item.className = "recent-item";
		item.append(button);

		recentListElem.append(item);
	}
}

// The webkitdirectory fallback produces a plain object that can't be stored
function CanRememberSource(kind, handle)
{
	if (kind === "folder")
		return typeof handle.isSameEntry === "function";

	return handle instanceof Blob;
}

async function AddRecent(kind, name, handle)
{
	if (!CanRememberSource(kind, handle))
		return;

	recentEntries = [
		{ kind, name, handle },
		...recentEntries.filter(entry => entry.kind !== kind || entry.name !== name)
	].slice(0, RECENT_LIMIT);

	RenderRecent();

	try {
		await Utils.storageSet("recent", recentEntries);
	}
	catch (err)
	{
		console.warn("Unable to save the recently browsed list: ", err);
	}
}

async function OpenRecent(entry)
{
	if (entry.kind === "folder" && entry.handle.requestPermission)
	{
		const permission = await entry.handle.requestPermission({ mode: "read" });

		if (permission !== "granted")
		{
			ShowSourceError(`Permission to read '${entry.name}' was denied.`);
			return;
		}
	}

	SelectSource(entry.kind);
	SetPendingSource({ kind: entry.kind, handle: entry.handle, name: entry.name });
}

document.getElementById("recentclear").addEventListener("click", () =>
{
	recentEntries = [];
	RenderRecent();
	Utils.storageSet("recent", []);
});

// Full-page preview: the hosted site in an iframe, with a bar showing its path
const previewElem = document.getElementById("preview");
const previewFrameElem = document.getElementById("previewframe");
const previewPathElem = document.getElementById("previewpath");
const previewOpenElem = document.getElementById("previewopen");
const previewBackElem = document.getElementById("previewback");
const previewForwardElem = document.getElementById("previewforward");

let previewBaseUrl = "";
let previewHistory = [];
let previewHistoryIndex = -1;

function UpdatePreviewPath()
{
	if (previewElem.hidden)
		return;

	let path = "/";

	try {
		const loc = previewFrameElem.contentWindow.location;
		const base = new URL(previewBaseUrl);

		path = loc.pathname.startsWith(base.pathname) ? "/" + loc.pathname.slice(base.pathname.length) : loc.pathname;
		path += loc.search + loc.hash;
	}
	catch
	{
		// Cross-origin page, so the path can't be read
	}

	if (document.activeElement !== previewPathElem)
		previewPathElem.value = path;
}

// The frame keeps its own list of visited pages: same-origin navigations are recorded on
// load, and back/forward re-load an entry. Native iframe history is not used because the
// frame starts on about:blank, which would otherwise count as a page to go back to.
function UpdatePreviewNav()
{
	previewBackElem.disabled = previewHistoryIndex <= 0;
	previewForwardElem.disabled = previewHistoryIndex >= previewHistory.length - 1;
}

function TrackPreviewEntry()
{
	let url = "";

	try {
		const href = previewFrameElem.contentWindow.location.href;
		url = href === "about:blank" ? "" : href;
	}
	catch
	{
		// Cross-origin page, so it can't be tracked
	}

	// Anything other than the current entry is a new step, e.g. a link clicked in the frame
	if (url && url !== previewHistory[previewHistoryIndex])
	{
		previewHistory.length = previewHistoryIndex + 1;
		previewHistory.push(url);
		previewHistoryIndex = previewHistory.length - 1;
	}
}

function PreviewGoBack()
{
	if (previewHistoryIndex <= 0)
		return;

	previewHistoryIndex--;
	previewFrameElem.src = previewHistory[previewHistoryIndex];
}

function PreviewGoForward()
{
	if (previewHistoryIndex >= previewHistory.length - 1)
		return;

	previewHistoryIndex++;
	previewFrameElem.src = previewHistory[previewHistoryIndex];
}

function OpenPreview()
{
	if (!hostName)
		return;

	previewBaseUrl = `${swScope}${hostName}/`;

	const startUrl = previewBaseUrl + (hasIndexHtml ? "index.html" : "");
	previewOpenElem.setAttribute("href", startUrl);
	previewPathElem.value = "/";
	previewHistory = [];
	previewHistoryIndex = -1;
	previewFrameElem.src = startUrl;
	previewElem.hidden = false;
	UpdatePreviewNav();
	document.body.classList.add("is-previewing");
}

function ClosePreview()
{
	previewElem.hidden = true;
	previewFrameElem.src = "about:blank";
	document.body.classList.remove("is-previewing");
}

previewFrameElem.addEventListener("load", () =>
{
	UpdatePreviewPath();
	TrackPreviewEntry();
	UpdatePreviewNav();
});

previewBackElem.addEventListener("click", PreviewGoBack);
previewForwardElem.addEventListener("click", PreviewGoForward);

previewPathElem.addEventListener("keydown", e =>
{
	if (e.key !== "Enter" || !previewBaseUrl)
		return;

	e.preventDefault();

	// Paths are always relative to the host root, so a leading / is not an origin path
	const path = previewPathElem.value.trim().replace(/^\/+/, "");
	previewFrameElem.src = new URL(path, previewBaseUrl).href;
});

document.getElementById("previewstart").addEventListener("click", OpenPreview);
document.getElementById("previewclose").addEventListener("click", ClosePreview);

document.addEventListener("keydown", e =>
{
	if (e.key === "Escape" && !previewElem.hidden)
		ClosePreview();
});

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
		
		let curFolderHandle = serveHandle;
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

// Restore the recently browsed list once every element and helper is in scope
LoadRecent();
