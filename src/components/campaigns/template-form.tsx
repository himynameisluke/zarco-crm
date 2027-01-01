"use client";

import Link from "next/link";

import { saveTemplate } from "@/app/(app)/campaigns/templates/actions";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { useActionForm } from "@/lib/use-action-form";

export function TemplateForm({
  template,
}: {
  template?: { id: string; name: string; subject: string; bodyHtml: string; version: string };
}) {
  const form = useActionForm(saveTemplate.bind(null, template?.id ?? null));
  const errors = form.state?.fieldErrors;
  return (
    <form {...form.props} className="grid gap-4">
      <Section>
        <div className="grid gap-4">
          <Field label="Template name" htmlFor="name" error={errors?.name}>
            <input id="name" name="name" className="input" required maxLength={120} defaultValue={template?.name} autoComplete="off" />
          </Field>
          <Field label="Subject" htmlFor="subject" optional error={errors?.subject}>
            <input id="subject" name="subject" className="input" maxLength={500} defaultValue={template?.subject} autoComplete="off" />
          </Field>
          <div className="grid gap-1.5">
            <RichTextEditor name="bodyHtml" label="The email" defaultValue={template?.bodyHtml} mergeFields minHeight={280} />
            <p className="text-[12.5px] text-ink-3">
              Use Insert field for a name or company. To say what to use when somebody has none, write {"{{first_name|there}}"}.
            </p>
          </div>
        </div>
      </Section>
      <FormError>{form.state?.error}</FormError>
      {template ? <input type="hidden" name="version" value={template.version} /> : null}
      <div className="flex justify-end gap-2">
        <Link href="/campaigns/templates" className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>Save template</SubmitButton>
      </div>
    </form>
  );
}
