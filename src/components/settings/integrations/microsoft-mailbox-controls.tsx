"use client";

import { useState, useTransition } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import {
  disconnect,
  pauseMyMailbox,
  saveMySignature,
  setMyCalendarSync,
  syncMyMailbox,
} from "@/app/(app)/settings/integrations/microsoft-actions";
import { RichTextEditor } from "@/components/editor/rich-text-editor";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { FormError, SubmitButton } from "@/components/kit/form";
import { useActionForm } from "@/lib/use-action-form";

export function SyncNowButton({ className = "btn" }: { className?: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={className}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await syncMyMailbox();
          if ("error" in result) toast.error(result.error);
          else toast.success(result.message);
        })
      }
    >
      {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <RefreshCw size={15} aria-hidden />}
      {pending ? "Syncing…" : "Sync now"}
    </button>
  );
}

export function PauseButton({ paused }: { paused: boolean }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { error } = await pauseMyMailbox(!paused);
          if (error) toast.error(error);
          else toast.success(paused ? "Syncing again" : "Paused. You can still send email from the CRM. Sequences from it wait.");
        })
      }
    >
      {paused ? "Resume" : "Pause"}
    </button>
  );
}

export function CalendarSwitch({ on }: { on: boolean }) {
  const [pending, start] = useTransition();
  return (
    <label className="flex items-start gap-2.5">
      <input
        type="checkbox"
        className="mt-0.5 size-4.5 shrink-0 accent-(--blue)"
        checked={on}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          start(async () => {
            const { error } = await setMyCalendarSync(next);
            if (error) toast.error(error);
          });
        }}
      />
      <span>
        <span className="font-medium">Use my calendar too</span>
        <span className="block text-[13px] text-ink-3">
          Meetings with customers show to the team on the home page, and on the customer&apos;s timeline once they are over.
          Private appointments never do.
        </span>
      </span>
    </label>
  );
}

export function SignatureForm({ signature }: { signature: string }) {
  const form = useActionForm(saveMySignature, { onSuccess: () => toast.success("Signature saved") });
  return (
    <form {...form.props} className="grid gap-2">
      <p className="text-[13px] font-semibold text-ink-2">Signature</p>
      <RichTextEditor
        name="signature"
        label="Signature"
        placeholder="Added to the end of every email you write here"
        defaultValue={signature}
        minHeight={96}
      />
      <FormError>{form.state?.error}</FormError>
      <SubmitButton tone="plain" pending={form.pending} className="justify-self-end">
        Save signature
      </SubmitButton>
    </form>
  );
}

export function DisconnectButton({ mailboxId, email, isOwn }: { mailboxId: string; email: string; isOwn: boolean }) {
  const [deleteMail, setDeleteMail] = useState(false);
  return (
    <ConfirmButton
      action={() => disconnect(mailboxId, deleteMail)}
      title={`Disconnect ${email}?`}
      description={
        <div className="grid gap-3">
          <p>
            New email stops coming in, and {isOwn ? "you" : "they"} cannot send from the CRM. Nothing changes in Outlook.
            {isOwn ? "" : " The email it has brought in stays."}{" "}
            {deleteMail ? "The sequences that go from it end." : "Sequences that go from it wait until it is connected again."}
          </p>
          {isOwn ? (
            <label className="flex items-start gap-2.5 text-ink">
              <input
                type="checkbox"
                className="mt-0.5 size-4.5 shrink-0 accent-(--blue)"
                checked={deleteMail}
                onChange={(e) => setDeleteMail(e.target.checked)}
              />
              <span>
                Also delete the email and meetings it brought into the CRM. This cannot be undone here, but connecting again
                brings back the last 90 days. Your private addresses stay private.
              </span>
            </label>
          ) : null}
        </div>
      }
      confirmLabel={deleteMail ? "Disconnect and delete" : "Disconnect"}
      successMessage="Mailbox disconnected"
      className={isOwn ? "btn btn-ghost" : "btn btn-sm btn-ghost ml-auto pointer-coarse:h-10"}
      ariaLabel={isOwn ? undefined : `Disconnect ${email}`}
    >
      Disconnect
    </ConfirmButton>
  );
}
