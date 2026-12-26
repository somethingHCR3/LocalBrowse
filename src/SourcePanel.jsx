import { useEffect, useRef, useState } from "react";
import { FolderFromFileList, ForgetHost, PrepareSource, SetServeHandle } from "./serve.js";
import { GetOfflineStatus, HostUrl, StartHost, StopHost } from "./sw-client.js";
import { useRecents } from "./recents.js";

function FolderIcon()
{
        return (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2c.5 0 1 .2 1.4.6l1.3 1.3h7.1A2.5 2.5 0 0 1 21 9.4v7.1A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5Z"/>
                </svg>
        );
}

function EyeIcon()
{
        return (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/>
                        <circle cx="12" cy="12" r="3"/>
                </svg>
        );
}

// What the offline copy line says: the point is whether the page will open without a network
function OfflineCopyText({ stored, total })
{
        if (stored >= total)
                return `All ${total} files are stored, so this page opens without a network.`;

        if (stored === 0)
                return "Nothing is stored yet. Open this page while online and it will keep working offline.";

        return `Only ${stored} of ${total} files are stored. Open this page while online to put the rest back.`;
}

export default function SourcePanel({ hosts, onPreview })
{
        const [tab, setTab] = useState("folder");
        const [pending, setPending] = useState(null);           // source waiting for the start button
        const [options, setOptions] = useState({ folderRam: false, zipRam: false, zipUnzip: false });
        const [status, setStatus] = useState("");
        const [error, setError] = useState("");
        const [busy, setBusy] = useState(false);
        const [canPickFolder] = useState(() => Boolean(window.showDirectoryPicker));
        const [offlineCopy, setOfflineCopy] = useState(null);            // { stored, total } from the service worker

        const startBarRef = useRef(null);
        const lastHostRef = useRef(null);               // { hostName, source } most recent start here
        const { entries, Add: AddRecent, Remove: RemoveRecent, Clear: ClearRecents } = useRecents();

        // The stored copy is what keeps this page working without a network, so show its state
        useEffect(() =>
        {
                let alive = true;

                const Refresh = () =>
                {
                        GetOfflineStatus()
                                .then(status => { if (alive) setOfflineCopy(status); })
                                .catch(() => {});
                };

                Refresh();

                // A worker that replaces the one that answered has its own copy to report
                navigator.serviceWorker?.addEventListener("controllerchange", Refresh);

                return () =>
                {
                        alive = false;
                        navigator.serviceWorker?.removeEventListener("controllerchange", Refresh);
                };
        }, []);

        // A host can be stopped from another tab. Forget it here too, so toggling a memory
        // option does not start serving it again.
        useEffect(() =>
        {
                const last = lastHostRef.current;

                if (last && !hosts.some(host => host.hostName === last.hostName))
                        lastHostRef.current = null;
        }, [hosts]);

        function SetPendingSource(next)
        {
                setPending(next);
                setError("");

                requestAnimationFrame(() =>
                {
                        if (startBarRef.current)
                                startBarRef.current.scrollIntoView({ block: "nearest" });
                });
        }

        function SelectSource(kind)
        {
                setTab(kind);

                // Switching tabs drops any source that was staged but not started
                setPending(current => (current && current.kind !== kind ? null : current));
        }

        // Ask the service worker for a host, then point it at the handle prepared for it
        async function HostSource(source, hostName = "")
        {
                const prepared = await PrepareSource(source, options, setStatus);
                const reply = await StartHost({ hostName, name: prepared.name });

                SetServeHandle(reply.hostName, prepared.handle);
                lastHostRef.current = { hostName: reply.hostName, source };

                return reply.hostName;
        }

        async function StartPending()
        {
                if (!pending || busy)
                        return;

                const source = pending;

                setError("");
                setBusy(true);

                try
                {
                        await HostSource(source);
                        setPending(null);
                        AddRecent(source.kind, source.name, source.handle);
                }
                catch (err)
                {
                        console.error("Unable to host source: ", err);
                        setStatus("");
                        setError(`Could not open '${source.name}': ${err.message || err}`);
                }
                finally
                {
                        setBusy(false);
                }
        }

        // Re-host the source this tab started most recently when a memory option changes. The
        // host name is passed back, so the address already shown keeps working.
        async function RestartIfHosting(nextOptions)
        {
                const last = lastHostRef.current;

                if (!last)
                        return;

                try
                {
                        const prepared = await PrepareSource(last.source, nextOptions, setStatus);
                        const reply = await StartHost({
                                hostName: last.hostName,
                                name: prepared.name
                        });

                        SetServeHandle(reply.hostName, prepared.handle);
                        lastHostRef.current = { hostName: reply.hostName, source: last.source };
                }
                catch (err)
                {
                        console.error("Unable to re-host source: ", err);
                        setStatus("");
                        setError(`Could not re-open '${last.source.name}': ${err.message || err}`);
                }
        }

        function ChangeOption(key, value)
        {
                const next = { ...options, [key]: value };

                // Unzipping into RAM only makes sense once the archive itself is kept in memory
                if (key === "zipRam" && !value)
                        next.zipUnzip = false;

                setOptions(next);
                RestartIfHosting(next);
        }

        async function PickFolder()
        {
                let handle = null;

                try
                {
                        handle = await window.showDirectoryPicker();
                }
                catch (err)
                {
                        console.log("Exception picking folder: ", err);
                }

                if (handle)
                        SetPendingSource({ kind: "folder", handle, name: handle.name });
        }

        // Reset on click, before the picker opens: the input then still shows the file that was
        // chosen, and picking that same file again fires a change event.
        function ClearFileInput(e)
        {
                e.currentTarget.value = "";
        }

        function OnFolderFiles(e)
        {
                const source = FolderFromFileList([...e.target.files]);

                if (source)
                        SetPendingSource(source);
        }

        function OnZipFile(e)
        {
                const file = e.target.files[0];

                if (file)
                        SetPendingSource({ kind: "zip", handle: file, name: file.name.replace(/\.zip$/i, "") });
        }

        async function OpenRecent(entry)
        {
                if (entry.kind === "folder" && entry.handle.requestPermission)
                {
                        const permission = await entry.handle.requestPermission({ mode: "read" });

                        if (permission !== "granted")
                        {
                                setError(`Permission to read '${entry.name}' was denied.`);
                                return;
                        }
                }

                SelectSource(entry.kind);
                SetPendingSource({ kind: entry.kind, handle: entry.handle, name: entry.name });
        }

        function StopRunningHost(hostName)
        {
                StopHost(hostName);
                ForgetHost(hostName);

                if (lastHostRef.current && lastHostRef.current.hostName === hostName)
                        lastHostRef.current = null;
        }

        return (
                <section className="panel form-panel" aria-labelledby="panel-heading">
                        <div className="panel-head">
                                <span className="label" id="panel-heading">Choose a source to host</span>
                                <span className="panel-meta">No server · no upload</span>
                        </div>

                        <noscript><strong>This page requires JavaScript to work, but it looks like JavaScript is disabled. Please enable JavaScript and try again.</strong></noscript>

                        <div className="source-switch" role="tablist" aria-label="Where to serve from">
                                <button className={tab === "folder" ? "source-tab active" : "source-tab"} id="tab-folder" role="tab" aria-selected={tab === "folder"} aria-controls="source-folder" type="button" onClick={() => SelectSource("folder")}>Folder</button>
                                <button className={tab === "zip" ? "source-tab active" : "source-tab"} id="tab-zip" role="tab" aria-selected={tab === "zip"} aria-controls="source-zip" type="button" onClick={() => SelectSource("zip")}>ZIP file</button>
                        </div>

                        <div id="source-folder" hidden={tab !== "folder"}>
                                <div className="panel-actions">
                                        {canPickFolder ? (
                                                <button id="pickfolder" className="btn primary big" type="button" onClick={PickFolder}>
                                                        <FolderIcon />
                                                        Choose folder
                                                </button>
                                        ) : null}
                                        <input type="file" webkitdirectory="" id="inputfolder" className="file-input" hidden={canPickFolder} onClick={ClearFileInput} onChange={OnFolderFiles} />
                                </div>

                                <p className="hint">Your browser may ask for permission to read the folder. The files stay on this device — the address below only resolves while this tab is open.</p>

                                <label className="check" htmlFor="folderram">
                                        <input type="checkbox" id="folderram" checked={options.folderRam} onChange={e => ChangeOption("folderRam", e.target.checked)} />
                                        <span>
                                                <strong>Load folder into RAM</strong>
                                                <small>Copy every file into memory before hosting starts. Pages then load without going back to disk.</small>
                                        </span>
                                </label>
                        </div>

                        <div id="source-zip" hidden={tab !== "zip"}>
                                <label className="label" htmlFor="inputzip">Archive to serve</label>
                                <input type="file" id="inputzip" className="file-input" accept=".zip,application/zip,application/x-zip-compressed" onClick={ClearFileInput} onChange={OnZipFile} />
                                <p className="hint">Nested folders are browsable. By default only the files a page asks for are read and decompressed.</p>

                                <div className="check-stack">
                                        <label className="check" htmlFor="zipram">
                                                <input type="checkbox" id="zipram" checked={options.zipRam} onChange={e => ChangeOption("zipRam", e.target.checked)} />
                                                <span>
                                                        <strong>Copy zip into RAM</strong>
                                                        <small>Read the whole archive into memory once, so entries never touch disk again. Files are still decompressed when requested.</small>
                                                </span>
                                        </label>
                                        <label className={options.zipRam ? "check" : "check is-disabled"} htmlFor="zipunzip" id="zipunzip-label">
                                                <input type="checkbox" id="zipunzip" disabled={!options.zipRam} checked={options.zipUnzip} onChange={e => ChangeOption("zipUnzip", e.target.checked)} />
                                                <span>
                                                        <strong>Also unzip into RAM</strong>
                                                        <small>Decompress every file up front as well. Fastest page loads, highest memory use.</small>
                                                </span>
                                        </label>
                                </div>
                        </div>

                        <div className="startbar" id="startbar" hidden={!pending} ref={startBarRef}>
                                <p className="startbar-note"><strong id="startname">{pending ? pending.name : ""}</strong> is ready. Set the options above, then start serving it.</p>
                                <button className="btn primary" id="startbutton" type="button" onClick={StartPending} disabled={busy}>Start hosting</button>
                        </div>

                        <div className="recent" id="recent" hidden={entries.length === 0}>
                                <div className="recent-head">
                                        <span className="label">Recently browsed</span>
                                        <button className="recent-clear" id="recentclear" type="button" onClick={ClearRecents}>Clear</button>
                                </div>
                                <ul className="recent-list" id="recentlist">
                                        {entries.map(entry => (
                                                <li className="recent-item" key={`${entry.kind}:${entry.name}`}>
                                                        <button className="recent-open" type="button" title={`Serve '${entry.name}' again`} onClick={() => OpenRecent(entry)}>
                                                                <span className="recent-kind">{entry.kind === "zip" ? "ZIP" : "DIR"}</span>
                                                                <span className="recent-name">{entry.name}</span>
                                                        </button>
                                                        <button className="recent-remove" type="button" title="Remove" aria-label={`Remove '${entry.name}' from recently browsed`} onClick={() => RemoveRecent(entry)}>
                                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                                                                        <path d="M6 6l12 12M18 6L6 18"/>
                                                                </svg>
                                                        </button>
                                                </li>
                                        ))}
                                </ul>
                        </div>

                        <p className="load-status" id="loadstatus" hidden={!status}>{status}</p>
                        <p className="form-error" id="sourceerror" hidden={!error}>{error}</p>

                        <div id="hosts" hidden={hosts.length === 0}>
                                <div className="hostinfo-head">
                                        <span className="status-pill">Hosting</span>
                                        <span className="panel-meta">{hosts.length === 1 ? "1 local address" : `${hosts.length} local addresses`}</span>
                                </div>

                                <ul className="hosts-list">
                                        {hosts.map(host => (
                                                <li className="host-item" key={host.hostName}>
                                                        <div className="host-item-body">
                                                                <span className="host-item-name">{host.name}</span>
                                                                <a className="host-item-url" href={HostUrl(host)} target="_blank" rel="noopener">{HostUrl(host)}</a>
                                                        </div>
                                                        <div className="host-item-actions">
                                                                <button className="btn primary" type="button" onClick={() => onPreview(host)}>
                                                                        <EyeIcon />
                                                                        Preview
                                                                </button>
                                                                <button className="btn" type="button" onClick={() => StopRunningHost(host.hostName)}>Stop</button>
                                                        </div>
                                                </li>
                                        ))}
                                </ul>

                                <p className="hint">Preview opens a page in a frame with a path bar. These addresses only work locally while this page is left open.</p>
                        </div>

                        <details className="advanced">
                                <summary>How it works</summary>
                                <div className="advanced-body doc">
                                        <h3>What is this?</h3>
                                        <p>This page lets you host a local folder with web development files, such as HTML, JavaScript and CSS, directly in your browser. It works using Service Workers: everything is served from your local system only, nothing is uploaded to a server, and your files are not shared with anybody else.</p>

                                        <h3>Why is it useful?</h3>
                                        <p>Web development files must be served via the HTTP protocol for most modern web platform features to work. Features like fetch and JavaScript Modules don't work when loaded from disk (on the <em>file:</em> protocol). In some environments running a HTTP server may be difficult or inconvenient, for example if you're on a system with limited permissions. Alternatively it's another quick way to test some web development files.</p>

                                        <h3>How does it work?</h3>
                                        <p>Click the big button above and choose a folder, or switch to <em>ZIP file</em> and pick an archive. Set any memory options, then press <em>Start hosting</em> and an address will appear. Click the address and it will open a new tab and load that folder's index.html if there is one, otherwise it will show the contents of the folder for browsing. This is particularly useful with HTML files, which are also able to load all sub-resources like they can on a normal web server, but this does not actually involve a HTTP server (it works using Service Workers). Note the provided address will only work so long as this page remains open — as soon as you close the page it will stop working.</p>

                                        <p>Each source you start gets its own address, so you can serve several folders and archives at the same time, all listed above with their own <em>Preview</em> and <em>Stop</em> buttons. This page also works offline and is installable in supported browsers.</p>

                                        {offlineCopy ? <p className="hint">{OfflineCopyText(offlineCopy)}</p> : null}

                                        <h3>Folder or zip, and what about RAM?</h3>
                                        <p>A folder is read from disk as pages request files. A zip works the same way: only its index is read up front, and each file is decompressed when it is asked for. For zips there are two extra memory options — <em>Copy zip into RAM</em> keeps the raw archive in memory so no further disk reads happen, and <em>Also unzip into RAM</em> additionally decompresses every file up front. Folders get the equivalent single option, which copies the whole folder into memory. Every option trades memory and a short setup pause for faster page loads, so leave them off for very large sources.</p>

                                        <h3>Limitations</h3>
                                        <p>A couple of known limitations are:</p>
                                        <ul>
                                                <li>The files are served from a subfolder. Serving from the origin root is not supported as it complicates loading this page and supporting multiple hosts.</li>
                                                <li>The hosted files cannot register their own service worker. This is because the browser enforces that the SW script is loaded from the network, where it will return 404.</li>
                                        </ul>
                                        <p>However since the vast majority of web APIs will work, this should support most client-side web content, such as HTML5 games, static websites, and so on.</p>

                                        <h3>Is my data kept private?</h3>
                                        <p>Yes. Your chosen files will not leave your computer. The files will not be accessible by anyone else, the provided address only works for you, and nothing is transmitted over a network while loading it. See the <a href="privacy-policy.html">privacy policy</a> for more information.</p>
                                </div>
                        </details>
                </section>
        );
}
