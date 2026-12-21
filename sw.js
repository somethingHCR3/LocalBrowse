
// Bump this when shipped assets change: a new script makes the browser install a new
// service worker, which re-fills the offline cache (see offline.js).
const SW_VERSION = 13;

// Storage methods using idb-keyval, and basic offline support in offline.js
importScripts("idb-keyval.js", "offline.js");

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
	
	// On activation, claim all clients so we can start serving files on first run
	event.waitUntil(clients.claim());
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
	default:
		console.warn(`[SW] Unknown message '${e.data.type}'`);
		break;
	}
});

// Client wants to start hosting
async function StartHost(e)
{
	const clientId = e.source.id;

	// Drop host names whose page has gone, so their names can be reused, and note which
	// names are still taken. A name in use by another live tab must never be reused.
	const liveIds = new Set(
		(await self.clients.matchAll({ includeUncontrolled: true })).map(client => client.id)
	);
	const takenNames = new Set();
	let ownName = null;

	for (const key of await storageKeys())
	{
		const ownerId = await storageGet(key);

		if (ownerId === clientId)
		{
			ownName = key;
			continue;
		}

		if (liveIds.has(ownerId))
			takenNames.add(key);
		else
			await storageDelete(key);
	}

	// Keep this client's existing name so re-hosting leaves the URL alone, otherwise take
	// the lowest free name: host, host2, host3...
	let hostName = ownName;

	if (!hostName)
	{
		hostName = "host";

		for (let i = 2; takenNames.has(hostName); i++)
			hostName = "host" + i;
	}
	
	// Write the host name to storage mapped to the client ID hosting it.
	await storageSet(hostName, clientId);
	
	// Tell client it's now hosting.
	e.source.postMessage({
		type: "start-ok",
		hostName,
		scope: self.registration.scope
	});
}

// When a host tab is closed, clean up its host name from storage. Only if it is still
// the tab's own name, so a late message cannot free a name another tab has taken.
async function StopHost(e)
{
	if (await storageGet(e.data.hostName) === e.source.id)
		await storageDelete(e.data.hostName);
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
		e.respondWith(OfflineFetch(e.request));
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
	// Look up client from the host name.
	const clientId = await storageGet(hostName);
	if (!clientId)
		return HostNotFoundResponse(hostName);
	
	const client = await self.clients.get(clientId);
	if (!client)
		return ClientNotFoundResponse(hostName);
	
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