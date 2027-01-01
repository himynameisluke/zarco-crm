"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { addSuggestions, ignoreSuggestions } from "@/app/(app)/inbox/people/actions";
import { KeepPrivateDialog } from "@/components/email/keep-private-dialog";
import { PersonAvatar } from "@/components/kit/avatar";
import { Pill } from "@/components/kit/pill";
import { privateChoices } from "@/lib/email/private";
import type { Suggestion } from "@/lib/email/people";

import { AddPersonDialog } from "./add-person-dialog";

export type ShownSuggestion = Omit<Suggestion, "lastSeenAt"> & { seen: string };

const nameOf = (p: ShownSuggestion) => [p.firstName, p.lastName].filter(Boolean).join(" ") || p.email;
const count = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** People to add to the CRM or to ignore, one by one or several together. */
export function SuggestionList({ people, ignored }: { people: ShownSuggestion[]; ignored: boolean }) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState<ShownSuggestion | null>(null);
  const [hiding, setHiding] = useState<string[]>([]);
  const [pending, start] = useTransition();
  // Somebody chosen may have left the list since.
  const ids = people.filter((p) => chosen.has(p.id)).map((p) => p.id);

  function toggle(id: string) {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  }

  function ignore(which: string[], on: boolean) {
    start(async () => {
      const { error } = await ignoreSuggestions(which, on);
      if (error) return void toast.error(error);
      setChosen(new Set());
      toast.success(on ? `Ignored ${count(which.length)}` : `${count(which.length)} back in the list`, {
        action: { label: "Undo", onClick: () => void ignoreSuggestions(which, !on) },
      });
    });
  }

  function addAll() {
    start(async () => {
      const { error, added } = await addSuggestions(ids);
      if (error) return void toast.error(error);
      setChosen(new Set());
      toast.success(`Added ${count(added ?? 0)}. We are looking in your mailbox for earlier email with them.`);
    });
  }

  return (
    <>
      <div className="card">
        {/* Stays in sight, as the people chosen can be far down the list. */}
        <div className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-t-lg border-b border-line bg-surface px-4 py-2">
          <label className="flex items-center gap-3 text-[13.5px] pointer-coarse:min-h-10">
            <input
              type="checkbox"
              className="size-4.5 accent-(--blue)"
              checked={ids.length === people.length}
              ref={(el) => {
                if (el) el.indeterminate = ids.length > 0 && ids.length < people.length;
              }}
              onChange={(e) => setChosen(new Set(e.target.checked ? people.map((p) => p.id) : []))}
            />
            {ids.length === 0 ? "Choose all on this page" : `${ids.length} chosen`}
          </label>
          {ids.length > 0 ? (
            <div className="ml-auto flex gap-2">
              {ignored ? null : (
                <button type="button" className="btn btn-sm pointer-coarse:h-10" disabled={pending} onClick={() => ignore(ids, true)}>
                  Ignore
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary btn-sm pointer-coarse:h-10"
                disabled={pending}
                onClick={() => (ignored ? ignore(ids, false) : addAll())}
              >
                {pending ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
                {ignored ? "Put back" : "Add to contacts"}
              </button>
            </div>
          ) : null}
        </div>
        <ul className="divide-y divide-line-soft">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <label className="flex min-w-0 flex-1 basis-60 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4.5 shrink-0 accent-(--blue)"
                  aria-label={`Choose ${nameOf(p)}`}
                  checked={chosen.has(p.id)}
                  onChange={() => toggle(p.id)}
                />
                <PersonAvatar name={nameOf(p)} size={32} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{nameOf(p)}</span>
                  <span className="block truncate text-[13px] text-ink-3">{p.email}</span>
                </span>
              </label>
              <div className="min-w-0 basis-full pl-7.5 text-[13px] text-ink-3 md:flex-1 md:basis-60 md:pl-0">
                <p className="flex items-center gap-1.5">
                  {p.company ? (
                    <>
                      <span className="truncate">{p.company.name}</span>
                      {p.company.id ? null : <Pill tone="info">New company</Pill>}
                    </>
                  ) : (
                    "No company"
                  )}
                </p>
                <p className="truncate">
                  {p.messageCount} {p.messageCount === 1 ? "email" : "emails"}, {p.seen}
                  {p.lastSubject ? `: ${p.lastSubject}` : ""}
                </p>
              </div>
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm pointer-coarse:h-10"
                  disabled={pending}
                  onClick={() => setHiding(privateChoices(p.email))}
                >
                  Keep private…
                </button>
                {ignored ? (
                  <button type="button" className="btn btn-sm pointer-coarse:h-10" disabled={pending} onClick={() => ignore([p.id], false)}>
                    Put back
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm pointer-coarse:h-10"
                      disabled={pending}
                      onClick={() => ignore([p.id], true)}
                    >
                      Ignore
                    </button>
                    <button type="button" className="btn btn-sm pointer-coarse:h-10" disabled={pending} onClick={() => setAdding(p)}>
                      Add…
                    </button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
      <AddPersonDialog person={adding} onClose={() => setAdding(null)} />
      <KeepPrivateDialog choices={hiding} onClose={() => setHiding([])} />
    </>
  );
}
