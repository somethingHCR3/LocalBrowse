
// Bump this when shipped assets change: a new script makes the browser install a new
// service worker, which re-fills the offline cache (see offline.js).
const SW_VERSION = 27;

// Storage methods using idb-keyval, and basic offline support in offline.js
// The version in the URL keeps a new worker from running a stale copy of offline.js out of
// the browser's HTTP cache
importScripts("idb-keyval.js", "offline.js?v=" + SW_VERSION);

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

// Install & activate
self.addEventListener("install", e =>
{
	console.log("[SW] install");
	
	// Skip waiting to ensure files can be served on first run. Also save all files to
	// the offline cache for offline support on install.
	e.waitUntil(Promise.all([
		self.skipWaiting(),
		SaveFilesToOfflineCache()
	]));
});

self.addEventListener("activate", event =>
{
	console.log("[SW] activate");
	
	// Claim all clients so files can be served on first run, and drop the previous version's
	// offline cache now that this one holds every file
	event.waitUntil(Promise.all([
		clients.claim(),
		DropOldOfflineCaches()
	]));
});

// Listen for messages from clients
self.addEventListener("message", e =>
{
	switch (e.data.type) {
	case "host-start":
		e.waitUntil(StartHost(e));
		break;
	case "host-stop":
		e.waitUntil(StopHost(e));
		break;
	case "host-list":
		e.waitUntil(ReplyHostList(e));
		break;
	case "offline-status":
		e.waitUntil(ReplyOfflineStatus(e));
		break;
	default:
		console.warn(`[SW] Unknown message '${e.data.type}'`);
		break;
	}
});

// A tab can run several hosts at once, so each host is stored under its own name with the
// client that serves it. Hosts whose page has gone are dropped, which frees their name.
async function ReadHosts()
{
	const liveIds = new Set(
		(await self.clients.matchAll({ includeUncontrolled: true })).map(client => client.id)
	);
	const hosts = new Map();

	for (const key of await storageKeys())
	{
		const record = await storageGet(key);

		if (!record || typeof record !== "object" || !liveIds.has(record.clientId))
		{
			await storageDelete(key);
			continue;
		}

		hosts.set(key, record);
	}

	return hosts;
}

// Newest first, so the page can list the most recently started host at the top.
async function HostList()
{
	const hosts = await ReadHosts();

	return [...hosts]
		.map(([hostName, record]) => ({
			hostName,
			name: record.name || hostName,
			hasIndexHtml: Boolean(record.hasIndexHtml),
			startedAt: record.startedAt || 0
		}))
		.sort((a, b) => b.startedAt - a.startedAt);
}

async function BroadcastHosts()
{
	const hosts = await HostList();

	for (const client of await self.clients.matchAll({ includeUncontrolled: true }))
		client.postMessage({ type: "hosts-changed", hosts });
}

// Client wants to start hosting another source
async function StartHost(e)
{
	const clientId = e.source.id;
	const hosts = await ReadHosts();

	// A restart after changing a memory option passes its name back, so the URL stays the
	// same. Anything else takes the lowest free name: host, host2, host3...
	let hostName = e.data.hostName;

	if (!hostName || (hosts.has(hostName) && hosts.get(hostName).clientId !== clientId))
	{
		hostName = "host";

		for (let i = 2; hosts.has(hostName); i++)
			hostName = "host" + i;
	}

	const existing = hosts.get(hostName);

	await storageSet(hostName, {
		clientId,
		name: e.data.name || hostName,
		hasIndexHtml: Boolean(e.data.hasIndexHtml),
		startedAt: existing ? existing.startedAt : Date.now()
	});

	const reply = { type: "start-ok", hostName, scope: self.registration.scope };

	if (e.ports.length > 0)
		e.ports[0].postMessage(reply);
	else
		e.source.postMessage(reply);

	await BroadcastHosts();
}

// A host can be stopped from any tab, including one that did not start it.
async function StopHost(e)
{
	if (!e.data.hostName)
		return;

	await storageDelete(e.data.hostName);
	await BroadcastHosts();
}

async function ReplyHostList(e)
{
	const hosts = await HostList();

	if (e.ports.length > 0)
		e.ports[0].postMessage({ type: "host-list", hosts });
}

// Main fetch event
self.addEventListener("fetch", e =>
{
	// Request to different origin: pass-through
	if (new URL(e.request.url).origin !== location.origin)
		return;
	
	// Check request in SW scope - should always be the case but check anyway
	const swScope = self.registration.scope;
	if (!e.request.url.startsWith(swScope))
		return;
	
	// Check this is a host URL, e.g. "host/", "host2/"...
	const scopeRelativeUrl = e.request.url.substr(swScope.length);
	const scopeUrlMatch = /^host\d*\//.exec(scopeRelativeUrl);
	if (!scopeUrlMatch)
	{
		// Not part of a host URL. Try respond using offline cache if possible.
		e.respondWith(OfflineFetch(e));
		return;
	}
	
	// Strip host name from URL and get the URL within the host
	const hostUrl = scopeUrlMatch[0];
	const hostName = hostUrl.substr(0, hostUrl.length - 1);
	const hostRelativeUrl = scopeRelativeUrl.substr(hostUrl.length);
	
	e.respondWith(HostFetch(hostName, hostRelativeUrl));
});

async function HostFetch(hostName, url)
{
	// Look up the client that serves this host name.
	const record = await storageGet(hostName);
	if (!record)
		return HostNotFoundResponse(hostName);

	const client = await self.clients.get(record.clientId);
	if (!client)
	{
		// The page that served this host is gone, so stop listing it
		await storageDelete(hostName);
		return ClientNotFoundResponse(hostName);
	}
	
	// Create a MessageChannel for the client to send a reply.
	// Wrap it in a promise so the response can be awaited.
	const messageChannel = new MessageChannel();
	const responsePromise = new Promise((resolve, reject) =>
	{
		messageChannel.port1.onmessage = (e =>
		{
			if (e.data.type === "ok")
				resolve(e.data.file);
			else
				reject();
		});
	});
	
	// Post to the client to ask it to provide this file.
	client.postMessage({
		type: "fetch",
		hostName,
		url,
		port: messageChannel.port2
	}, [messageChannel.port2]);
	
	try {
		// Wait for the client to reply, and then serve the file it provided.
		// Note ensure caching is disabled; we want to make sure every request
		// is re-loaded from disk.
		const file = await responsePromise;
		return new Response(file, {
			status: 200,
			statusText: "OK",
			headers: { "Cache-Control": "no-store" }
		});
	}
	catch (err)
	{
		return FetchFailedResponse(hostName, url);
	}
}

// Error responses
function HostNotFoundResponse(hostName)
{
	return new Response(`<h1>Host not found</h1><p>The host '<em>${hostName}</em>' does not appear to be running. Make sure you have chosen a folder to serve. Alternatively you might have closed the host's browser tab.</p>`, {
		status: 404,
		statusText: "Not Found",
		headers: { "Content-Type": "text/html" }
	});
}

function ClientNotFoundResponse(hostName)
{
	return new Response(`<h1>Client not found</h1><p>A client for the host '<em>${hostName}</em>' does not appear to be running. You might have closed its browser tab.</p>`, {
		status: 404,
		statusText: "Not Found",
		headers: { "Content-Type": "text/html" }
	});
}

function FetchFailedResponse(hostName, url)
{
	return new Response(`<h1>File not found</h1><p>The host '<em>${hostName}</em>' was not able to return a file for the path '<em>${url}</em>'. Check the file exists in the folder you chose to serve.`, {
		status: 404,
		statusText: "Not Found",
		headers: { "Content-Type": "text/html" }
	});
}