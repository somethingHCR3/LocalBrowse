import * as Utils from "../utils.js";

// Origin and path the service worker serves hosts from, e.g. "https://example.com/"
export function SwScope()
{
        const controller = navigator.serviceWorker.controller;

        if (controller)
                return new URL("./", controller.scriptURL).href;

        return new URL("./", location.href).href;
}

// URL to open a host, pointing at its index.html when it has one
export function HostUrl(host)
{
        return `${SwScope()}${host.hostName}/${host.hasIndexHtml ? "index.html" : ""}`;
}

// Ask the service worker to start serving a source. Pass hostName to re-host an existing
// host in place, which keeps its URL; leave it out to get a new host.
export async function StartHost({ hostName = "", name, hasIndexHtml })
{
        await Utils.WaitForSWReady();

        const { port1, port2 } = new MessageChannel();

        const reply = new Promise(resolve =>
        {
                port1.onmessage = e =>
                {
                        resolve(e.data);
                        port1.close();
                };
        });

        Utils.PostToSW({ type: "host-start", hostName, name, hasIndexHtml }, [port2]);

        return reply;
}

export function StopHost(hostName)
{
        Utils.PostToSW({ type: "host-stop", hostName });
}

// Every host the service worker is running, newest first
export async function ListHosts()
{
        await Utils.WaitForSWReady();

        const { port1, port2 } = new MessageChannel();

        const reply = new Promise(resolve =>
        {
                port1.onmessage = e => { resolve(e.data.hosts); port1.close(); };
        });

        Utils.PostToSW({ type: "host-list" }, [port2]);

        return reply;
}

// How many of this page's own files the service worker has stored for offline use
export async function GetOfflineStatus()
{
        await Utils.WaitForSWReady();

        const { port1, port2 } = new MessageChannel();

        const reply = new Promise(resolve =>
        {
                port1.onmessage = e => { resolve({ stored: e.data.stored, total: e.data.total }); port1.close(); };
        });

        Utils.PostToSW({ type: "offline-status" }, [port2]);

        return reply;
}
