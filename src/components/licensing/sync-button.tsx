"use client";

import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { syncLicensingNow } from "@/lib/licensing/actions";
import { cn } from "@/lib/utils";

export function SyncButton({ className = "btn" }: { className?: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={cn(className, "pointer-coarse:h-10")}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await syncLicensingNow();
          if (result?.error) toast.error(result.error);
          else toast.success("Up to date with the licensing portal");
        })
      }
    >
      <RefreshCw size={14} className={cn(pending && "animate-spin")} aria-hidden />
      {pending ? "Syncing…" : "Sync now"}
    </button>
  );
}
