"use client";

import { useState } from "react";
import { toast } from "sonner";

import { addSuggestion } from "@/app/(app)/inbox/people/actions";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useActionForm } from "@/lib/use-action-form";

import type { ShownSuggestion } from "./suggestion-list";

/** Adds one person, after a look at the name and company we have guessed. */
export function AddPersonDialog({ person, onClose }: { person: ShownSuggestion | null; onClose: () => void }) {
  return (
    <Dialog open={person !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">{person ? <AddPersonForm person={person} onDone={onClose} /> : null}</DialogContent>
    </Dialog>
  );
}

function AddPersonForm({ person, onDone }: { person: ShownSuggestion; onDone: () => void }) {
  const { company } = person;
  const isNew = company !== null && company.id === null;
  const [choosing, setChoosing] = useState(!isNew);
  const form = useActionForm(addSuggestion.bind(null, person.id), {
    onSuccess: () => {
      toast.success(`Added ${person.email} to contacts`);
      onDone();
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <form onSubmit={form.onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Add to contacts</DialogTitle>
        <DialogDescription>{person.email}</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name" htmlFor="person-first" error={errors?.firstName}>
          <input id="person-first" name="firstName" className="input" defaultValue={person.firstName} required maxLength={100} />
        </Field>
        <Field label="Last name" htmlFor="person-last" error={errors?.lastName} optional>
          <input id="person-last" name="lastName" className="input" defaultValue={person.lastName} maxLength={100} />
        </Field>
      </div>
      {choosing ? (
        <Field label="Company" htmlFor="person-company" error={errors?.organizationId} optional>
          <EntityPicker
            kind="organization"
            id="person-company"
            name="organizationId"
            defaultValue={company?.id ? { id: company.id, label: company.name } : null}
          />
        </Field>
      ) : (
        <Field
          label="New company"
          htmlFor="person-new-company"
          error={errors?.newCompany}
          hint={
            <>
              We do not have a company for {person.email.split("@")[1]}, so this one will be added.{" "}
              <button type="button" className="link" onClick={() => setChoosing(true)}>
                Choose one we have
              </button>
            </>
          }
        >
          <input id="person-new-company" name="newCompany" className="input" defaultValue={company?.name} required maxLength={200} />
        </Field>
      )}
      <label className="flex items-start gap-2.5">
        <input type="checkbox" name="pastMail" defaultChecked className="mt-0.5 size-4.5 shrink-0 accent-(--blue)" />
        <span>
          <span className="font-medium">Fetch my earlier email with them</span>
          <span className="block text-[13px] text-ink-3">
            From your own mailbox, for the whole team to read. It takes a minute.
          </span>
        </span>
      </label>
      <FormError>{errors ? null : form.state?.error}</FormError>
      <DialogFooter>
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <SubmitButton pending={form.pending} pendingLabel="Adding…">
          Add to contacts
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
