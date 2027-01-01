"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { ConfirmButton } from "@/components/kit/confirm-button";
import type { DeleteImpact } from "@/lib/crm/contacts-words";
import { counted } from "@/lib/crm/views";

import { deleteRecords, getDeleteImpact, type Listed } from "./actions";

const WORDS = {
  contacts: { one: "contact", many: "contacts" },
  organizations: { one: "company", many: "companies" },
};

type DeleteButtonProps = {
  entity: Listed;
  ids: string[];
  /** The record's name, when there is just one. */
  name?: string;
  /** Go back to the list afterwards: the page being looked at is about to be gone. */
  leave?: boolean;
  onDone?: () => void;
  className?: string;
  children: ReactNode;
};

/** Deletes one or many records, after saying exactly what goes and what stays. */
export function DeleteButton({ entity, ids, name, leave, onDone, className, children }: DeleteButtonProps) {
  const { one, many } = WORDS[entity];
  const what = ids.length === 1 ? one : many;
  // How many would go. Nobody can confirm before the dialog has said what that means.
  const [count, setCount] = useState(0);
  return (
    <ConfirmButton
      title={name ? `Delete ${name}?` : `Delete ${counted(ids.length, one, many)}?`}
      description={<Impact entity={entity} ids={ids} onCount={setCount} />}
      confirmDisabled={count === 0}
      confirmLabel={`Delete ${what}`}
      className={className}
      action={async () => {
        const result = await deleteRecords(entity, ids, leave);
        if (result.error) return { error: result.error };
        toast.success(result.message);
        onDone?.();
      }}
    >
      {children}
    </ConfirmButton>
  );
}

/** Counted when the dialog opens, so it is never out of date. */
function Impact({ entity, ids, onCount }: { entity: Listed; ids: string[]; onCount: (count: number) => void }) {
  const [impact, setImpact] = useState<DeleteImpact | "failed">();
  useEffect(() => {
    let current = true;
    getDeleteImpact(entity, ids).then(
      (found) => {
        if (!current) return;
        setImpact(found);
        onCount(found.count);
      },
      () => current && setImpact("failed"),
    );
    return () => {
      current = false;
      onCount(0);
    };
  }, [entity, ids, onCount]);

  if (!impact) {
    return (
      <p className="flex items-center gap-2 py-2">
        <Loader2 size={15} className="animate-spin" aria-hidden /> Checking what belongs to {ids.length === 1 ? "it" : "them"}…
      </p>
    );
  }
  if (impact === "failed") return <p>Could not check what would go. Close this and try again.</p>;

  const { count, goes, stays, blocked } = impact;
  return (
    <div className="grid max-h-[50vh] gap-3 overflow-y-auto text-[13.5px] text-ink-2">
      {blocked.length > 0 ? (
        <div>
          <p className="font-semibold text-ink">
            {count > 0 ? `${blocked.length} will be kept` : "This cannot be deleted yet"}
          </p>
          <p>
            A company with quotes or contracts has to stay, or they would lose their customer. Merge it with another
            company, or delete those first.
          </p>
          <ul className="mt-1 list-disc pl-5">
            {blocked.slice(0, 10).map((b) => (
              <li key={b.id}>
                {b.name}: {b.reason}
              </li>
            ))}
            {blocked.length > 10 ? <li>and {blocked.length - 10} more</li> : null}
          </ul>
        </div>
      ) : null}
      {count > 0 && goes.length > 0 ? <Lines title="This goes too" lines={goes} /> : null}
      {count > 0 && stays.length > 0 ? <Lines title="This stays" lines={stays} /> : null}
      {count > 0 ? <p>This cannot be undone.</p> : null}
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  return (
    <div>
      <p className="font-semibold text-ink">{title}</p>
      <ul className="list-disc pl-5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
