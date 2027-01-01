"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { MoreHorizontal } from "lucide-react";
import { toast } from "sonner";

import { removeDealPerson, setDealPerson, setMainContact } from "@/app/(app)/deals/actions";
import { addContact } from "@/app/(app)/deals/form-lookups";
import { PersonAvatar } from "@/components/kit/avatar";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Pill } from "@/components/kit/pill";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DEAL_ROLES } from "@/lib/crm/vocabulary";
import type { DealPerson } from "@/lib/deals/detail";

type DealPeopleProps = { dealId: string; organizationId: string | null; people: DealPerson[] };

/** Who is on the deal and what part they play. */
export function DealPeople({ dealId, organizationId, people }: DealPeopleProps) {
  const [pending, startTransition] = useTransition();
  // Counting up empties the picker after somebody is added.
  const [added, setAdded] = useState(0);

  function run(change: () => Promise<{ error?: string }>, done?: () => void) {
    startTransition(async () => {
      const result = await change().catch(() => ({ error: "That did not save. Try again." }));
      if (result.error) toast.error(result.error);
      else done?.();
    });
  }

  return (
    <div className="space-y-3">
      {people.length > 0 ? (
        <ul className="space-y-3">
          {people.map((p) => (
            <li key={p.id} className="flex items-start gap-2.5">
              <PersonAvatar name={p.name} size={30} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2">
                  <Link href={`/contacts/${p.id}`} className="font-semibold [overflow-wrap:anywhere] hover:underline">
                    {p.name}
                  </Link>
                  {p.main ? <Pill tone="info">Main contact</Pill> : null}
                </div>
                {p.title ? <p className="text-[12.5px] text-ink-3">{p.title}</p> : null}
                <select
                  aria-label={`${p.name}'s role`}
                  value={p.role ?? ""}
                  disabled={pending}
                  onChange={(e) => run(() => setDealPerson(dealId, p.id, e.target.value))}
                  className="input mt-1 h-7 w-auto text-[12.5px] pointer-coarse:h-10"
                >
                  <option value="">No role</option>
                  {DEAL_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`More for ${p.name}`}
                  disabled={pending}
                  className="btn btn-ghost btn-icon btn-sm pointer-coarse:size-10"
                >
                  <MoreHorizontal size={15} aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {p.main ? null : (
                    <DropdownMenuItem onClick={() => run(() => setMainContact(dealId, p.id))}>
                      Make main contact
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => run(() => removeDealPerson(dealId, p.id))}>
                    Take off this deal
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13.5px] text-ink-3">Nobody yet. Add the person you are talking to.</p>
      )}
      <EntityPicker
        key={added}
        kind="contact"
        placeholder="Add a person"
        disabled={pending}
        onChange={(c) => {
          if (!c) return;
          run(
            () => (people.length === 0 ? setMainContact(dealId, c.id) : setDealPerson(dealId, c.id, people.find((p) => p.id === c.id)?.role ?? "")),
            () => setAdded((n) => n + 1),
          );
        }}
        onCreate={async (name) => {
          const result = await addContact(name, organizationId);
          if ("error" in result) throw new Error(result.error);
          return result.option;
        }}
      />
    </div>
  );
}
