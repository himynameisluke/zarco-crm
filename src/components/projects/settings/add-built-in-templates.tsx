"use client";

import { useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { addBuiltInTemplates } from "@/app/(app)/settings/projects/actions";

export function AddBuiltInTemplates() {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className="btn"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const { error } = await addBuiltInTemplates();
          if (error) toast.error(error);
          else toast.success("Templates added");
        })
      }
    >
      {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
      Add the built-in templates
    </button>
  );
}
