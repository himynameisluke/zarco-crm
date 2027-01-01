"use client";

import { useTransition } from "react";
import { History, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { fetchPastMail } from "@/app/(app)/inbox/people/actions";

/** Looks through every connected mailbox for email from before somebody was in the CRM. */
export function FindPastMailButton({ contactId }: { contactId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-sm pointer-coarse:h-10"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await fetchPastMail(contactId).catch(() => ({ error: "That took too long. Try again in a minute." }));
          if ("error" in result) toast.error(result.error);
          else if (result.found === 0) toast.success("There is no earlier email we do not have already");
          else toast.success(`Found ${result.found} earlier ${result.found === 1 ? "email" : "emails"}`);
        })
      }
    >
      {pending ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <History size={14} aria-hidden />}
      {pending ? "Looking…" : "Find earlier email"}
    </button>
  );
}
