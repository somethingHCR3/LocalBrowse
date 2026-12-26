import { useCallback, useEffect, useState } from "react";
import * as Utils from "../utils.js";
import SourcePanel from "./SourcePanel.jsx";
import PreviewOverlay from "./PreviewOverlay.jsx";
import { HandleFetch, OwnedHosts, RetainHosts } from "./serve.js";
import { ListHosts } from "./sw-client.js";

const BASE_TITLE = "LocalBrowse — serve a local folder in your browser";

export default function App()
{
        const [hosts, setHosts] = useState([]);
        const [preview, setPreview] = useState(null);

        useEffect(() =>
        {
                if (!("serviceWorker" in navigator))
                {
                        console.warn("Service workers are not available, so nothing can be hosted.");
                        return;
                }

                let live = true;

                // Every tab shows the same host list, so a host stopped elsewhere also has its
                // handle dropped here instead of lingering in this page
                const ShowHosts = list =>
                {
                        setHosts(list);
                        RetainHosts(list.map(host => host.hostName));
                };

                (async () =>
                {
                        await Utils.RegisterSW();
                        await Utils.WaitForSWReady();

                        if (!live)
                                return;

                        try
                        {
                                ShowHosts(await ListHosts());
                        }
                        catch (err)
                        {
                                console.warn("Unable to list the running hosts: ", err);
                        }
                })();

                const OnMessage = e =>
                {
                        switch (e.data.type)
                        {
                        case "hosts-changed":
                                ShowHosts(e.data.hosts);
                                break;
                        case "fetch":
                                HandleFetch(e);
                                break;
                        }
                };

                // Leaving the page takes the hosts it started with it. A page kept in the
                // back/forward cache may come back, so only stop them when it is really going.
                const OnPageHide = e =>
                {
                        if (e.persisted || !navigator.serviceWorker.controller)
                                return;

                        for (const hostName of OwnedHosts())
                                Utils.PostToSW({ type: "host-stop", hostName });
                };

                navigator.serviceWorker.addEventListener("message", OnMessage);
                window.addEventListener("pagehide", OnPageHide);

                return () =>
                {
                        live = false;
                        navigator.serviceWorker.removeEventListener("message", OnMessage);
                        window.removeEventListener("pagehide", OnPageHide);
                };
        }, []);

        // A preview of a host that has stopped has nothing left to show
        useEffect(() =>
        {
                if (preview && !hosts.some(host => host.hostName === preview.hostName))
                        setPreview(null);
        }, [hosts, preview]);

        useEffect(() =>
        {
                if (hosts.length === 0)
                        document.title = BASE_TITLE;
                else if (hosts.length === 1)
                        document.title = `Serving '${hosts[0].name}' — LocalBrowse`;
                else
                        document.title = `Serving ${hosts.length} sources — LocalBrowse`;
        }, [hosts]);

        const ClosePreview = useCallback(() => setPreview(null), []);

        return (
                <>
                        <div className="backdrop" aria-hidden="true">
                                <div className="orb orb-a"></div>
                                <div className="orb orb-b"></div>
                                <div className="grid-lines"></div>
                        </div>

                        <header className="topbar">
                                <a className="brand" href="./">
                                        <span className="brand-mark" aria-hidden="true">
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                                                        <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2c.5 0 1 .2 1.4.6l1.3 1.3h7.1A2.5 2.5 0 0 1 21 9.4v7.1A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5Z"/>
                                                </svg>
                                        </span>
                                        <span>LocalBrowse</span>
                                </a>
                                <div className="topbar-meta">
                                        <span className="pill">Local only</span>
                                        <span className="tagline">Your files, on localhost</span>
                                </div>
                        </header>

                        <main>
                                <section className="hero">
                                        <p className="eyebrow">Local file server</p>
                                        <h1>Serve a folder.<br /><em className="gradient-text">Browse it live.</em></h1>
                                        <p className="lede">Pick a folder or a zip of web files and LocalBrowse gives it a real <code>http://</code> address in this browser. A Service Worker does the serving, so nothing is uploaded and nothing leaves your machine.</p>
                                </section>

                                <SourcePanel hosts={hosts} onPreview={setPreview} />

                                <section className="features" aria-label="How LocalBrowse helps">
                                        <article>
                                                <span className="feature-num">01</span>
                                                <h3>Serves what you pick</h3>
                                                <p>HTML, scripts, styles, images and fonts — a folder or an archive, served as a website.</p>
                                        </article>
                                        <article>
                                                <span className="feature-num">02</span>
                                                <h3>Real http:// address</h3>
                                                <p>Modules, fetch and workers behave like they would on a live web server.</p>
                                        </article>
                                        <article>
                                                <span className="feature-num">03</span>
                                                <h3>Nothing uploaded</h3>
                                                <p>Files are read from your disk or archive by this tab. Close it and the address stops working.</p>
                                        </article>
                                </section>
                        </main>

                        <footer>
                                <span>LocalBrowse</span>
                                <span className="dot">•</span>
                                <span>Nothing leaves your device</span>
                                <span className="dot">•</span>
                                <a href="privacy-policy.html">Privacy</a>
                                <span className="dot">•</span>
                                <a href="https://github.com/AshleyScirra/servefolder.dev">Based on servefolder.dev</a>
                                <span className="dot">•</span>
                                <span>MIT</span>
                        </footer>

                        {preview ? <PreviewOverlay host={preview} onClose={ClosePreview} /> : null}
                </>
        );
}
