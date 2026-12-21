// Minimal ZIP reader. Parses the central directory and inflates entries with
// DecompressionStream, so browsing an archive needs no third-party library.

const EOCD_SIG = 0x06054b50;
const ZIP64_EOCD_SIG = 0x06064b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

const MIME_TYPES = {
	html: "text/html",
	htm: "text/html",
	js: "text/javascript",
	mjs: "text/javascript",
	cjs: "text/javascript",
	css: "text/css",
	json: "application/json",
	map: "application/json",
	webmanifest: "application/manifest+json",
	wasm: "application/wasm",
	svg: "image/svg+xml",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	ico: "image/x-icon",
	bmp: "image/bmp",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	mp3: "audio/mpeg",
	wav: "audio/wav",
	ogg: "audio/ogg",
	m4a: "audio/mp4",
	mp4: "video/mp4",
	webm: "video/webm",
	txt: "text/plain",
	md: "text/markdown",
	csv: "text/csv",
	xml: "application/xml",
	pdf: "application/pdf",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
};

export function GuessMimeType(fileName)
{
	const dot = fileName.lastIndexOf(".");
	const ext = dot === -1 ? "" : fileName.slice(dot + 1).toLowerCase();
	return MIME_TYPES[ext] || "application/octet-stream";
}

async function InflateRaw(bytes)
{
	if (typeof DecompressionStream === "undefined")
		throw new Error("This browser cannot decompress zip entries (no DecompressionStream)");

	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export class ZipArchive
{
	constructor(file)
	{
		this.file = file;
		this.buffer = null;
		this.entries = [];
	}

	static async Open(file, { intoRam = false } = {})
	{
		const archive = new ZipArchive(file);
		if (intoRam)
			archive.buffer = new Uint8Array(await file.arrayBuffer());

		await archive.Parse();
		return archive;
	}

	// Read bytes either from the in-memory copy or straight from the file on disk
	async Slice(offset, length)
	{
		if (this.buffer)
			return this.buffer.subarray(offset, offset + length);

		return new Uint8Array(await this.file.slice(offset, offset + length).arrayBuffer());
	}

	// Locate the end of central directory record, then read every central directory entry
	async Parse()
	{
		const tailLength = Math.min(this.file.size, 0x10000 + 22);
		const tailBytes = await this.Slice(this.file.size - tailLength, tailLength);
		const tail = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

		let eocd = -1;
		for (let i = tail.byteLength - 22; i >= 0; --i)
		{
			if (tail.getUint32(i, true) === EOCD_SIG)
			{
				eocd = i;
				break;
			}
		}

		if (eocd === -1)
			throw new Error("Not a zip file: no end of central directory record");

		let entryCount = tail.getUint16(eocd + 10, true);
		let cdSize = tail.getUint32(eocd + 12, true);
		let cdOffset = tail.getUint32(eocd + 16, true);

		// Zip64: the 32-bit fields are saturated, so read the zip64 end of central directory
		if (entryCount === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF)
		{
			const locatorPos = eocd - 20;
			if (locatorPos < 0 || tail.getUint32(locatorPos, true) !== ZIP64_LOCATOR_SIG)
				throw new Error("Corrupt zip: missing zip64 locator");

			const z64Offset = Number(tail.getBigUint64(locatorPos + 8, true));
			const z64Bytes = await this.Slice(z64Offset, 56);
			const z64 = new DataView(z64Bytes.buffer, z64Bytes.byteOffset, z64Bytes.byteLength);
			if (z64.getUint32(0, true) !== ZIP64_EOCD_SIG)
				throw new Error("Corrupt zip: bad zip64 end of central directory");

			entryCount = Number(z64.getBigUint64(32, true));
			cdSize = Number(z64.getBigUint64(40, true));
			cdOffset = Number(z64.getBigUint64(48, true));
		}

		const cdBytes = await this.Slice(cdOffset, cdSize);
		const cd = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
		const nameDecoder = new TextDecoder("utf-8");
		let p = 0;

		for (let i = 0; i < entryCount; ++i)
		{
			if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CENTRAL_SIG)
				throw new Error("Corrupt zip central directory");

			const flags = cd.getUint16(p + 8, true);
			const method = cd.getUint16(p + 10, true);
			let compSize = cd.getUint32(p + 20, true);
			let uncompSize = cd.getUint32(p + 24, true);
			const nameLen = cd.getUint16(p + 28, true);
			const extraLen = cd.getUint16(p + 30, true);
			const commentLen = cd.getUint16(p + 32, true);
			let localOffset = cd.getUint32(p + 42, true);

			const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen);
			const name = nameDecoder.decode(nameBytes);

			// Zip64 extra field carries whichever of these were saturated
			if (uncompSize === 0xFFFFFFFF || compSize === 0xFFFFFFFF || localOffset === 0xFFFFFFFF)
			{
				let ep = p + 46 + nameLen;
				const extraEnd = ep + extraLen;

				while (ep + 4 <= extraEnd)
				{
					const id = cd.getUint16(ep, true);
					const len = cd.getUint16(ep + 2, true);

					if (id === 0x0001)
					{
						let fp = ep + 4;
						if (uncompSize === 0xFFFFFFFF) { uncompSize = Number(cd.getBigUint64(fp, true)); fp += 8; }
						if (compSize === 0xFFFFFFFF) { compSize = Number(cd.getBigUint64(fp, true)); fp += 8; }
						if (localOffset === 0xFFFFFFFF) { localOffset = Number(cd.getBigUint64(fp, true)); }
						break;
					}

					ep += 4 + len;
				}
			}

			this.entries.push({
				name,
				flags,
				method,
				compSize,
				uncompSize,
				localOffset,
				isDirectory: name.endsWith("/") || name.endsWith("\\")
			});

			p += 46 + nameLen + extraLen + commentLen;
		}
	}

	async ReadEntry(entry)
	{
		if (entry.method !== 0 && entry.method !== 8)
			throw new Error(`Unsupported compression method ${entry.method} for '${entry.name}'`);

		const localBytes = await this.Slice(entry.localOffset, 30);
		const local = new DataView(localBytes.buffer, localBytes.byteOffset, localBytes.byteLength);
		if (local.getUint32(0, true) !== LOCAL_SIG)
			throw new Error(`Corrupt zip: bad local header for '${entry.name}'`);

		// Local header name/extra lengths can differ from the central directory ones
		const dataStart = entry.localOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
		const raw = await this.Slice(dataStart, entry.compSize);

		if (entry.method === 0)
			return raw;

		return await InflateRaw(raw);
	}
}

class ZipFile
{
	constructor(archive, entry, cache)
	{
		this.kind = "file";
		this._archive = archive;
		this._entry = entry;
		this._cache = cache;
	}

	async getFile()
	{
		const bytes = this._cache?.get(this._entry.name) ?? await this._archive.ReadEntry(this._entry);
		const baseName = this._entry.name.slice(this._entry.name.lastIndexOf("/") + 1);
		return new File([bytes], baseName, { type: GuessMimeType(baseName) });
	}
}

// Directory tree over an archive, exposing the subset of the File System Access API
// that index.js uses to serve files.
export class ZipDirectory
{
	constructor(name)
	{
		this.kind = "directory";
		this.name = name;
		this._folders = new Map();
		this._files = new Map();
	}

	// intoRam: keep the raw archive in memory. unzipIntoRam: also decompress every
	// entry up front, so page loads never inflate anything again.
	static async Open(file, { intoRam = false, unzipIntoRam = false, onProgress = null } = {})
	{
		const archive = await ZipArchive.Open(file, { intoRam });
		const root = new ZipDirectory(file.name.replace(/\.zip$/i, ""));
		const cache = unzipIntoRam ? new Map() : null;
		const fileEntries = [];

		for (const entry of archive.entries)
		{
			const parts = entry.name.split(/[\\/]/).filter(part => part && part !== "." && part !== "..");
			if (parts.length === 0)
				continue;

			// Skip archive metadata that macOS adds
			if (parts[0] === "__MACOSX" || parts[parts.length - 1] === ".DS_Store")
				continue;

			let folder = root;
			for (let i = 0; i < parts.length - 1; ++i)
			{
				if (!folder._folders.has(parts[i]))
					folder._folders.set(parts[i], new ZipDirectory(parts[i]));

				folder = folder._folders.get(parts[i]);
			}

			if (entry.isDirectory)
				continue;

			const zipFile = new ZipFile(archive, entry, cache);
			folder._files.set(parts[parts.length - 1], zipFile);
			fileEntries.push(zipFile);
		}

		if (cache)
			await Preload(archive, fileEntries, cache, onProgress);

		return root;
	}

	async getDirectoryHandle(name)
	{
		const folder = this._folders.get(name);
		if (!folder)
			throw new Error("not found");

		return folder;
	}

	async getFileHandle(name)
	{
		const file = this._files.get(name);
		if (!file)
			throw new Error("not found");

		return file;
	}

	async *entries()
	{
		yield* this._folders.entries();
		yield* this._files.entries();
	}
}

// Decompress every entry up front, a few at a time, so later reads hit memory only
async function Preload(archive, files, cache, onProgress)
{
	let next = 0;
	let done = 0;
	const workerCount = Math.min(6, files.length);

	async function Worker()
	{
		while (next < files.length)
		{
			const file = files[next++];
			cache.set(file._entry.name, await archive.ReadEntry(file._entry));
			++done;
			onProgress?.(done, files.length);
		}
	}

	await Promise.all(Array.from({ length: workerCount }, Worker));
}
