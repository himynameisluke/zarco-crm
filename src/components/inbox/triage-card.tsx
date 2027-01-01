"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { dismissTriageItem, fileTriageItem } from "@/app/(app)/inbox/triage/actions";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import type { EntityKind } from "@/lib/crm/search";
import type { TriageItem } from "@/lib/email/triage";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

const KINDS: [EntityKind, string, add: { label: string; href: string }][] = [
  ["contact", "Contact", { label: "New contact", href: "/contacts/new" }],
  ["organization", "Company", { label: "New company", href: "/organizations/new" }],
  ["deal", "Deal", { label: "New deal", href: "/deals/new" }],
  ["project", "Project", { label: "New project", href: "/projects/new" }],
];
const LOG_AS: [TriageItem["logAs"] | "call", string][] = [
  ["note", "Note"],
  ["call", "Call"],
  ["meeting", "Meeting"],
  ["email", "Email"],
];

/** Something that came in from another tool, and where to put it. */
export function TriageCard({ item }: { item: TriageItem & { received: string } }) {
  const [kind, setKind] = useState<EntityKind>("contact");
  const [whole, setWhole] = useState(false);
  const [dismissing, startDismiss] = useTransition();
  const form = useActionForm(fileTriageItem.bind(null, item.id), {
    onSuccess: () => toast.success("Filed on the timeline"),
  });
  const errors = form.state?.fieldErrors;
  const add = KINDS.find(([value]) => value === kind)?.[2];
  const isLong = (item.body?.length ?? 0) > 280 || (item.body?.split("\n").length ?? 0) > 4;

  function dismiss() {
    startDismiss(async () => {
      const { error } = await dismissTriageItem(item.id, true);
      if (error) return void toast.error(error);
      toast.success("Dismissed", {
        action: { label: "Undo", onClick: () => void dismissTriageItem(item.id, false) },
      });
    });
  }

  return (
    <article className="card p-4">
      <h2 className="text-[15px] font-semibold [overflow-wrap:anywhere]">{item.title}</h2>
      <p className="text-[13px] text-ink-3">
        {item.label}, {item.received}
      </p>
      {item.body ? (
        <p className={cn("mt-2 whitespace-pre-wrap text-ink-2 [overflow-wrap:anywhere]", !whole && isLong && "line-clamp-4")}>{item.body}</p>
      ) : null}
      {isLong ? (
        <button type="button" className="link mt-1 text-[13px] pointer-coarse:py-2" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : "Show all"}
        </button>
      ) : null}
      <form {...form.props} className="mt-4 grid gap-3 border-t border-line-soft pt-4">
        <div className="grid gap-3 sm:grid-cols-[130px_1fr_130px]">
          <Field label="About a" htmlFor={`kind-${item.id}`} error={errors?.kind}>
            <select
              id={`kind-${item.id}`}
              name="kind"
              className="input"
              value={kind}
              onChange={(e) => setKind(e.target.value as EntityKind)}
            >
              {KINDS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Which one"
            htmlFor={`subject-${item.id}`}
            error={errors?.subjectId}
            hint={
              add ? (
                <>
                  Not in the CRM yet?{" "}
                  <a href={add.href} target="_blank" rel="noopener" className="link">
                    {add.label}
                  </a>{" "}
                  opens in a new tab. Then choose it here.
                </>
              ) : undefined
            }
          >
            <EntityPicker key={kind} kind={kind} id={`subject-${item.id}`} name="subjectId" invalid={Boolean(errors?.subjectId)} />
          </Field>
          <Field label="Log it as" htmlFor={`log-${item.id}`} error={errors?.logAs}>
            <select id={`log-${item.id}`} name="logAs" className="input" defaultValue={item.logAs}>
              {LOG_AS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <FormError>{errors ? null : form.state?.error}</FormError>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" disabled={dismissing || form.pending} onClick={dismiss}>
            Dismiss
          </button>
          <SubmitButton pending={form.pending} tone="plain" pendingLabel="Filing…">
            File it
          </SubmitButton>
        </div>
      </form>
    </article>
  );
}

export function PutBackButton({ itemId }: { itemId: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-sm pointer-coarse:h-10"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { error } = await dismissTriageItem(itemId, false);
          if (error) toast.error(error);
          else toast.success("Back in the list to file");
        })
      }
    >
      Put back
    </button>
  );
}
