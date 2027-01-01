"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { StartAnswer, StartQuestion } from "@/lib/marketing/waiting";

type Start = (confirmed: boolean) => Promise<StartAnswer>;

/** Starts people on a sequence, and puts what the server wants them to know first in a dialog. Render `question` once. */
export function useStart() {
  const [asked, setAsked] = useState<{ ask: StartQuestion; start: Start; onDone?: () => void } | null>(null);
  const [pending, startTransition] = useTransition();

  function run(start: Start, onDone?: () => void, confirmed = false) {
    startTransition(async () => {
      const { ask, error, message } = await start(confirmed);
      setAsked(ask ? { ask, start, onDone } : null);
      if (ask) return;
      if (error) toast.error(error);
      else {
        toast.success(message);
        onDone?.();
      }
    });
  }

  const question = (
    <Dialog open={asked !== null} onOpenChange={(open) => !open && !pending && setAsked(null)}>
      {asked ? (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{asked.ask.title}</DialogTitle>
            <DialogDescription render={<div />}>
              <StartPoints points={asked.ask.points} />
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button type="button" className="btn" disabled={pending} onClick={() => setAsked(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(asked.start, asked.onDone, true)}>
              {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
              {asked.ask.confirmLabel}
            </button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
  return { run, pending, question };
}

export function StartPoints({ points }: { points: string[] }) {
  if (points.length === 1) return <p>{points[0]}</p>;
  return (
    <ul className="grid list-disc gap-1.5 pl-4">
      {points.map((point) => (
        <li key={point}>{point}</li>
      ))}
    </ul>
  );
}
