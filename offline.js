
// Simple offline support via Service Worker
const OFFLINE_CACHE_PREFIX = "localbrowse-offline-";
const OFFLINE_CACHE_NAME = OFFLINE_CACHE_PREFIX + SW_VERSION;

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

// Called in "install" event to save files for offline support
async function SaveFilesToOfflineCache()
{
	const cache = await caches.open(OFFLINE_CACHE_NAME);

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

		await Promise.all(responses.map((response, i) => cache.put(FILE_LIST[i], response)));
	}
	catch (err)
	{
		// Drop whatever did land: a half-filled cache would answer for files that the last
		// good cache still has, so the previous version's cache is left to serve the page.
		console.error("[SW] Failed to save files for use offline: ", err);
		await caches.delete(OFFLINE_CACHE_NAME);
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

// Called in "fetch" event to handle offline support
async function OfflineFetch(request)
{
	const path = request.method === "GET" ? ScopePath(request.url) : null;
	const isOwnFile = path !== null && CACHED_PATHS.has(path);

	// Network-first: always try the live server so a deployed change lands immediately,
	// and keep the cache for when the network is unavailable.
	try
	{
		const response = await fetch(request);

		// The page's own files always have a good copy in the cache, so a response that is not
		// really that file - a proxy error page, a login page, a captive portal - is no better
		// than being offline. Those fall through to the cache instead of reaching the page.
		if (!isOwnFile || await IsUsableResponse(path, response))
		{
			if (isOwnFile)
				RefreshCachedFile(path, response.clone());

			return response;
		}

		console.warn(`[SW] Network answered '${path}' with something else, using the offline copy`);
	}
	catch (err)
	{
		console.warn(`[SW] Network failed for '${request.url}', using the offline copy`, err);
	}

	// This version's cache first, then any older one still hanging about
	const ownCache = await caches.open(OFFLINE_CACHE_NAME);
	const cachedResponse = await ownCache.match(request, { ignoreSearch: true })
		|| await caches.match(request, { ignoreSearch: true });

	if (cachedResponse)
		return cachedResponse;

	console.error(`[SW] Offline and not cached: ${request.url}`);
	throw new Error(`[SW] Offline and not cached: ${request.url}`);
}

// Keep the cached copy in step with the deployed files, once the response is known to be
// the file itself rather than something standing in for it.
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
