"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { notDuplicates, type Listed } from "./actions";

/** Takes a pair off the page, for everyone and for good. */
export function NotDuplicatesButton({ entity, a, b }: { entity: Listed; a: string; b: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-sm btn-ghost"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await notDuplicates(entity, a, b);
          if (result.error) toast.error(result.error);
        })
      }
    >
      {entity === "contacts" ? "These are two people" : "These are two companies"}
    </button>
  );
}
