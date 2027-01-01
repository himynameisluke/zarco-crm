"use client";

import { useState, useTransition } from "react";
import { Building2, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { createCompanyForAccount, linkAccount } from "@/app/(app)/licences/actions";
import { EntityPicker } from "@/components/kit/entity-picker";
import { FormError } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Suggestion } from "@/lib/licensing/match";

const ROW =
  "flex w-full items-center gap-3 rounded-lg border border-line px-3 py-2.5 text-left hover:bg-sunken disabled:opacity-50";

/** Says which company an account belongs to: the likeliest ones first, then any other, or a new one. */
export function LinkCompany({
  account,
  suggestions,
  label = "Link to a company",
  className = "btn btn-sm pointer-coarse:h-10",
}: {
  account: { id: string; name: string };
  suggestions: Suggestion[];
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<{ error?: string } | void>, done: string) {
    setError(undefined);
    startTransition(async () => {
      const result = await action();
      if (result?.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      toast.success(done);
    });
  }
  const link = (company: { id: string; name: string }) =>
    run(() => linkAccount(account.id, company.id), `${account.name} linked to ${company.name}`);

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Dialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
        {/* The list of companies opens over the edge of the dialog, so nothing may be cut off. */}
        <DialogContent className="overflow-visible sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Which company is {account.name}?</DialogTitle>
            <DialogDescription>
              Its licences and invoices then show on the company&apos;s page. A company that pays is marked as a customer.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {suggestions.map((s) => (
              <button key={s.id} type="button" className={ROW} disabled={pending} onClick={() => link(s)}>
                <Building2 size={16} className="shrink-0 text-link" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{s.name}</span>
                  <span className="block text-[13px] text-ink-3">{s.why}</span>
                </span>
              </button>
            ))}
            <EntityPicker
              kind="organization"
              placeholder={suggestions.length > 0 ? "Choose another company" : "Choose a company"}
              disabled={pending}
              onChange={(option) => option && link({ id: option.id, name: option.label })}
            />
            <button
              type="button"
              className={ROW}
              disabled={pending}
              onClick={() => run(() => createCompanyForAccount(account.id), `${account.name} added as a company`)}
            >
              {pending ? (
                <Loader2 size={16} className="shrink-0 animate-spin text-ink-4" aria-hidden />
              ) : (
                <Plus size={16} className="shrink-0 text-link" aria-hidden />
              )}
              <span className="min-w-0 truncate">Create the company “{account.name}”</span>
            </button>
          </div>
          <FormError>{error}</FormError>
        </DialogContent>
      </Dialog>
    </>
  );
}
