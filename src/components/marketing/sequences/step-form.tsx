"use client";

import { useRef, useState, type ComponentProps } from "react";
import Link from "next/link";
import { ListChecks, Mail } from "lucide-react";

import { saveStep } from "@/app/(app)/sequences/actions";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { TemplateStart, type TemplateOption } from "@/components/marketing/template-start";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

type Editor = Parameters<NonNullable<ComponentProps<typeof RichTextEditor>["onReady"]>>[0];

type StepFormProps = {
  sequenceId: string;
  /** Where a new step goes, counting from 0. Also how an existing one is numbered. */
  position: number;
  step?: {
    id: string;
    kind: "email" | "task";
    delayDays: number;
    subject: string | null;
    bodyHtml: string | null;
    taskTitle: string | null;
    version: string;
  };
  /** Whether an email comes before this one, which it can be a reply to. */
  followsEmail: boolean;
  templates: TemplateOption[];
};

const KINDS = [
  { value: "email", label: "Send an email", icon: Mail },
  { value: "task", label: "Give me a task", icon: ListChecks },
] as const;

export function StepForm({ sequenceId, position, step, followsEmail, templates }: StepFormProps) {
  const form = useActionForm(saveStep.bind(null, sequenceId, step ? { stepId: step.id } : { position }));
  const errors = form.state?.fieldErrors;
  const [kind, setKind] = useState(step?.kind ?? "email");
  const editor = useRef<Editor>(null);
  const subject = useRef<HTMLInputElement>(null);

  return (
    <form {...form.props} className="grid gap-4">
      <Section
        title={`Step ${position + 1}`}
        action={
          kind === "email" ? (
            <TemplateStart
              templates={templates}
              isEmpty={() => !subject.current?.value.trim() && (editor.current?.isEmpty ?? true)}
              onUse={(template) => {
                if (subject.current) subject.current.value = template.subject;
                editor.current?.commands.setContent(template.bodyHtml);
              }}
            />
          ) : null
        }
      >
        <div className="grid gap-4">
          <input type="hidden" name="kind" value={kind} data-unsaved="ignore" />
          {step ? null : (
            <div role="group" aria-label="What happens" className="flex flex-wrap gap-2">
              {KINDS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={kind === value}
                  onClick={() => setKind(value)}
                  className={cn("btn", kind === value && "border-link bg-link-soft text-link-hover hover:bg-link-soft")}
                >
                  <Icon size={15} aria-hidden />
                  {label}
                </button>
              ))}
            </div>
          )}
          <Field
            label={position === 0 ? "Working days to wait after somebody is added" : `Working days to wait after step ${position}`}
            htmlFor="delayDays"
            error={errors?.delayDays}
            hint="0 means as soon as it can: weekdays, 9:00 to 17:00, UK time."
          >
            <input
              id="delayDays"
              name="delayDays"
              type="number"
              inputMode="numeric"
              min={0}
              max={365}
              required
              className="input t-num w-24"
              defaultValue={step?.delayDays ?? (position === 0 ? 0 : 3)}
            />
          </Field>
          {kind === "email" ? (
            <>
              <Field
                label="Subject"
                htmlFor="subject"
                optional={followsEmail}
                error={errors?.subject}
                hint={
                  followsEmail
                    ? "Leave it empty to send this as a reply to the email before, in the same conversation."
                    : "Fields work here too, such as {{first_name|there}}."
                }
              >
                <input
                  ref={subject}
                  id="subject"
                  name="subject"
                  className="input"
                  maxLength={500}
                  required={!followsEmail}
                  defaultValue={step?.subject ?? ""}
                  autoComplete="off"
                />
              </Field>
              <div className="grid gap-1.5">
                <RichTextEditor
                  name="bodyHtml"
                  label="The email"
                  defaultValue={step?.bodyHtml ?? ""}
                  mergeFields
                  minHeight={240}
                  onReady={(e) => {
                    editor.current = e;
                  }}
                />
                <p className="text-[12.5px] text-ink-3">
                  Your company details and an unsubscribe link are added at the bottom.
                </p>
              </div>
            </>
          ) : (
            <Field
              label="What to do"
              htmlFor="taskTitle"
              error={errors?.taskTitle}
              hint="Goes to whoever added the person, due the same day. The next step does not wait for it to be done."
            >
              <input
                id="taskTitle"
                name="taskTitle"
                className="input"
                required
                maxLength={200}
                defaultValue={step?.taskTitle ?? ""}
                autoComplete="off"
                placeholder="Ring {{first_name|them}} about the trial"
              />
            </Field>
          )}
        </div>
      </Section>
      <FormError>{form.state?.error}</FormError>
      {step ? <input type="hidden" name="version" value={step.version} /> : null}
      <div className="flex justify-end gap-2">
        <Link href={`/sequences/${sequenceId}`} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>{step ? "Save step" : "Add step"}</SubmitButton>
      </div>
    </form>
  );
}
