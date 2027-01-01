"use client";

import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { OPENED_IN_HEADER } from "@/lib/workspace/opened-in";

type Shown = { id: string; name: string };

/**
 * Keeps a page that shows one workspace from saving into another. Says with
 * every action which workspace this page shows, for the server to check, and
 * tells somebody who switched in another tab before they type any further.
 */
export function WorkspaceGuard({ id, name }: Shown) {
  const [other, setOther] = useState<Shown | null>(null);

  useEffect(() => {
    // Next sends actions with the page's own fetch, and has no setting for a header of ours.
    const plain = window.fetch;
    const guarded: typeof fetch = (input, init) => {
      const headers = new Headers(init?.headers);
      if (!headers.has("next-action")) return plain(input, init);
      headers.set(OPENED_IN_HEADER, id);
      return plain(input, { ...init, headers });
    };
    window.fetch = guarded;
    return () => {
      if (window.fetch === guarded) window.fetch = plain;
    };
  }, [id]);

  useEffect(() => {
    const tabs = new BroadcastChannel("workspace");
    tabs.onmessage = (event: MessageEvent<Shown>) => setOther(event.data.id === id ? null : event.data);
    tabs.postMessage({ id, name });
    return () => tabs.close();
  }, [id, name]);

  return (
    <Dialog open={other !== null && other.id !== id}>
      <DialogContent showCloseButton={false} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>You switched to {other?.name}</DialogTitle>
          <DialogDescription>
            This page still shows {name}, so nothing can be saved from it. Reload it to go on in {other?.name}. To finish what
            you were doing here, switch back to {name} in the other tab first.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {/* A full load, so that nothing of the other workspace stays behind in this tab. */}
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
          <button type="button" className="btn btn-primary" onClick={() => window.location.assign("/")}>
            <RotateCw size={15} aria-hidden />
            Reload
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
