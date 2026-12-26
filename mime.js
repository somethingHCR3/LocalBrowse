// File extension -> Content-Type. Used for hosted files and for zip entries, so a served
// source gets the same type whether it came from a folder or an archive.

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
