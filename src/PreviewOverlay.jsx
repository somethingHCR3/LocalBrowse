import { useEffect, useRef, useState } from "react";
import { SwScope } from "./sw-client.js";

// Full-page preview: the hosted site in an iframe, with a bar showing its path. The frame
// keeps its own list of visited pages, because native iframe history starts on about:blank,
// which would otherwise count as a page to go back to.
export default function PreviewOverlay({ host, onClose })
{
        const frameRef = useRef(null);
        const pathRef = useRef(null);
        const requestedRef = useRef("");
        const trailRef = useRef({ entries: [], index: -1 });

        const [trail, setTrail] = useState({ entries: [], index: -1 });
        const [path, setPath] = useState("/");

        const baseUrl = host ? `${SwScope()}${host.hostName}/` : "";
        const startUrl = baseUrl + (host && host.hasIndexHtml ? "index.html" : "");
        const current = trail.entries[trail.index] || startUrl;

        // Load events read the trail through the ref, so they always see the latest one
        trailRef.current = trail;

        function Commit(next)
        {
                trailRef.current = next;
                setTrail(next);
        }

        function PathFor(url)
        {
                if (!url)
                        return "/";

                try
                {
                        const loc = new URL(url);
                        const base = new URL(baseUrl);

                        const path = loc.pathname.startsWith(base.pathname)
                                ? "/" + loc.pathname.slice(base.pathname.length)
                                : loc.pathname;

                        return path + loc.search + loc.hash;
                }
                catch
                {
                        return "/";
                }
        }

        // A different host starts a fresh trail
        useEffect(() =>
        {
                if (!host)
                        return;

                const start = `${SwScope()}${host.hostName}/${host.hasIndexHtml ? "index.html" : ""}`;

                Commit({ entries: [start], index: 0 });
                requestedRef.current = start;
                setPath("/");

                if (frameRef.current)
                        frameRef.current.src = start;

                document.body.classList.add("is-previewing");

                return () => document.body.classList.remove("is-previewing");
        }, [host && host.hostName]);

        useEffect(() =>
        {
                const OnKeyDown = e =>
                {
                        if (e.key === "Escape")
                                onClose();
                };

                document.addEventListener("keydown", OnKeyDown);

                return () => document.removeEventListener("keydown", OnKeyDown);
        }, [onClose]);

        function OnFrameLoad()
        {
                const frame = frameRef.current;

                if (!frame || !host)
                        return;

                let url = "";

                try
                {
                        const href = frame.contentWindow.location.href;
                        url = href === "about:blank" ? "" : href;
                }
                catch
                {
                        // Cross-origin page, so it can't be tracked
                }

                if (!url)
                        return;

                // Don't overwrite what the user is typing
                if (document.activeElement !== pathRef.current)
                        setPath(PathFor(url));

                const trailNow = trailRef.current;

                // Anything other than the page we asked for is a new step, e.g. a link click
                if (url !== requestedRef.current && url !== trailNow.entries[trailNow.index])
                        Commit({ entries: [...trailNow.entries.slice(0, trailNow.index + 1), url], index: trailNow.index + 1 });
        }

        function Go(delta)
        {
                const trailNow = trailRef.current;
                const next = trailNow.index + delta;

                if (next < 0 || next >= trailNow.entries.length)
                        return;

                requestedRef.current = trailNow.entries[next];
                frameRef.current.src = trailNow.entries[next];
                Commit({ entries: trailNow.entries, index: next });
        }

        function OnPathKeyDown(e)
        {
                if (e.key !== "Enter")
                        return;

                e.preventDefault();

                // Paths are always relative to the host root, so a leading / is not an origin path
                const url = new URL(path.trim().replace(/^\/+/, ""), baseUrl).href;
                const trailNow = trailRef.current;
                const entries = [...trailNow.entries.slice(0, trailNow.index + 1), url];

                requestedRef.current = url;
                Commit({ entries, index: entries.length - 1 });
                frameRef.current.src = url;
        }

        return (
                <div className="preview" id="preview">
                        <div className="preview-bar">
                                <span className="preview-badge">Preview</span>
                                <div className="preview-nav">
                                        <button className="preview-navbtn" id="previewback" type="button" aria-label="Back" title="Back" disabled={trail.index <= 0} onClick={() => Go(-1)}>
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                        <path d="M14.5 5.5 8 12l6.5 6.5"/>
                                                </svg>
                                        </button>
                                        <button className="preview-navbtn" id="previewforward" type="button" aria-label="Forward" title="Forward" disabled={trail.index >= trail.entries.length - 1} onClick={() => Go(1)}>
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                        <path d="M9.5 5.5 16 12l-6.5 6.5"/>
                                                </svg>
                                        </button>
                                </div>
                                <input className="preview-path" id="previewpath" ref={pathRef} value={path} onChange={e => setPath(e.target.value)} onKeyDown={OnPathKeyDown} spellCheck={false} autoComplete="off" aria-label="Path in the previewed site" />
                                <div className="preview-actions">
                                        <a className="btn" id="previewopen" href={current} target="_blank" rel="noopener">Open in new tab</a>
                                        <button className="btn primary" id="previewclose" type="button" onClick={onClose}>Close</button>
                                </div>
                        </div>
                        <iframe id="previewframe" ref={frameRef} title="Preview of the hosted files" onLoad={OnFrameLoad}></iframe>
                </div>
        );
}
