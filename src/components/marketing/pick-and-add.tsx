"use client";

import { addContactToList } from "@/app/(app)/lists/actions";
import { startContacts } from "@/app/(app)/sequences/actions";

import { useStart } from "./sequences/use-start";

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
  const { run, pending, question } = useStart();
  if (options.length === 0) return null;
  const label = to === "list" ? "Add to a list…" : "Start a sequence…";
  return (
    <>
      {question}
      <select
        className="input"
        aria-label={label}
        value=""
        disabled={pending}
        onChange={(e) => {
          const id = e.target.value;
          if (!id) return;
          run((confirmed) =>
            to === "list" ? addContactToList(id, contactId) : startContacts(id, [contactId], { again: true, confirmed }),
          );
        }}
      >
        <option value="">{label}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </>
  );
}
