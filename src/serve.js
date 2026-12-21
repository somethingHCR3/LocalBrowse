import * as Utils from "../utils.js";
import { ZipDirectory } from "../zip.js";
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

async function HasIndexHtml(handle)
{
        try
        {
                await handle.getFileHandle("index.html");
                return true;
        }
        catch
        {
                return false;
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

                const hasIndexHtml = await HasIndexHtml(handle);

                onStatus(zipInRam ? `Zip held in RAM${unzipIntoRam ? " and unpacked" : ""}.` : "");

                return { handle, name: source.name, hasIndexHtml };
        }

        if (options.folderRam)
        {
                onStatus("Copying folder into RAM…");
                const handle = await CopyFolderToRam(source.handle, onStatus);
                const hasIndexHtml = await HasIndexHtml(handle);

                onStatus(`Folder held in RAM (${source.name}).`);

                return { handle, name: source.name, hasIndexHtml };
        }

        onStatus("");

        return {
                handle: source.handle,
                name: source.name,
                hasIndexHtml: await HasIndexHtml(source.handle)
        };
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

// Message from the service worker: read a file for a fetch
export async function HandleFetch(e)
{
        const handle = serveHandles.get(e.data.hostName);

        if (!handle)
        {
                e.data.port.postMessage({ type: "not-found" });
                return;
        }

        try
        {
                let relativeUrl = decodeURIComponent(e.data.url);
                const urlEndsWithSlash = relativeUrl.endsWith("/");

                // Strip trailing / if any, so the last token is the folder/file name
                if (urlEndsWithSlash)
                        relativeUrl = relativeUrl.substr(0, relativeUrl.length - 1);

                // Strip query string and hash if any, since it will cause file name lookups to fail
                const q = relativeUrl.indexOf("?");

                if (q !== -1)
                        relativeUrl = relativeUrl.substr(0, q);

                const h = relativeUrl.indexOf("#");

                if (h !== -1)
                        relativeUrl = relativeUrl.substr(0, h);

                // Look up through any subfolders in path.
                // Note this uses File System Access API methods, either the real kind or a
                // mini polyfill when using the webkitdirectory fallback.
                const subfolderArr = relativeUrl.split("/");

                let curFolderHandle = handle;

                for (let i = 0, len = subfolderArr.length - 1 /* skip last */; i < len; ++i)
                        curFolderHandle = await curFolderHandle.getDirectoryHandle(subfolderArr[i]);

                // Check if the name is a directory or a file
                let file = null;
                const lastName = subfolderArr[subfolderArr.length - 1];

                if (!lastName)          // empty name, e.g. for root /, treated as folder
                {
                        file = await GenerateDirectoryListing(curFolderHandle, relativeUrl);
                }
                else
                {
                        try
                        {
                                const listHandle = await curFolderHandle.getDirectoryHandle(lastName);

                                // Require that directory listing URLs end with a slash, for relative
                                // URLs in the listing to resolve. Without a slash it returns 404.
                                if (listHandle && !urlEndsWithSlash)
                                        throw new Error("expected trailing slash");

                                file = await GenerateDirectoryListing(listHandle, relativeUrl);
                        }
                        catch
                        {
                                const fileHandle = await curFolderHandle.getFileHandle(lastName);
                                file = await fileHandle.getFile();
                        }
                }

                // Post file content back to the SW down the MessageChannel it sent
                e.data.port.postMessage({ type: "ok", file });
        }
        catch (err)
        {
                console.error(`Unable to serve file '${e.data.url}': `, err);

                e.data.port.postMessage({ type: "not-found" });
        }
}
