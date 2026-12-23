
// Simple offline support via Service Worker
const OFFLINE_CACHE_PREFIX = "localbrowse-offline-";
const OFFLINE_CACHE_NAME = OFFLINE_CACHE_PREFIX + SW_VERSION;
const OFFLINE_BUILD_CACHE_NAME = OFFLINE_CACHE_PREFIX + "build";

const FILE_LIST = [
	"appmanifest.json",
	"favicon.png",
	"favicon.svg",
	"idb-keyval.js",
	"index.css",
	"/",		// the root / path, alias for index.html
	"index.html",
	"app.js",
	"offline.js",
	"privacy-policy.html",
	"utils.js",
	"zip.js",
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

// What a good response for each cached file looks like. A failed online load usually still
// answers with something - a proxy notice, an error page, an empty body - and that must never
// replace the copy that already works offline.
const FILE_MARKERS = {
	"/": 'id="root"',
	"index.html": 'id="root"',
	"privacy-policy.html": "LocalBrowse"
};

const CACHED_PATHS = new Set(FILE_LIST.map(url => url.split("?")[0]));

// Path of a URL relative to the service worker scope, e.g. "app.js", or "/" for the root
function ScopePath(url)
{
	const scopePath = new URL(self.registration.scope).pathname;
	const path = new URL(url).pathname;

	if (!path.startsWith(scopePath))
		return null;

	const relative = path.slice(scopePath.length);
	return relative === "" ? "/" : relative;
}

// Cache key for a path, so a request with a query string still lands on the plain entry
function CacheKey(path)
{
	return self.registration.scope + (path === "/" ? "" : path);
}

async function IsUsableResponse(path, response)
{
	// A redirect means something else answered - a login page, a captive portal - and an
	// opaque or error response has no body worth caching
	if (!response || !response.ok || response.type !== "basic" || response.redirected)
		return false;

	const contentType = (response.headers.get("Content-Type") || "").toLowerCase();
	const isHtml = contentType.includes("text/html");

	if (path === "/" || path.endsWith(".html"))
	{
		if (!isHtml)
			return false;

		const marker = FILE_MARKERS[path];

		return !marker || (await response.clone().text()).includes(marker);
	}

	// Anything else arriving as a page is an error page standing in for the real file
	if (isHtml)
		return false;

	// A zero-length body means the download stopped part way
	return (await response.clone().blob()).size > 0;
}

// Called in "install" event to save files for offline support.
// The new copy is built in a scratch cache and only copied over once it is complete, so an
// install that fails part way - a flaky network, a proxy error page - cannot damage the copy
// that is keeping the page working offline right now.
async function SaveFilesToOfflineCache()
{
	const build = await caches.open(OFFLINE_BUILD_CACHE_NAME);

	try
	{
		console.log(`[SW] Saving ${FILE_LIST.length} files for use offline...`);

		// Check every file before writing any of them
		const responses = await Promise.all(FILE_LIST.map(async url =>
		{
			const response = await fetch(url, {
				cache: "no-store"               // bypass cache
			});

			if (!await IsUsableResponse(url, response))
				throw new Error(`unusable response for ${url}`);

			return response;
		}));

		await Promise.all(responses.map((response, i) => build.put(FILE_LIST[i], response)));

		// Complete, so it can replace the live copy
		const cache = await caches.open(OFFLINE_CACHE_NAME);

		for (const url of FILE_LIST)
		{
			const response = await build.match(url);

			if (response)
				await cache.put(url, response);
		}
	}
	catch (err)
	{
		console.error("[SW] Failed to save files for use offline, keeping the stored copy: ", err);
	}
	finally
	{
		await caches.delete(OFFLINE_BUILD_CACHE_NAME);
	}
}

// Whether this version's cache holds every file, i.e. it can stand in for the last one
async function OfflineCacheIsComplete()
{
	const cache = await caches.open(OFFLINE_CACHE_NAME);
	const cached = new Set((await cache.keys()).map(request => ScopePath(request.url)));

	return FILE_LIST.every(url => cached.has(url.split("?")[0]));
}

// Older caches are dropped once the new one is complete, so the files the page was using
// stay available right up to the point where a full replacement exists.
async function DropOldOfflineCaches()
{
	if (!await OfflineCacheIsComplete())
	{
		console.warn("[SW] Keeping the previous offline cache, the new one is not complete");
		return;
	}

	for (const name of await caches.keys())
	{
		if (name.startsWith(OFFLINE_CACHE_PREFIX) && name !== OFFLINE_CACHE_NAME)
			await caches.delete(name);
	}
}

// Called in "fetch" event to handle offline support.
// Cache-first: this page has to load whether the network is healthy, slow or gone, so the
// stored copy is served straight away and the network is only used to refresh it for next
// time. Nothing the network does can take the page away, because the page does not wait for it.
async function OfflineFetch(event)
{
	const request = event.request;
	const path = request.method === "GET" ? ScopePath(request.url) : null;

	// Anything that is not one of this page's own files is left to the network
	if (path === null || !CACHED_PATHS.has(path))
		return fetch(request);

	const cachedResponse = await MatchCachedFile(request);

	if (cachedResponse)
	{
		// Refresh for the next load, and put back anything the browser has trimmed
		KeepAlive(event, RefreshFromNetwork(path, request));
		KeepAlive(event, TopUpOfflineCache());

		return cachedResponse;
	}

	// Nothing stored yet, so this load does need the network
	const response = await RefreshFromNetwork(path, request);

	return response || OfflineUnavailableResponse(path);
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

// The stored copy of a file, from this version's cache or, if that is missing entries, from
// an older one: a slightly stale file is better than a page that cannot load.
async function MatchCachedFile(request)
{
	const cache = await caches.open(OFFLINE_CACHE_NAME);
	const cachedResponse = await cache.match(request, { ignoreSearch: true });

	if (cachedResponse)
		return cachedResponse;

	return await caches.match(request, { ignoreSearch: true });
}

// Fetch a file and, if the response really is that file, store it so the next load has it
async function RefreshFromNetwork(path, request)
{
	try
	{
		// The stored copy is only worth refreshing from the network itself: a body handed back
		// by the browser's HTTP cache can be older than the file it is meant to replace
		const response = await fetch(request, { cache: "no-store" });

		// A proxy notice, a login page or an empty body is no use to anyone: keep what we have
		if (!await IsUsableResponse(path, response))
		{
			console.warn(`[SW] Network answered '${path}' with something else, keeping the stored copy`);
			return null;
		}

		await RefreshCachedFile(path, response.clone());

		return response;
	}
	catch (err)
	{
		console.warn(`[SW] Network failed for '${request.url}'`, err);
		return null;
	}
}

// Keep the stored copy in step with the deployed files, once the response is known to be the
// file itself rather than something standing in for it.
async function RefreshCachedFile(path, response)
{
	try
	{
		const cache = await caches.open(OFFLINE_CACHE_NAME);
		await cache.put(CacheKey(path), response);
	}
	catch (err)
	{
		console.warn(`[SW] Unable to cache '${path}': `, err);
	}
}

// Browsers are free to trim stored files when space runs short, so put back anything that has
// gone missing. This is why an old install can heal itself instead of needing a new version.
async function TopUpOfflineCache()
{
	try
	{
		const cache = await caches.open(OFFLINE_CACHE_NAME);
		const cached = new Set((await cache.keys()).map(request => ScopePath(request.url)));
		const missing = FILE_LIST.filter(url => !cached.has(url.split("?")[0]));

		if (missing.length === 0)
			return;

		console.log(`[SW] Restoring ${missing.length} files missing from the offline cache`);

		for (const url of missing)
		{
			const response = await fetch(url, { cache: "no-store" });

			if (!await IsUsableResponse(url, response))
			{
				console.warn(`[SW] Unable to restore '${url}', the response is not that file`);
				continue;
			}

			await cache.put(url, response);
		}
	}
	catch (err)
	{
		console.warn("[SW] Unable to top up the offline cache: ", err);
	}
}

// Answer the page when it asks how much of it is stored for offline use
async function ReplyOfflineStatus(e)
{
	let stored = 0;

	try
	{
		const cache = await caches.open(OFFLINE_CACHE_NAME);
		const cached = new Set((await cache.keys()).map(request => ScopePath(request.url)));

		stored = FILE_LIST.filter(url => cached.has(url.split("?")[0])).length;
	}
	catch (err)
	{
		console.warn("[SW] Unable to read the offline cache: ", err);
	}

	const reply = { type: "offline-status", stored, total: FILE_LIST.length };

	if (e.ports.length > 0)
		e.ports[0].postMessage(reply);
	else
		e.source.postMessage(reply);
}

// Shown when a file is neither stored nor fetchable
function OfflineUnavailableResponse(path)
{
	const escapedPath = path.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

	return new Response(
		`<h1>Not available offline</h1><p>LocalBrowse has not stored <em>${escapedPath}</em> yet, and the network is not answering. Load this page once while online and it will keep working without a connection.</p>`,
		{
			status: 503,
			headers: { "Content-Type": "text/html; charset=utf-8" }
		});
}
