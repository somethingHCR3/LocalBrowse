
export async function RegisterSW()
{
	console.log("Registering service worker...");

	RequestPersistentStorage();

	try {
		const reg = await navigator.serviceWorker.register("sw.js", {
			scope: "./",
			// Never let the browser hand back a stored copy of the worker's imported
			// scripts: a stale copy would keep running the previous code.
			updateViaCache: "none"
		});
		console.info("Registered service worker on " + reg.scope);
	}
	catch (err)
	{
		console.warn("Failed to register service worker: ", err);
	}
}

// For timing out if the service worker does not respond.
// Note to avoid always breaking in the debugger with "Pause on caught exceptions enabled",
// it also returns a cancel function in case of success.
export function RejectAfterTimeout(ms, message)
{
	let timeoutId = -1;
	const promise = new Promise((resolve, reject) =>
	{
		timeoutId = self.setTimeout(() => reject(message), ms);
	});
	const cancel = (() => self.clearTimeout(timeoutId));
	return { promise, cancel };
}

export async function WaitForSWReady()
{
	const sw = navigator.serviceWorker;

	if (!sw || sw.controller)
		return;

	const controlled = new Promise(resolve =>
		sw.addEventListener("controllerchange", resolve, { once: true }));

	// A hard reload opens the page with no controller although the worker is already active,
	// and the worker does not take the page over again unless it is asked to
	const claimed = sw.ready.then(registration =>
	{
		if (sw.controller)
			return;

		registration.active.postMessage({ type: "claim" });
		return controlled;
	});

	// Allow for a first visit, where the worker only activates once the whole page is stored
	const timeout = RejectAfterTimeout(30000, "The service worker did not start. Reload the page and try again.");

	try
	{
		await Promise.race([claimed, timeout.promise]);
	}
	finally
	{
		timeout.cancel();
	}
}

export function PostToSW(o, transfer = [])
{
	navigator.serviceWorker.controller.postMessage(o, transfer);
}

const idbkvStore = IDBKeyVal.createStore("host-page", "host-store");

export function storageSet(key, val)
{
	return IDBKeyVal.set(key, val, idbkvStore);
}

export function storageGet(key)
{
	return IDBKeyVal.get(key, idbkvStore);
}

export function storageDelete(key)
{
	return IDBKeyVal.del(key, idbkvStore);
}

// File System Access API mini-polyfill for reading from webkitdirectory file list
class FakeFile {
	constructor(file)
	{
		this.kind = "file";
		this._file = file;
	}
	
	async getFile()
	{
		return this._file;
	}
}

export class FakeDirectory {
	constructor(name)
	{
		this.kind = "directory";
		this._name = name;
		
		this._folders = new Map();		// name -> FakeDirectory
		this._files = new Map();		// name -> FakeFile
	}

	// The File System Access API exposes the folder name, so the polyfill does too
	get name()
	{
		return this._name;
	}
	
	AddOrGetFolder(name)
	{
		let ret = this._folders.get(name);
		if (!ret)
		{
			ret = new FakeDirectory(name);
			this._folders.set(name, ret);
		}
		return ret;
	}
	
	AddFile(pathStr, file)
	{
		const parts = pathStr.split("/");
		let folder = this;
		
		for (let i = 0, len = parts.length - 1 /* skip last */; i < len; ++i)
		{
			folder = folder.AddOrGetFolder(parts[i]);
		}
		
		folder._files.set(parts[parts.length - 1], new FakeFile(file));
	}
	
	HasFile(name)
	{
		return this._files.has(name);
	}
	
	// File System Access API methods
	async getDirectoryHandle(name)
	{
		const ret = this._folders.get(name);
		if (!ret)
			throw new Error("not found");
		return ret;
	}
	
	async getFileHandle(name)
	{
		const ret = this._files.get(name);
		if (!ret)
			throw new Error("not found");
		return ret;
	}
	
	async *entries()
	{
		yield* this._folders.entries();
		yield* this._files.entries();
	}
};

// Ask the browser to keep this origin's storage, so the offline copy is not evicted when the
// device runs short of space. Browsers may decline; that is not an error.
async function RequestPersistentStorage()
{
	try
	{
		if (navigator.storage && navigator.storage.persist)
			await navigator.storage.persist();
	}
	catch (err)
	{
		console.warn("Unable to request persistent storage: ", err);
	}
}
