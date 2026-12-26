// Service worker for LocalBrowse. A source picked in the page is hosted under /host<N>/, and
// every request below that path is answered by the page that owns the host: it reads the file
// from the picked folder or archive. Nothing is uploaded, and nothing is stored here except
// which host each page is running.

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

// Install & activate: take over straight away so a host started on the first visit works
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));

self.addEventListener("activate", event => event.waitUntil(Promise.all([
	self.clients.claim(),
	DeleteOldCaches()
])));

// An earlier version kept a copy of the page for offline use. That is gone, so clear the
// caches it left behind rather than holding on to the space for ever.
async function DeleteOldCaches()
{
	for (const name of await caches.keys())
	{
		if (name.startsWith("localbrowse-offline-"))
			await caches.delete(name);
	}
}

self.addEventListener("message", event =>
{
	switch (event.data?.type) {
	case "host-start":
		event.waitUntil(StartHost(event));
		break;
	case "host-stop":
		event.waitUntil(StopHost(event));
		break;
	case "host-list":
		event.waitUntil(ReplyHostList(event));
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

// Main fetch event. Only host URLs are intercepted: this page's own files are left to the
// network, so nothing about loading LocalBrowse depends on the service worker.
self.addEventListener("fetch", event =>
{
	const url = new URL(event.request.url);

	if (url.origin !== self.location.origin)
		return;

	const scopePath = new URL(self.registration.scope).pathname;

	if (!url.pathname.startsWith(scopePath))
		return;

	const match = HOST_PATH.exec(url.pathname.slice(scopePath.length));

	if (!match)
		return;

	// "/host" without the slash: relative links in the listing would resolve one level up
	if (match[2] === undefined)
	{
		event.respondWith(RedirectResponse(event.request));
		return;
	}

	event.respondWith(HostFetch(event, match[1], match[2]));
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
