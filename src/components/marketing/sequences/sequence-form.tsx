"use client";

import Link from "next/link";

import { createSequence, renameSequence } from "@/app/(app)/sequences/actions";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { useActionForm } from "@/lib/use-action-form";

export function SequenceForm({
  sequence,
}: {
  sequence?: { id: string; name: string; description: string | null; version: string };
}) {
  const form = useActionForm(sequence ? renameSequence.bind(null, sequence.id) : createSequence);
  const errors = form.state?.fieldErrors;
  return (
    <form {...form.props} className="grid gap-4">
      <Section>
        <div className="grid gap-4">
          <Field label="Name" htmlFor="name" error={errors?.name}>
            <input id="name" name="name" className="input" required maxLength={120} defaultValue={sequence?.name} autoComplete="off" placeholder="After a demo" />
          </Field>
          <Field label="What it is for" htmlFor="description" optional error={errors?.description}>
            <input id="description" name="description" className="input" maxLength={300} defaultValue={sequence?.description ?? ""} autoComplete="off" />
          </Field>
        </div>
      </Section>
      <FormError>{form.state?.error}</FormError>
      {sequence ? <input type="hidden" name="version" value={sequence.version} /> : null}
      <div className="flex justify-end gap-2">
        <Link href={sequence ? `/sequences/${sequence.id}` : "/sequences"} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{sequence ? "Save" : "Create and add steps"}</SubmitButton>
      </div>
    </form>
  );
}
