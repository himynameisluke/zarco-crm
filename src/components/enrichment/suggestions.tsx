"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { applySuggestion, ignoreSuggestion } from "@/lib/enrichment/actions";

type Item = { field: string; label: string; value: string; current: string; source: string };

/** Values that were found and differ from what somebody typed. Nothing changes until they say so. */
export function Suggestions({ organizationId, items }: { organizationId: string; items: Item[] }) {
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string>();

  function answer(item: Item, use: boolean) {
    setBusy(item.field);
    startTransition(async () => {
      const send = use ? applySuggestion : ignoreSuggestion;
      const { error } = await send(organizationId, { field: item.field, value: item.value, current: item.current }).catch(
        () => ({ error: "That did not work. Try again." }),
      );
      if (error) toast.error(error);
      else if (use) toast.success(`${item.label} changed`);
    });
  }

  return (
    <div className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-ink-2">Different from what you have</h3>
      <ul className="grid gap-2">
        {items.map((item) => (
          <li
            key={item.field}
            className="grid gap-2 rounded-lg bg-sky-soft p-3 text-[13.5px] @md:grid-cols-[1fr_auto] @md:items-center"
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p>
                <span className="text-ink-3">{item.label}: </span>
                {item.value}
              </p>
              <p className="text-[12.5px] text-ink-3">
                {item.source}. {item.current ? `You have “${item.current}”.` : "You have nothing here."}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-sm"
                disabled={pending}
                aria-label={`Use this ${item.label.toLowerCase()}`}
                onClick={() => answer(item, true)}
              >
                {pending && busy === item.field ? "Saving…" : "Use this"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={pending}
                aria-label={`Ignore this ${item.label.toLowerCase()}`}
                onClick={() => answer(item, false)}
              >
                Ignore
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
