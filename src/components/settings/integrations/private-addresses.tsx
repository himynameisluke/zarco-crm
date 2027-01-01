"use client";

import { useState, useTransition } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";

import { checkPrivate, removePrivate } from "@/app/(app)/settings/integrations/private-actions";
import { KeepPrivateDialog } from "@/components/email/keep-private-dialog";
import { FormError } from "@/components/kit/form";

/** The owner's list of people whose email and meetings never come into the CRM from their mailbox. */
export function PrivateAddresses({ entries }: { entries: string[] }) {
  const [typed, setTyped] = useState("");
  const [asking, setAsking] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  function ask() {
    setError(undefined);
    start(async () => {
      const result = await checkPrivate(typed);
      if ("error" in result) setError(result.error);
      else if (entries.includes(result.entry)) setError("That is on your list already.");
      else setAsking([result.entry]);
    });
  }

  return (
    <div className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-ink-2">Private addresses</h3>
      <p id="private-hint" className="text-[13.5px] text-ink-3">
        Your email and meetings with these never come into the CRM, even if they are a contact. Adding one also removes what is
        already here from your mailbox. Only you can see this list.
      </p>
      {entries.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {entries.map((entry) => (
            <li key={entry} className="flex min-w-0 items-center gap-1 rounded-md bg-sunken py-0.5 pr-0.5 pl-2.5 text-[13.5px]">
              <span className="min-w-0 [overflow-wrap:anywhere]">{entry}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon btn-sm shrink-0 pointer-coarse:size-10"
                aria-label={`Stop keeping ${entry} private`}
                title="Take off the list. New email with them can come in again."
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    await removePrivate(entry);
                    toast.success(`${entry} is off the list. New email with them can come in again.`);
                  })
                }
              >
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
      >
        <input
          className="input min-w-0 flex-1 basis-56 sm:max-w-xs"
          aria-label="Address or domain to keep private"
          aria-describedby="private-hint"
          placeholder="jo@example.com or example.com"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          maxLength={320}
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <button type="submit" className="btn pointer-coarse:h-10" disabled={pending}>
          Keep private…
        </button>
      </form>
      <FormError>{error}</FormError>
      <KeepPrivateDialog choices={asking} onClose={() => setAsking([])} onDone={() => setTyped("")} />
    </div>
  );
}
