import * as Utils from "../utils.js";
import { ZipDirectory } from "../zip.js";
import { GuessMimeType } from "../mime.js";
import { GenerateDirectoryListing } from "./listing.js";

// Host name -> the folder handle that host serves from. A tab can serve several sources at
// once, so the service worker says which host each file request belongs to.
const serveHandles = new Map();

// Hosts started by this page, so they can be stopped when the page goes away
const ownedHosts = new Set();

export function SetServeHandle(hostName, handle)
{
        serveHandles.set(hostName, handle);
        ownedHosts.add(hostName);
}

export function ForgetHost(hostName)
{
        serveHandles.delete(hostName);
        ownedHosts.delete(hostName);
}

export function OwnedHosts()
{
        return [...ownedHosts];
}

// Drop the handles of hosts that have stopped, including hosts stopped from another tab
export function RetainHosts(hostNames)
{
        const live = new Set(hostNames);

        for (const hostName of [...serveHandles.keys()])
        {
                if (!live.has(hostName))
                        ForgetHost(hostName);
        }
}

// A failure with an HTTP status, so the service worker can answer with something meaningful:
// a missing file is a 404, a malformed path is a 400, an unreadable source is a 500.
class ServeError extends Error
{
        constructor(status, message)
        {
                super(message);
                this.name = "ServeError";
                this.status = status;
        }
}

// Copy every file of a folder into memory, reusing the webkitdirectory polyfill
async function CopyFolderToRam(dirHandle, onStatus)
{
        const ramFolder = new Utils.FakeDirectory(dirHandle.name);
        let count = 0;

        async function Walk(handle, prefix)
        {
                for await (const [name, child] of handle.entries())
                {
                        if (child.kind === "directory")
                        {
                                await Walk(child, `${prefix}${name}/`);
                                continue;
                        }

                        ramFolder.AddFile(`${prefix}${name}`, await child.getFile());
                        ++count;

                        if (count % 50 === 0)
                                onStatus(`Copied ${count} files into RAM…`);
                }
        }

        await Walk(dirHandle, "");
        return ramFolder;
}

// Turn a picked source into the handle to serve from, honouring the RAM options
export async function PrepareSource(source, options, onStatus)
{
        if (source.kind === "zip")
        {
                const zipInRam = options.zipRam;
                const unzipIntoRam = zipInRam && options.zipUnzip;

                if (zipInRam)
                        onStatus(unzipIntoRam ? "Reading and unpacking zip into RAM…" : "Reading zip into RAM…");
                else
                        onStatus("");

                const handle = await ZipDirectory.Open(source.handle, {
                        intoRam: zipInRam,
                        unzipIntoRam,
                        onProgress: (done, total) => onStatus(`Unpacked ${done} of ${total} files into RAM…`)
                });

                onStatus(zipInRam ? `Zip held in RAM${unzipIntoRam ? " and unpacked" : ""}.` : "");

                return { handle, name: source.name };
        }

        if (options.folderRam)
        {
                onStatus("Copying folder into RAM…");
                const handle = await CopyFolderToRam(source.handle, onStatus);

                onStatus(`Folder held in RAM (${source.name}).`);

                return { handle, name: source.name };
        }

        onStatus("");

        return { handle: source.handle, name: source.name };
}

// Fallback for browsers without the File System Access API: make a webkitdirectory file
// list look like a folder handle. Returns null when nothing was picked.
export function FolderFromFileList(files)
{
        let name = "";
        const fakeFolder = new Utils.FakeDirectory("");

        for (const file of files)
        {
                let pathStr = file.webkitRelativePath;

                // Every path begins with the folder name. Parse off the folder name from
                // the first path, and always remove the folder name from the path.
                const i = pathStr.indexOf("/");

                if (i !== -1)
                {
                        if (!name)
                                name = pathStr.substr(0, i);

                        pathStr = pathStr.substr(i + 1);
                }

                fakeFolder.AddFile(pathStr, file);
        }

        return files.length > 0 ? { kind: "folder", handle: fakeFolder, name } : null;
}

// Message from the service worker: read a file for a fetch. The reply is either a file, a
// redirect that adds a trailing slash, or an error with a status and a readable message.
export async function HandleFetch(event)
{
        const { hostName, path, port } = event.data;
        const handle = serveHandles.get(hostName);

        if (!handle)
        {
                port.postMessage({
                        type: "error",
                        status: 404,
                        message: "This page is not serving that source any more. Open LocalBrowse and start it again."
                });
                return;
        }

        try
        {
                port.postMessage(await ResolveRequest(handle, path));
        }
        catch (err)
        {
                console.error(`Unable to serve '/${path}' from '${hostName}': `, err);

                const known = err instanceof ServeError;

                port.postMessage({
                        type: "error",
                        status: known ? err.status : 500,
                        message: known
                                ? err.message
                                : "The page could not read that file. It may have been moved, or permission to read the source may have been withdrawn."
                });
        }
}

// Resolve a host-relative path against the source. Returns a served file, or a redirect when a
// folder was requested without the trailing slash that its relative links rely on.
async function ResolveRequest(rootHandle, rawPath)
{
        const { segments, isDirectoryPath } = ParsePath(rawPath);
        const lastName = segments.length > 0 ? segments[segments.length - 1] : null;
        const parent = await WalkDirectories(rootHandle, segments.slice(0, -1));

        if (lastName === null)
                return ServeDirectory(parent, "");

        const directory = await FindDirectory(parent, lastName);

        if (directory)
        {
                // Relative links only resolve inside the folder when the URL ends in a slash
                if (!isDirectoryPath)
                        return { type: "redirect" };

                return ServeDirectory(directory, segments.join("/") + "/");
        }

        if (isDirectoryPath)
        {
                const asFile = await FindFile(parent, lastName);

                throw new ServeError(404, asFile
                        ? `'${lastName}' is a file, so there is no folder to list.`
                        : `There is no folder named '${lastName}' in this source.`);
        }

        const file = await FindFile(parent, lastName);

        if (!file)
                throw new ServeError(404, `There is no file named '${lastName}' in this source.`);

        return ServeBlob(await file.getFile(), lastName);
}

// Split the still-encoded path into folder and file names. Each segment is decoded on its own:
// decoding the whole path first would turn an encoded slash in a file name into a folder
// separator, and an encoded ? or # into a query or fragment.
function ParsePath(rawPath)
{
        const path = rawPath.split("#")[0].split("?")[0];
        const segments = [];

        for (const part of path.split("/"))
        {
                if (part === "")
                        continue;

                let name;

                try
                {
                        name = decodeURIComponent(part);
                }
                catch
                {
                        throw new ServeError(400, `The path '/${rawPath}' is not encoded correctly.`);
                }

                if (name === "." || name === "..")
                        throw new ServeError(400, `The path '/${rawPath}' is not allowed.`);

                segments.push(name);
        }

        return { segments, isDirectoryPath: path.endsWith("/") };
}

async function WalkDirectories(handle, segments)
{
        let directory = handle;

        for (const name of segments)
        {
                const next = await FindDirectory(directory, name);

                if (!next)
                        throw new ServeError(404, `There is no folder named '${name}' in this source.`);

                directory = next;
        }

        return directory;
}

// A folder is served as its index.html when it has one, and as a directory listing otherwise
async function ServeDirectory(dirHandle, displayPath)
{
        const index = await FindFile(dirHandle, "index.html");

        if (index)
                return ServeBlob(await index.getFile(), "index.html");

        return ServeBlob(await GenerateDirectoryListing(dirHandle, displayPath), "directory-listing.html");
}

async function FindDirectory(handle, name)
{
        try
        {
                return await handle.getDirectoryHandle(name);
        }
        catch
        {
                return null;
        }
}

async function FindFile(handle, name)
{
        try
        {
                return await handle.getFileHandle(name);
        }
        catch
        {
                return null;
        }
}

// Hand the file to the service worker with the type its name implies, so a folder and a zip
// serve the same bytes with the same Content-Type.
function ServeBlob(blob, name)
{
        const guessed = GuessMimeType(name);
        const type = guessed === "application/octet-stream" && blob.type ? blob.type : guessed;

        return { type: "file", file: new File([blob], name, { type }) };
}
