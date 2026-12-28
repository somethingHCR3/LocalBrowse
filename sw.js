// Service worker for LocalBrowse. It keeps a copy of the page so it opens with no network at
// all, and it hosts the sources picked in the page under /host<N>/. A host request is answered
// by the page that owns the host, which reads the file from the picked folder or archive;
// nothing is uploaded, and the only other thing kept here is which hosts are running.

// Host records live in IndexedDB, using the same idb-keyval build the page loads.
importScripts("idb-keyval.js");

const idbkvStore = IDBKeyVal.createStore("service-worker-db", "service-worker-store");

function storageSet(key, val)
{
	return IDBKeyVal.set(key, val, idbkvStore);
}

function storageGet(key)
{
	return IDBKeyVal.get(key, idbkvStore);
}

function storageDelete(key)
{
	return IDBKeyVal.del(key, idbkvStore);
}

function storageKeys()
{
	return IDBKeyVal.keys(idbkvStore);
}

// Host names are "host", "host2", "host3"... and map straight onto the served path
const HOST_NAME = /^host\d*$/;

// "/host2/sub/page.html" below the scope gives host "host2" and path "sub/page.html". A bare
// "/host2" has no path, and is redirected so relative links resolve under the host root.
const HOST_PATH = /^(host\d*)(?:\/(.*))?$/;

// A page that closes or hangs mid-request would otherwise leave the fetch pending forever
const CLIENT_TIMEOUT_MS = 30000;

// ---- Offline copy of the page -------------------------------------------------------------

// Bump this when an asset in APP_ASSETS is added or removed. The cache is named after this
// number, so a new worker builds a fresh copy and activate drops the previous one. Changing
// only the contents of a file needs no bump: the stored copy is refreshed from the network
// the next time it is served.
const OFFLINE_VERSION = 1;
const OFFLINE_CACHE_PREFIX = "localbrowse-offline-";
const OFFLINE_CACHE = OFFLINE_CACHE_PREFIX + OFFLINE_VERSION;

// Everything the page needs to run with no network at all. app.js already bundles src/, zip.js,
// utils.js and mime.js, so only the files the page fetches directly are listed here.
const APP_ASSETS = [
	"/",			// the root URL, which serves index.html
	"index.html",
	"index.css",
	"app.js",
	"idb-keyval.js",
	"appmanifest.json",
	"favicon.png",
	"favicon.svg",
	"privacy-policy.html",
	"fonts/Archivo-400-latin-ext.woff2",
	"fonts/Archivo-400-latin.woff2",
	"fonts/Archivo-500-latin-ext.woff2",
	"fonts/Archivo-500-latin.woff2",
	"fonts/Archivo-600-latin-ext.woff2",
	"fonts/Archivo-600-latin.woff2",
	"fonts/Archivo-700-latin-ext.woff2",
	"fonts/Archivo-700-latin.woff2",
	"fonts/IBMPlexMono-400-latin-ext.woff2",
	"fonts/IBMPlexMono-400-latin.woff2",
	"fonts/IBMPlexMono-500-latin-ext.woff2",
	"fonts/IBMPlexMono-500-latin.woff2",
	"fonts/IBMPlexMono-600-latin-ext.woff2",
	"fonts/IBMPlexMono-600-latin.woff2",
	"fonts/Newsreader-400-latin-ext.woff2",
	"fonts/Newsreader-400-latin.woff2",
	"fonts/Newsreader-500-latin-ext.woff2",
	"fonts/Newsreader-500-latin.woff2",
	"fonts/Newsreader-600-latin-ext.woff2",
	"fonts/Newsreader-600-latin.woff2",
	"fonts/Newsreader-700-latin-ext.woff2",
	"fonts/Newsreader-700-latin.woff2",
];

// A response only replaces a stored file if it really is that file. A proxy notice, a login
// page or a captive portal answers with HTML, so the HTML files are checked for a marker, and
// every other file is rejected if it arrives as HTML or with an empty body.
const APP_MARKERS = {
	"/": 'id="root"',
	"index.html": 'id="root"',
	"privacy-policy.html": "LocalBrowse"
};

const CACHED_PATHS = new Set(APP_ASSETS);

// Install & activate. A new worker only takes over once every file is stored, so a failed
// install - a flaky network, a proxy error page - leaves the copy that is working in place.
self.addEventListener("install", event => event.waitUntil(Install()));
self.addEventListener("activate", event => event.waitUntil(Activate()));

async function Install()
{
	await Precache();
	await self.skipWaiting();
}

async function Activate()
{
	await self.clients.claim();

	// Older copies are dropped only now that this version holds every file
	for (const name of await caches.keys())
	{
		if (name.startsWith(OFFLINE_CACHE_PREFIX) && name !== OFFLINE_CACHE)
			await caches.delete(name);
	}
}

// Fetch every file and check it before storing any of them: a half-written cache would break
// the page offline exactly when it is needed.
async function Precache()
{
	// Stored files are overwritten only after every one of them has been checked, so an
	// install that fails part way leaves the copy this page is already using untouched
	const cache = await caches.open(OFFLINE_CACHE);

	const responses = await Promise.all(APP_ASSETS.map(async asset =>
	{
		const response = await fetch(AssetUrl(asset), { cache: "no-store" });

		if (!await IsUsableResponse(asset, response))
			throw new Error(`Unusable response for ${asset}`);

		return response;
	}));

	await Promise.all(APP_ASSETS.map((asset, i) => cache.put(CacheKey(asset), responses[i])));

	console.log(`[SW] Stored ${APP_ASSETS.length} files for offline use`);
}

// Path of a URL relative to the service worker scope, e.g. "app.js", or "/" for the root
function ScopePath(url)
{
	const scopePath = new URL(self.registration.scope).pathname;
	const path = new URL(url).pathname;

	if (!path.startsWith(scopePath))
		return null;

	return path.slice(scopePath.length) || "/";
}

// Absolute URL for an app asset, resolved against the scope so a deployment in a subfolder works
function AssetUrl(asset)
{
	return new URL(asset === "/" ? "" : asset, self.registration.scope).href;
}

// Cache key for an app path, so a request with a query string still lands on the plain entry
function CacheKey(path)
{
	return AssetUrl(path);
}

async function IsUsableResponse(asset, response)
{
	if (!response || !response.ok || response.type !== "basic")
		return false;

	const path = asset.split("?")[0];
	const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
	const isHtml = contentType.includes("text/html");

	if (path === "/" || path.endsWith(".html"))
	{
		if (!isHtml)
			return false;

		const marker = APP_MARKERS[path];

		return !marker || (await response.clone().text()).includes(marker);
	}

	// Anything else arriving as a page is an error page standing in for the real file
	if (isHtml)
		return false;

	// A zero-length body means the download stopped part way
	return (await response.clone().blob()).size > 0;
}

// Fetch a file and, if the response really is that file, store it so the next load has it
async function FetchAndCache(asset)
{
	try
	{
		const response = await fetch(AssetUrl(asset), { cache: "no-store" });

		if (!await IsUsableResponse(asset, response))
		{
			console.warn(`[SW] Skipping '${asset}': the network answered with something else`);
			return null;
		}

		const cache = await caches.open(OFFLINE_CACHE);
		await cache.put(CacheKey(asset), response.clone());

		return response;
	}
	catch (err)
	{
		console.warn(`[SW] Unable to fetch '${asset}': `, err);
		return null;
	}
}

// The stored page answers straight away; the network is only used to refresh it for next time.
// A load must never wait for the network: this page has to work when the connection is slow,
// metered or gone. A deployed change therefore lands on the second load.
async function AppFetch(event, path)
{
	const request = event.request;

	if (request.method !== "GET" || !CACHED_PATHS.has(path))
		return fetch(request);

	const cache = await caches.open(OFFLINE_CACHE);
	const cached = await cache.match(request, { ignoreSearch: true });

	if (cached)
	{
		KeepAlive(event, FetchAndCache(path));

		// Browsers trim stored files when space runs short, so a navigation puts back
		// anything that has gone missing instead of leaving a cache that never heals
		if (request.mode === "navigate")
			KeepAlive(event, TopUpCache());

		return cached;
	}

	return await FetchAndCache(path) || OfflineUnavailableResponse(path);
}

// Background work must not be able to take the response down with it
function KeepAlive(event, promise)
{
	try
	{
		event.waitUntil(promise.catch(() => {}));
	}
	catch (err)
	{
		console.warn("[SW] Unable to keep background work alive: ", err);
	}
}

async function TopUpCache()
{
	try
	{
		const cache = await caches.open(OFFLINE_CACHE);
		const stored = new Set((await cache.keys()).map(request => ScopePath(request.url)));
		const missing = APP_ASSETS.filter(asset => !stored.has(asset));

		for (const asset of missing)
			await FetchAndCache(asset);
	}
	catch (err)
	{
		console.warn("[SW] Unable to top up the offline copy: ", err);
	}
}

async function OfflineStatus()
{
	const cache = await caches.open(OFFLINE_CACHE);
	const stored = new Set((await cache.keys()).map(request => ScopePath(request.url)));

	return {
		stored: APP_ASSETS.filter(asset => stored.has(asset)).length,
		total: APP_ASSETS.length
	};
}

async function ReplyOfflineStatus(event)
{
	let status = { stored: 0, total: APP_ASSETS.length };

	try
	{
		status = await OfflineStatus();
	}
	catch (err)
	{
		console.warn("[SW] Unable to read the offline copy: ", err);
	}

	const reply = { type: "offline-status", ...status };

	if (event.ports.length > 0)
		event.ports[0].postMessage(reply);
	else
		event.source?.postMessage(reply);
}

self.addEventListener("message", event =>
{
	switch (event.data?.type) {
	case "claim":
		event.waitUntil(self.clients.claim());
		break;
	case "host-start":
		event.waitUntil(StartHost(event));
		break;
	case "host-stop":
		event.waitUntil(StopHost(event));
		break;
	case "host-list":
		event.waitUntil(ReplyHostList(event));
		break;
	case "offline-status":
		event.waitUntil(ReplyOfflineStatus(event));
		break;
	default:
		console.warn(`[SW] Unknown message '${event.data?.type}'`);
		break;
	}
});

// Starting and stopping both read the host table and then write to it, so they take turns.
// Without this, two tabs starting at once can both pick the same free name.
let hostLock = Promise.resolve();

function WithHostLock(task)
{
	const result = hostLock.then(task, task);
	hostLock = result.then(() => {}, () => {});

	return result;
}

// Every host is stored under its own name together with the client that serves it. Entries
// whose page has gone are dropped, which frees the name for the next start.
async function ReadHosts()
{
	const liveIds = new Set(
		(await self.clients.matchAll({ includeUncontrolled: true })).map(client => client.id)
	);
	const hosts = new Map();

	for (const key of await storageKeys())
	{
		const record = await storageGet(key);

		if (!IsLiveHost(key, record, liveIds))
		{
			await storageDelete(key);
			continue;
		}

		hosts.set(key, record);
	}

	return hosts;
}

function IsLiveHost(hostName, record, liveIds)
{
	return typeof hostName === "string"
		&& HOST_NAME.test(hostName)
		&& Boolean(record)
		&& typeof record === "object"
		&& liveIds.has(record.clientId);
}

// Newest first, so the page can put the most recently started host at the top
async function HostList()
{
	return [...(await ReadHosts())]
		.map(([hostName, record]) => ({
			hostName,
			name: record.name || hostName,
			startedAt: record.startedAt || 0
		}))
		.sort((a, b) => b.startedAt - a.startedAt || a.hostName.localeCompare(b.hostName));
}

async function BroadcastHosts()
{
	const hosts = await HostList();

	for (const client of await self.clients.matchAll({ includeUncontrolled: true }))
		client.postMessage({ type: "hosts-changed", hosts });
}

// Client wants to start hosting a source
async function StartHost(event)
{
	const clientId = event.source?.id;

	if (!clientId)
		return;

	let reply;

	try
	{
		reply = { type: "start-ok", hostName: await WithHostLock(() => AllocateHost(event.data, clientId)) };
	}
	catch (err)
	{
		console.error("[SW] Unable to start a host: ", err);
		reply = { type: "start-error", message: "The service worker could not record the new host." };
	}

	if (event.ports.length > 0)
		event.ports[0].postMessage(reply);
	else
		event.source.postMessage(reply);

	if (reply.type === "start-ok")
		await BroadcastHosts();
}

async function AllocateHost(data, clientId)
{
	const hosts = await ReadHosts();

	// A restart after changing a memory option passes its name back, so the address stays
	// the same. Anything else takes the lowest free name: host, host2, host3...
	const requested = typeof data.hostName === "string" ? data.hostName : "";
	const canReuse = HOST_NAME.test(requested)
		&& (!hosts.has(requested) || hosts.get(requested).clientId === clientId);
	const hostName = canReuse ? requested : LowestFreeHostName(hosts);
	const existing = hosts.get(hostName);

	await storageSet(hostName, {
		clientId,
		name: typeof data.name === "string" && data.name ? data.name : hostName,
		startedAt: existing ? existing.startedAt : Date.now()
	});

	return hostName;
}

function LowestFreeHostName(hosts)
{
	let hostName = "host";

	for (let i = 2; hosts.has(hostName); ++i)
		hostName = "host" + i;

	return hostName;
}

// A host can be stopped from any tab, including one that did not start it
async function StopHost(event)
{
	const hostName = event.data?.hostName;

	if (typeof hostName !== "string" || !HOST_NAME.test(hostName))
		return;

	await WithHostLock(() => storageDelete(hostName));
	await BroadcastHosts();
}

async function ReplyHostList(event)
{
	const hosts = await HostList();

	if (event.ports.length > 0)
		event.ports[0].postMessage({ type: "host-list", hosts });
}

// Main fetch event. Host URLs are answered by the page that owns them; this page's own files
// come from the offline copy. Anything else is left to the network.
self.addEventListener("fetch", event =>
{
	if (new URL(event.request.url).origin !== self.location.origin)
		return;

	const path = ScopePath(event.request.url);

	if (path === null)
		return;

	const host = HOST_PATH.exec(path);

	if (!host)
	{
		event.respondWith(AppFetch(event, path));
		return;
	}

	// "/host" without the slash: relative links in the listing would resolve one level up
	if (host[2] === undefined)
	{
		event.respondWith(RedirectResponse(event.request));
		return;
	}

	event.respondWith(HostFetch(event, host[1], host[2]));
});

async function HostFetch(event, hostName, hostPath)
{
	const request = event.request;

	if (request.method !== "GET" && request.method !== "HEAD")
		return ErrorResponse(405, "Method not allowed", "LocalBrowse serves files with GET and HEAD only.", { Allow: "GET, HEAD" });

	const record = await storageGet(hostName);

	if (!record || typeof record !== "object")
		return ErrorResponse(404, "Host not running", `The address '/${hostName}/' does not belong to a source that is hosting right now. Choose a folder or archive in LocalBrowse and start hosting it.`);

	const client = await self.clients.get(record.clientId);

	if (!client)
	{
		// The page that served this host is gone, so stop listing it
		event.waitUntil(PruneHost(hostName));

		return ErrorResponse(404, "Host stopped", `The LocalBrowse page that was serving '/${hostName}/' is not open any more. Open it and start the source again.`);
	}

	const reply = await AskClient(client, hostName, hostPath);

	switch (reply?.type) {
	case "file":
		return FileResponse(request, reply.file);

	case "redirect":
		return RedirectResponse(request);

	case "error":
		return ErrorResponse(reply.status || 500, "Cannot serve this file", reply.message || "The page serving this host could not read the file.");

	default:
		return ErrorResponse(504, "No answer from the page", `The LocalBrowse page serving '/${hostName}/' did not answer in time. It may be busy or unresponsive.`);
	}
}

async function PruneHost(hostName)
{
	await storageDelete(hostName);
	await BroadcastHosts();
}

// Ask the page that owns this host to read the file. The page answers with the file, with a
// redirect to add a trailing slash, or with an error status and message.
function AskClient(client, hostName, hostPath)
{
	const channel = new MessageChannel();

	const reply = new Promise((resolve, reject) =>
	{
		channel.port1.onmessage = event => { channel.port1.close(); resolve(event.data); };
		channel.port1.onmessageerror = () => { channel.port1.close(); reject(new Error("Unreadable reply")); };
	});

	client.postMessage({ type: "fetch", hostName, path: hostPath, port: channel.port2 }, [channel.port2]);

	const timeout = new Promise(resolve => setTimeout(() => resolve(null), CLIENT_TIMEOUT_MS));

	return Promise.race([reply, timeout]).catch(err =>
	{
		console.warn("[SW] The page did not answer with a file: ", err);
		return null;
	});
}

// Serve a file the page handed over, with its type, byte ranges and HEAD support
function FileResponse(request, file)
{
	const size = file.size;
	const headers = new Headers({
		"Content-Type": file.type || "application/octet-stream",
		"Cache-Control": "no-store",
		"Accept-Ranges": "bytes"
	});

	const range = request.headers.get("Range");
	const span = range === null ? null : ParseRange(range, size);

	if (span === "invalid")
	{
		headers.set("Content-Range", `bytes */${size}`);
		return new Response(null, { status: 416, headers });
	}

	if (span)
	{
		headers.set("Content-Range", `bytes ${span.start}-${span.end}/${size}`);
		return BodyResponse(request, file.slice(span.start, span.end + 1), 206, headers);
	}

	return BodyResponse(request, file, 200, headers);
}

function BodyResponse(request, body, status, headers)
{
	// A HEAD request is answered by the same headers without a body
	if (request.method === "HEAD")
		return new Response(null, { status, headers });

	return new Response(body, { status, headers });
}

// Single "bytes=" ranges, which is what browsers ask for when seeking audio or video. Any other
// form is answered with the whole file, as RFC 9110 allows.
function ParseRange(value, size)
{
	const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());

	if (!match || (match[1] === "" && match[2] === ""))
		return null;

	let start;
	let end;

	if (match[1] === "")
	{
		// "bytes=-500" means the last 500 bytes
		start = Math.max(0, size - Number(match[2]));
		end = size - 1;
	}
	else
	{
		start = Number(match[1]);
		end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
	}

	if (start > end || start >= size)
		return "invalid";

	return { start, end };
}

function RedirectResponse(request)
{
	const target = new URL(request.url);

	if (!target.pathname.endsWith("/"))
		target.pathname += "/";

	target.hash = "";

	return Response.redirect(target.href, 301);
}

// Shown when a file is neither stored nor fetchable
function OfflineUnavailableResponse(path)
{
	return ErrorResponse(503, "Not available offline", `This page has not stored '${path}' yet, and the network is not answering. Load it once while online and it will work without a connection.`);
}

// Error pages carry no source content, so they escape everything interpolated into them - a
// path from the request must not be able to inject markup into the page.
function ErrorResponse(status, title, message, extraHeaders = {})
{
	const code = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
	const body = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${EscapeHtml(title)}</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px;background:#f1ebdf;color:#19211c;font:16px/1.6 system-ui,"Helvetica Neue",Arial,sans-serif}
main{max-width:560px;padding:32px;background:#faf6ec;border:1px solid #19211c;border-radius:5px;box-shadow:8px 8px 0 rgba(25,33,28,.1)}
.status{margin:0 0 12px;color:#9d2f17;font:500 10px/1.4 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.14em;text-transform:uppercase}
h1{margin:0 0 12px;font:600 26px/1.1 Georgia,"Times New Roman",serif;letter-spacing:-.03em}
p.message{margin:0;color:#3f4942;overflow-wrap:anywhere}
</style>
</head>
<body>
<main>
<p class="status">${code} &middot; LocalBrowse</p>
<h1>${EscapeHtml(title)}</h1>
<p class="message">${EscapeHtml(message)}</p>
</main>
</body>
</html>`;

	return new Response(body, {
		status: code,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			...extraHeaders
		}
	});
}

function EscapeHtml(value)
{
	return String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
}
