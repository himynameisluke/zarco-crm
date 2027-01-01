"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { lookupFinished, startLookup } from "@/lib/enrichment/actions";

const POLL_MS = 2_000;
const GIVE_UP_MS = 45_000;

type LookupButtonProps = {
  organizationId: string;
  /** When the facts on the page were looked up. */
  lookedUpAt: string | null;
  /** The company was made a moment ago, and a lookup started with it. */
  startWaiting: boolean;
};

/** Starts a lookup, then waits for it without holding up the rest of the page. */
export function LookupButton({ organizationId, lookedUpAt, startWaiting }: LookupButtonProps) {
  const router = useRouter();
  // The time on the page when the wait began. Undefined when not waiting.
  const [waitingSince, setWaitingSince] = useState<string | null | undefined>(startWaiting ? null : undefined);
  const [starting, startTransition] = useTransition();
  const waiting = waitingSince !== undefined && waitingSince === lookedUpAt;

  useEffect(() => {
    if (!waiting) return;
    const giveUpAt = Date.now() + GIVE_UP_MS;
    let timer: ReturnType<typeof setTimeout>;
    let current = true;
    const check = async () => {
      const finished = await lookupFinished(organizationId, lookedUpAt).catch(() => false);
      if (!current) return;
      if (finished) return router.refresh();
      if (Date.now() > giveUpAt) {
        setWaitingSince(undefined);
        // Nobody pressed anything for a new company, so there is nothing to answer.
        if (!startWaiting) toast.error("The lookup is taking longer than it should. Reload the page in a minute.");
        return;
      }
      timer = setTimeout(check, POLL_MS);
    };
    timer = setTimeout(check, POLL_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [waiting, organizationId, lookedUpAt, startWaiting, router]);

  function start() {
    startTransition(async () => {
      const { error } = await startLookup(organizationId).catch(() => ({ error: "That did not work. Try again." }));
      if (error) toast.error(error);
      else setWaitingSince(lookedUpAt);
    });
  }

  const busy = waiting || starting;
  return (
    <button type="button" className="btn btn-sm" disabled={busy} onClick={start} aria-live="polite">
      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}
      {busy ? "Looking up…" : lookedUpAt ? "Look up again" : "Look up"}
    </button>
  );
}
