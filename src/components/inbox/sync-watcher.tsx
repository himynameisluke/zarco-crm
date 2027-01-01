"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 3000;

/**
 * Reloads the page's data when a sync running behind it brings something in.
 * `stamp` is what the page was made from (syncStamp). Gives up after `forMs`.
 */
export function SyncWatcher({ stamp, forMs = 60_000 }: { stamp: string; forMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const until = Date.now() + forMs;
    const timer = setInterval(async () => {
      if (Date.now() > until) return clearInterval(timer);
      if (document.hidden) return;
      const response = await fetch("/api/mailbox/status").catch(() => null);
      if (!response?.ok) return;
      const now = (await response.json()) as { stamp: string };
      if (now.stamp !== stamp) {
        clearInterval(timer);
        router.refresh();
      }
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [stamp, forMs, router]);
  return null;
}
