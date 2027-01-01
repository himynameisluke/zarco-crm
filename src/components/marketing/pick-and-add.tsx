"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { addContactToList } from "@/app/(app)/lists/actions";
import { startContacts } from "@/app/(app)/sequences/actions";

/** A dropdown that puts one contact on a list, or starts them on a sequence, as soon as one is chosen. */
export function PickAndAdd({
  contactId,
  to,
  options,
}: {
  contactId: string;
  to: "list" | "sequence";
  options: Array<{ id: string; name: string }>;
}) {
  const [pending, startTransition] = useTransition();
  if (options.length === 0) return null;
  const label = to === "list" ? "Add to a list…" : "Start a sequence…";
  return (
    <select
      className="input"
      aria-label={label}
      value=""
      disabled={pending}
      onChange={(e) => {
        const id = e.target.value;
        if (!id) return;
        startTransition(async () => {
          const result = to === "list" ? await addContactToList(id, contactId) : await startContacts(id, [contactId], true);
          if (result.error) toast.error(result.error);
          else toast.success(result.message);
        });
      }}
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}
