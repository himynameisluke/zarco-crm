"use client";

import { useRef, useState, type ComponentProps } from "react";
import Link from "next/link";

import { createCampaign, updateCampaign } from "@/app/(app)/campaigns/actions";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Section } from "@/components/kit/page";
import { TemplateStart, type TemplateOption } from "@/components/marketing/template-start";
import { useActionForm } from "@/lib/use-action-form";

type Editor = Parameters<NonNullable<ComponentProps<typeof RichTextEditor>["onReady"]>>[0];

export type CampaignFormProps = {
  /** When editing. */
  campaignId?: string;
  version?: string;
  values: {
    name: string;
    listId: string;
    sender: string;
    fromEmail: string;
    fromName: string;
    replyTo: string;
    subject: string;
    previewText: string;
    bodyHtml: string;
    trackOpens: boolean;
    trackClicks: boolean;
  };
  lists: Array<{ id: string; name: string; reachable: number }>;
  templates: TemplateOption[];
  /** Null when Resend is not connected. `domains` is null when its key may not look them up. */
  resend: { domains: string[] | null; fromEmail: string } | null;
  /** The person's own, and the campaign's if that is somebody else's. */
  mailboxes: Array<{ id: string; label: string }>;
  mailboxLimits: string;
};

export function CampaignForm(props: CampaignFormProps) {
  const { campaignId, values, lists, templates, resend, mailboxes } = props;
  const form = useActionForm(campaignId ? updateCampaign.bind(null, campaignId) : createCampaign);
  const errors = form.state?.fieldErrors;
  const [sender, setSender] = useState(values.sender);
  const editor = useRef<Editor>(null);
  const subject = useRef<HTMLInputElement>(null);

  const fromHint = resend?.domains?.length
    ? `Ends in ${resend.domains.map((d) => `@${d}`).join(" or ")}`
    : resend?.domains
      ? "Resend has not verified a domain yet, so nothing can be sent."
      : undefined;

  return (
    <form {...form.props} className="grid gap-4">
      <Section title="Who and from whom">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Campaign name" htmlFor="name" error={errors?.name} hint="Only you and your colleagues see it.">
            <input id="name" name="name" className="input" required maxLength={200} defaultValue={values.name} autoComplete="off" />
          </Field>
          <Field
            label="Send to"
            htmlFor="listId"
            error={errors?.listId}
            hint={
              lists.length === 0 ? (
                <>
                  There are no lists yet. <Link href="/lists/new" className="link">Make one</Link> and come back.
                </>
              ) : (
                "Whoever is on the list at the moment it goes."
              )
            }
          >
            <select id="listId" name="listId" className="input" defaultValue={values.listId}>
              <option value="">Choose a list</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.reachable.toLocaleString("en-GB")})
                </option>
              ))}
            </select>
          </Field>
          {mailboxes.length > 0 ? (
            <Field
              label="Send through"
              htmlFor="sender"
              className="sm:col-span-2"
              error={errors?.sender}
              hint={sender === "resend" ? "Made for sending to many people at once, and reports what was delivered." : props.mailboxLimits}
            >
              <select id="sender" name="sender" className="input" value={sender} onChange={(e) => setSender(e.target.value)}>
                <option value="resend">Resend</option>
                {mailboxes.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
          <Field label="From name" htmlFor="fromName" optional error={errors?.fromName}>
            <input id="fromName" name="fromName" className="input" maxLength={120} defaultValue={values.fromName} autoComplete="off" />
          </Field>
          {sender !== "resend" ? null : resend ? (
            <Field label="From address" htmlFor="fromEmail" error={errors?.fromEmail} hint={fromHint}>
              <input id="fromEmail" name="fromEmail" type="email" className="input" defaultValue={values.fromEmail || resend.fromEmail} autoComplete="off" />
            </Field>
          ) : (
            <div className="self-end text-[13.5px] text-ink-3">
              Resend is not connected, so there is no address to send from yet. You can write the campaign now.{" "}
              <Link href="/settings/integrations" className="link">
                Open Connections
              </Link>
            </div>
          )}
          <Field
            label="Replies go to"
            htmlFor="replyTo"
            optional
            error={errors?.replyTo}
            hint="Leave empty for the address it is sent from. Use one that somebody reads."
          >
            <input id="replyTo" name="replyTo" type="email" className="input" defaultValue={values.replyTo} autoComplete="off" />
          </Field>
        </div>
      </Section>
      <Section
        title="The email"
        action={
          <TemplateStart
            templates={templates}
            isEmpty={() => !subject.current?.value.trim() && (editor.current?.isEmpty ?? true)}
            onUse={(template) => {
              if (subject.current) subject.current.value = template.subject;
              editor.current?.commands.setContent(template.bodyHtml);
            }}
          />
        }
      >
        <div className="grid gap-4">
          <Field label="Subject" htmlFor="subject" error={errors?.subject} hint="Fields work here too, such as {{first_name|there}}.">
            <input ref={subject} id="subject" name="subject" className="input" maxLength={500} defaultValue={values.subject} autoComplete="off" />
          </Field>
          <Field
            label="Preview text"
            htmlFor="previewText"
            optional
            error={errors?.previewText}
            hint="The line mail apps show after the subject."
          >
            <input id="previewText" name="previewText" className="input" maxLength={200} defaultValue={values.previewText} autoComplete="off" />
          </Field>
          <div className="grid gap-1.5">
            <RichTextEditor
              name="bodyHtml"
              label="The email"
              defaultValue={values.bodyHtml}
              mergeFields
              minHeight={320}
              onReady={(e) => {
                editor.current = e;
              }}
            />
            <p className="text-[12.5px] text-ink-3">
              Your company details and an unsubscribe link are added at the bottom of every copy.
            </p>
            {errors?.bodyHtml ? <FormError>{errors.bodyHtml}</FormError> : null}
          </div>
          <fieldset className="grid gap-2 text-[13.5px]">
            <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">Keep count of</legend>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="trackOpens" className="size-4" defaultChecked={values.trackOpens} />
              Opens <span className="text-ink-3">(an estimate: some mail apps hide them)</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="trackClicks" className="size-4" defaultChecked={values.trackClicks} />
              Clicks on links
            </label>
          </fieldset>
        </div>
      </Section>
      <FormError>{form.state?.error}</FormError>
      {props.version ? <input type="hidden" name="version" value={props.version} /> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-[13px] text-ink-3">Nothing is sent until you press Send on the next page.</p>
        <Link href={campaignId ? `/campaigns/${campaignId}` : "/campaigns"} className="btn">
          Cancel
        </Link>
        <SubmitButton pending={form.pending}>Save and review</SubmitButton>
      </div>
    </form>
  );
}
