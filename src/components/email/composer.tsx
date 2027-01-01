"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import type { Editor } from "@tiptap/react";
import { Loader2, MailWarning, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import {
  filledTemplate,
  openComposer,
  sendComposed,
  type ComposedMessage,
  type ComposeSetup,
} from "@/app/(app)/inbox/compose-actions";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { EmptyState } from "@/components/empty-state";
import { EntityPicker } from "@/components/kit/entity-picker";
import { FormError } from "@/components/kit/form";
import type { EntityOption } from "@/lib/crm/search";

import { clearDraft, readDraft, saveDraft, type Draft } from "./drafts";
import { RecipientField, type Person } from "./recipient-field";

export type ComposerStart = {
  to: Person[];
  cc: Person[];
  subject: string;
  dealId: string | null;
  answering: ComposedMessage["answering"];
};

type ComposerProps = {
  start: ComposerStart;
  /** Tells this draft from others, so that what was typed comes back in the right place. */
  draftKey: string;
  onSent: (threadId: string | null) => void;
  onCancel: () => void;
};

/** Writes and sends one email from the person's own mailbox. Used in a window and under a conversation. */
export function Composer(props: ComposerProps) {
  const [setup, setSetup] = useState<ComposeSetup | "failed" | null>(null);
  const { dealId } = props.start;
  useEffect(() => {
    let current = true;
    openComposer(dealId)
      .then((s) => current && setSetup(s))
      .catch(() => current && setSetup("failed"));
    return () => {
      current = false;
    };
  }, [dealId]);

  if (setup === null) {
    return (
      <p role="status" className="flex items-center justify-center gap-2 py-20 text-ink-3">
        <Loader2 size={16} className="animate-spin" aria-hidden />
        Opening…
      </p>
    );
  }
  if (setup === "failed") {
    return <EmptyState icon={MailWarning} title="This could not be opened" description="Check your connection, then close this and try again." />;
  }
  if (!setup.mailbox) {
    if (setup.problem === "not_set_up") {
      return (
        <EmptyState
          icon={MailWarning}
          title="You cannot send email from here yet"
          description="An owner or admin has to set up Microsoft 365 first, in Settings, Connections. After that you can connect your own mailbox there."
        />
      );
    }
    const reconnect = setup.problem === "reconnect";
    return (
      <EmptyState
        icon={MailWarning}
        title={reconnect ? "Reconnect your mailbox to send email" : "Connect your mailbox to send email"}
        description={
          reconnect
            ? "Microsoft has signed the CRM out of it. Reconnecting takes a few seconds."
            : "Email goes out from your own Microsoft 365 mailbox, so it is in your Sent Items and answers come back to you."
        }
        action={
          <Link className="btn btn-primary" href="/settings/integrations#microsoft">
            Open Settings, Connections
          </Link>
        }
      />
    );
  }
  return <ComposerForm {...props} setup={setup} mailbox={setup.mailbox} />;
}

const sameAddresses = (a: Person[], b: Person[]) => a.map((p) => p.email).join() === b.map((p) => p.email).join();

function ComposerForm({
  start,
  draftKey,
  setup,
  mailbox,
  onSent,
  onCancel,
}: ComposerProps & { setup: ComposeSetup; mailbox: NonNullable<ComposeSetup["mailbox"]> }) {
  const key = `${setup.userId}:${draftKey}`;
  const [kept, setKept] = useState<Draft | null>(() => readDraft(key));
  const [to, setTo] = useState<Person[]>(kept?.to ?? start.to);
  const [cc, setCc] = useState<Person[]>(kept?.cc ?? start.cc);
  const [bcc, setBcc] = useState<Person[]>(kept?.bcc ?? []);
  const [showCc, setShowCc] = useState(cc.length > 0);
  const [showBcc, setShowBcc] = useState(bcc.length > 0);
  const [subject, setSubject] = useState(kept?.subject ?? start.subject);
  const [bodyHtml, setBodyHtml] = useState(kept?.bodyHtml ?? "");
  const [deal, setDeal] = useState<EntityOption | null>(kept ? kept.deal : setup.deal);
  const [track, setTrack] = useState(true);
  const [withSignature, setWithSignature] = useState(true);
  const [addToContacts, setAddToContacts] = useState(true);
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [error, setError] = useState<string>();
  const [sending, startSending] = useTransition();
  const [filling, startFilling] = useTransition();
  const editor = useRef<Editor | null>(null);

  const isForward = start.answering?.mode === "forward";
  const hasTyped =
    bodyHtml !== "" ||
    subject !== start.subject ||
    bcc.length > 0 ||
    !sameAddresses(to, start.to) ||
    !sameAddresses(cc, start.cc);

  useEffect(() => {
    if (hasTyped) saveDraft(key, { to, cc, bcc, subject, bodyHtml, deal });
    else clearDraft(key);
  }, [key, hasTyped, to, cc, bcc, subject, bodyHtml, deal]);

  // Closing the window keeps the draft, and so does a reload. Closing the tab would not.
  useEffect(() => {
    if (!hasTyped) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasTyped]);

  // A warning is about the email as it was. Ask again once it has changed.
  const content = JSON.stringify([to.map((p) => p.email), cc.map((p) => p.email), bcc.map((p) => p.email), subject, bodyHtml]);
  const [checked, setChecked] = useState(content);
  if (checked !== content) {
    setChecked(content);
    setWarnings(null);
    setError(undefined);
  }

  // Email with somebody at a company we have is kept anyway.
  const strangers = to.filter((p) => p.kind === "unknown");

  function startAgain() {
    clearDraft(key);
    setKept(null);
    setTo(start.to);
    setCc(start.cc);
    setBcc([]);
    setSubject(start.subject);
    setDeal(setup.deal);
    setBodyHtml("");
    editor.current?.commands.clearContent(true);
  }

  function insertTemplate(templateId: string) {
    startFilling(async () => {
      const result = await filledTemplate(templateId, to[0]?.email ?? null).catch(() => ({ error: "The template could not be fetched. Try again." }));
      if ("error" in result) return void toast.error(result.error);
      // An answer keeps its subject, or it would leave the conversation.
      if (!start.answering && result.subject && !subject.trim()) setSubject(result.subject);
      editor.current?.chain().focus().insertContent(result.bodyHtml).run();
    });
  }

  function send(confirmed: boolean) {
    setError(undefined);
    setWarnings(null);
    const addresses = (people: Person[]) => people.map(({ email, name }) => ({ email, name }));
    startSending(async () => {
      const outcome = await sendComposed(
        {
          to: addresses(to),
          cc: addresses(cc),
          bcc: addresses(bcc),
          subject,
          bodyHtml,
          withSignature,
          track,
          dealId: deal?.id ?? null,
          addToContacts: addToContacts && strangers.length > 0,
          answering: start.answering,
        },
        confirmed,
      ).catch(() => null);
      if (!outcome) setError("We lost the connection, so we cannot tell if it was sent. Look in your Sent Items before you try again.");
      else if (outcome.status === "error") setError(outcome.error);
      else if (outcome.status === "check") setWarnings(outcome.warnings);
      else {
        clearDraft(key);
        onSent(outcome.threadId);
      }
    });
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sending) send(false);
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-5">
        {kept ? (
          <p className="my-2 flex flex-wrap gap-x-3 rounded-md bg-sunken px-3 py-2 text-[13px] text-ink-3">
            This is what you had written before.
            <button type="button" className="link" onClick={startAgain}>
              Start again
            </button>
          </p>
        ) : null}
        <p className="flex min-h-11 items-center gap-1.5 border-b border-line py-1.5 text-[13.5px]">
          <span className="w-10 shrink-0 text-[13px] font-semibold text-ink-3">From</span>
          <span className="truncate">
            {mailbox.name} <span className="text-ink-3">{mailbox.email}</span>
          </span>
        </p>
        <RecipientField label="To" people={to} onChange={setTo} autoFocus={to.length === 0}>
          <span className="ml-auto flex shrink-0">
            {showCc ? null : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowCc(true)}>
                Cc
              </button>
            )}
            {showBcc ? null : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowBcc(true)}>
                Bcc
              </button>
            )}
          </span>
        </RecipientField>
        {showCc ? <RecipientField label="Cc" people={cc} onChange={setCc} autoFocus={cc.length === 0} /> : null}
        {showBcc ? <RecipientField label="Bcc" people={bcc} onChange={setBcc} autoFocus={bcc.length === 0} /> : null}
        <div className="flex min-h-11 items-center gap-1.5 border-b border-line">
          <label htmlFor={`${key}-subject`} className="text-[13px] font-semibold text-ink-3">
            Subject
          </label>
          <input
            id={`${key}-subject`}
            value={subject}
            maxLength={500}
            onChange={(e) => setSubject(e.target.value)}
            className="h-10 min-w-0 flex-1 bg-transparent px-2 font-medium outline-none pointer-coarse:text-[16px]"
          />
        </div>

        {strangers.length > 0 ? (
          <label className="mt-3 flex items-start gap-2.5 rounded-md bg-link-soft px-3 py-2.5 text-[13.5px]">
            <input
              type="checkbox"
              className="mt-0.5 size-4.5 shrink-0 accent-(--blue)"
              checked={addToContacts}
              onChange={(e) => setAddToContacts(e.target.checked)}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              Add {strangers.map((p) => p.name || p.email).join(", ")} to contacts
              <span className="block text-[13px] text-ink-3">
                The CRM only keeps email with contacts and companies. Without this, the conversation stays in Outlook.
              </span>
            </span>
          </label>
        ) : null}

        <div className="mt-3">
          <RichTextEditor
            label="Message"
            defaultValue={bodyHtml}
            placeholder={isForward ? "Add a note, or leave this empty" : "Write your message…"}
            onChange={setBodyHtml}
            onReady={(e) => {
              editor.current = e;
              if (to.length > 0) e.commands.focus("end");
            }}
          />
        </div>

        {mailbox.signatureHtml ? (
          <div className="mt-3">
            <Check checked={withSignature} onChange={setWithSignature}>
              Add my signature
            </Check>
            {withSignature ? (
              <div
                className="prose-mail mt-2 border-l-3 border-line pl-3 text-ink-3"
                // Cleaned when it was saved.
                dangerouslySetInnerHTML={{ __html: mailbox.signatureHtml }}
              />
            ) : null}
          </div>
        ) : null}
        {start.answering ? (
          <p className="mt-3 text-[13px] text-ink-3">
            {isForward ? "The email and its attachments go underneath." : "The earlier email goes underneath."}
          </p>
        ) : null}

        <div className="mt-4 grid items-start gap-x-5 gap-y-3 border-t border-line-soft pt-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <label htmlFor={`${key}-deal`} className="text-[13px] font-semibold text-ink-2">
              About a deal <span className="ml-1 font-normal text-ink-4">optional</span>
            </label>
            {/* The key puts the first deal back after "Start again". */}
            <EntityPicker key={kept ? "kept" : "new"} kind="deal" id={`${key}-deal`} defaultValue={deal} onChange={setDeal} />
          </div>
          {setup.templates.length > 0 ? (
            <div className="grid gap-1.5">
              <label htmlFor={`${key}-template`} className="text-[13px] font-semibold text-ink-2">
                Insert a template
              </label>
              <select
                id={`${key}-template`}
                className="input"
                value=""
                disabled={filling}
                onChange={(e) => e.target.value && insertTemplate(e.target.value)}
              >
                <option value="">{filling ? "Inserting…" : "Choose a template"}</option>
                {setup.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="sm:col-span-2">
            <Check checked={track} onChange={setTrack}>
              Tell me when it is opened and which links are clicked
            </Check>
          </div>
        </div>
      </div>

      <div className="border-t border-line px-4 py-3 sm:px-5">
        {warnings ? (
          <div role="alert" className="mb-3 rounded-md bg-warn-bg px-3 py-2.5 text-[13.5px] text-warn-text">
            <p className="flex items-center gap-2 font-semibold">
              <TriangleAlert size={15} aria-hidden />
              Check this before it goes
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {error ? (
          <div className="mb-3">
            <FormError>{error}</FormError>
          </div>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn btn-ghost" disabled={sending} onClick={onCancel}>
            Close
          </button>
          {warnings ? (
            <button type="button" className="btn btn-primary" disabled={sending} onClick={() => send(true)}>
              Send anyway
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={sending || to.length === 0}>
              {sending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Send size={15} aria-hidden />}
              {sending ? "Sending…" : "Send"}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="inline-flex items-center gap-2.5 text-[13.5px] pointer-coarse:min-h-10">
      <input type="checkbox" className="size-4.5 shrink-0 accent-(--blue)" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}
