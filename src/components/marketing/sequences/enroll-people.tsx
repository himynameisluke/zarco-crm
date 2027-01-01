"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { startContacts, startList } from "@/app/(app)/sequences/actions";
import { EntityPicker } from "@/components/kit/entity-picker";

/** Adds one person, or everybody on a list. */
export function EnrollPeople({ sequenceId, lists }: { sequenceId: string; lists: Array<{ id: string; name: string }> }) {
  const [person, setPerson] = useState<{ id: string; label: string } | null>(null);
  const [list, setList] = useState("");
  const [round, setRound] = useState(0);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<{ error?: string; message?: string }>, onDone: () => void) =>
    startTransition(async () => {
      const result = await action();
      if (result.error) toast.error(result.error);
      else {
        toast.success(result.message);
        onDone();
      }
    });

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <p className="text-[13px] font-semibold text-ink-2">One person</p>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <EntityPicker key={round} kind="contact" placeholder="Find a contact" disabled={pending} onChange={setPerson} />
          </div>
          <button
            type="button"
            className="btn"
            disabled={pending || !person}
            // Asked for by name, so having been through it before is no reason to refuse.
            onClick={() =>
              person &&
              run(() => startContacts(sequenceId, [person.id], true), () => {
                setPerson(null);
                setRound((n) => n + 1);
              })
            }
          >
            {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
            Add
          </button>
        </div>
      </div>
      {lists.length > 0 ? (
        <div className="grid gap-1.5">
          <label htmlFor="enrol-list" className="text-[13px] font-semibold text-ink-2">
            Everybody on a list
          </label>
          <div className="flex gap-2">
            <select id="enrol-list" className="input min-w-0" value={list} onChange={(e) => setList(e.target.value)}>
              <option value="">Choose a list</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn"
              disabled={pending || !list}
              onClick={() => run(() => startList(sequenceId, list), () => setList(""))}
            >
              Add all
            </button>
          </div>
          <p className="text-[12.5px] text-ink-3">
            Whoever is on it now. People who have been through this sequence before are left out.
          </p>
        </div>
      ) : null}
    </div>
  );
}
