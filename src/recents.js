import { useCallback, useEffect, useRef, useState } from "react";
import * as Utils from "../utils.js";

// How many sources the recently browsed list keeps
const RECENT_LIMIT = 10;

function SameEntry(a, b)
{
        return a.kind === b.kind && a.name === b.name;
}

// The webkitdirectory fallback produces a plain object that can't be stored
function CanRemember(kind, handle)
{
        if (kind === "folder")
                return typeof handle.isSameEntry === "function";

        return handle instanceof Blob;
}

// Recently browsed sources, so a click can re-open the last few folders and zips. Folder
// handles need permission re-granted from a user gesture, hence the button.
export function useRecents()
{
        const [entries, setEntries] = useState([]);
        const entriesRef = useRef([]);

        const Commit = useCallback(next =>
        {
                entriesRef.current = next;
                setEntries(next);

                Utils.storageSet("recent", next).catch(err =>
                        console.warn("Unable to save the recently browsed list: ", err));
        }, []);

        useEffect(() =>
        {
                let live = true;

                Utils.storageGet("recent")
                        .then(stored =>
                        {
                                if (!live || !Array.isArray(stored))
                                        return;

                                const next = stored.slice(0, RECENT_LIMIT);
                                entriesRef.current = next;
                                setEntries(next);
                        })
                        .catch(err => console.warn("Unable to read the recently browsed list: ", err));

                return () => { live = false; };
        }, []);

        const Add = useCallback((kind, name, handle) =>
        {
                if (!CanRemember(kind, handle))
                        return;

                Commit([
                        { kind, name, handle },
                        ...entriesRef.current.filter(entry => !SameEntry(entry, { kind, name }))
                ].slice(0, RECENT_LIMIT));
        }, [Commit]);

        const Remove = useCallback(entry =>
        {
                Commit(entriesRef.current.filter(other => !SameEntry(other, entry)));
        }, [Commit]);

        const Clear = useCallback(() => Commit([]), [Commit]);

        return { entries, Add, Remove, Clear };
}
