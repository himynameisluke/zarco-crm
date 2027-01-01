"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { runJobFromSettings } from "@/app/(app)/settings/history/actions";

export function RunNowButton({ name, description }: { name: string; description: string }) {
  const [pending, startTransition] = useTransition();

  function run() {
    startTransition(async () => {
      const result = await runJobFromSettings(name);
      if (result.error) toast.error(result.error);
      else toast.success("Done");
    });
  }

  return (
    <button type="button" className="btn btn-sm" aria-label={`Run now: ${description}`} disabled={pending} onClick={run}>
      {pending ? "Running…" : "Run now"}
    </button>
  );
}
