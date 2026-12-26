import * as Utils from "../utils.js";

// Origin and path the service worker serves hosts from, e.g. "https://example.com/"
export function SwScope()
{
        const controller = navigator.serviceWorker.controller;

        if (controller)
                return new URL("./", controller.scriptURL).href;

        return new URL("./", location.href).href;
}

// URL to open a host. A folder is served as its index.html when it has one, so the host root
// is always the right address.
export function HostUrl(host)
{
        return `${SwScope()}${host.hostName}/`;
}

// Ask the service worker to start serving a source. Pass hostName to re-host an existing
// host in place, which keeps its URL; leave it out to get a new host.
export async function StartHost({ hostName = "", name })
{
        await Utils.WaitForSWReady();

        const { port1, port2 } = new MessageChannel();

        const reply = new Promise((resolve, reject) =>
        {
                port1.onmessage = e =>
                {
                        port1.close();

                        if (e.data.type === "start-ok")
                                resolve(e.data);
                        else
                                reject(new Error(e.data.message || "The service worker could not start a host."));
                };
        });

        Utils.PostToSW({ type: "host-start", hostName, name }, [port2]);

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

// How many of the page's own files the service worker has stored for offline use. The worker
// that answers may still be the one being replaced, so give up rather than wait for ever.
export async function GetOfflineStatus()
{
        await Utils.WaitForSWReady();

        const { port1, port2 } = new MessageChannel();
        const timeout = Utils.RejectAfterTimeout(5000, "Offline status timeout");

        const reply = new Promise((resolve, reject) =>
        {
                port1.onmessage = e =>
                {
                        if (e.data?.type !== "offline-status")
                                reject(new Error("Unexpected reply to offline-status"));
                        else
                                resolve({ stored: e.data.stored, total: e.data.total });
                };
        });

        Utils.PostToSW({ type: "offline-status" }, [port2]);

        try
        {
                return await Promise.race([reply, timeout.promise]);
        }
        finally
        {
                timeout.cancel();
                port1.close();
        }
}
