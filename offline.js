
// Simple offline support via Service Worker
const OFFLINE_CACHE_NAME = "localbrowse-offline-" + SW_VERSION;

const FILE_LIST = [
	"appmanifest.json",
	"favicon.png",
	"favicon.svg",
	"idb-keyval.js",
	"index.css",
	"/",		// the root / path, alias for index.html
	"index.html",
	"index.js",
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

// Called in "install" event to save files for offline support
async function SaveFilesToOfflineCache()
{
	try {
		console.log(`[SW] Saving ${FILE_LIST.length} files for use offline...`);

		// Fetch all files in file list
		const responses = await Promise.all(FILE_LIST.map(url => fetch(url, {
			cache: "no-store"		// bypass cache
		})));

		// Check every response OK
		if (!responses.every(r => r.ok))
			throw new Error(`non-ok response`);
		
		// Open cache and write all responses to cache
		const cache = await caches.open(OFFLINE_CACHE_NAME);
		await Promise.all(responses.map((response, i) => cache.put(FILE_LIST[i], response)));
	}
	catch (err)
	{
		console.error("[SW] Failed to save files for use offline: ", err);
	}
}

// Called in "fetch" event to handle offline support
async function OfflineFetch(request)
{
	// Network-first: always try the live server so a deployed change lands immediately,
	// and keep the cache for when the network is unavailable.
	try {
		const response = await fetch(request);

		if (request.method === "GET" && response.ok && new URL(request.url).origin === location.origin)
		{
			const cache = await caches.open(OFFLINE_CACHE_NAME);
			// Key on the URL: navigation requests can't be passed to cache.put directly
			cache.put(request.url, response.clone()).catch(() => {});
		}

		return response;
	}
	catch (err)
	{
		const cachedResponse = await caches.match(request, { ignoreSearch: true });

		if (cachedResponse)
			return cachedResponse;

		console.error(`[SW] Offline and not cached: ${request.url}`, err);
		throw err;
	}
}