"use client";

import { useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { toast } from "sonner";

import { Field, FormError, SubmitButton } from "@/components/kit/form";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FormState } from "@/lib/forms";
import { useActionForm } from "@/lib/use-action-form";

type SendQuoteButtonProps = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  quoteNumber: string;
  /** The address it will come from. Null when this person has no mailbox connected. */
  from: string | null;
  /** Whether they can go and connect one now. */
  canConnect: boolean;
  to: { name: string; email: string };
  subject: string;
  message: string;
  link: string;
  /** What the quote goes out without: our own name and address. Null when it has both. */
  missingDetails: { canAdd: boolean } | null;
};

/** Opens a window to check the email, then sends the quote with it. */
export function SendQuoteButton(props: SendQuoteButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>
        <Send size={15} aria-hidden />
        Send by email
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          {props.from ? <SendForm {...props} from={props.from} close={() => setOpen(false)} /> : <NoMailbox canConnect={props.canConnect} close={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A quote can go out without these, so this only points at them. */
export function MissingDetails({ canAdd }: { canAdd: boolean }) {
  return (
    <p className="rounded-md bg-warn-bg px-3 py-2 text-[13.5px] text-warn-text">
      The quote does not show your company’s registered name and address yet.{" "}
      {canAdd ? (
        <Link href="/settings/workspace" className="link">
          Add them in Company details
        </Link>
      ) : (
        "An owner or admin can add them in Settings, Company details."
      )}
    </p>
  );
}

function NoMailbox({ canConnect, close }: { canConnect: boolean; close: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{canConnect ? "Connect your mailbox to send this" : "You cannot send email from here yet"}</DialogTitle>
        <DialogDescription>
          {canConnect
            ? "Quotes go out from your own address, so that replies come back to you. Connect it in Settings, Connections, or reconnect it there if Microsoft has signed it out."
            : "Quotes go out from your own address, so that replies come back to you. An owner or admin has to set up Microsoft 365 before you can connect it."}
        </DialogDescription>
      </DialogHeader>
      <p className="text-ink-3">
        To send it yourself instead, use “I will send it myself” on this page. That gives you a link to
        paste into an email.
      </p>
      <DialogFooter>
        <button type="button" className="btn" onClick={close}>
          Close
        </button>
        {canConnect ? (
          <Link href="/settings/integrations" className="btn btn-primary">
            Connect my mailbox
          </Link>
        ) : null}
      </DialogFooter>
    </>
  );
}

function SendForm({
  action,
  quoteNumber,
  from,
  to,
  subject,
  message,
  link,
  missingDetails,
  close,
}: SendQuoteButtonProps & { from: string; close: () => void }) {
  const form = useActionForm(action, {
    onSuccess: () => {
      close();
      toast.success(`${quoteNumber} is on its way`);
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <form {...form.props} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Send quote {quoteNumber}</DialogTitle>
        <DialogDescription>From {from}</DialogDescription>
      </DialogHeader>
      {missingDetails ? <MissingDetails {...missingDetails} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="To" htmlFor="send-email" error={errors?.toEmail}>
          <input
            id="send-email"
            name="toEmail"
            type="email"
            className="input"
            defaultValue={to.email}
            placeholder="name@company.co.uk"
            aria-invalid={Boolean(errors?.toEmail)}
          />
        </Field>
        <Field label="Their name" htmlFor="send-name" error={errors?.toName} optional>
          <input id="send-name" name="toName" className="input" defaultValue={to.name} />
        </Field>
      </div>
      <Field label="Subject" htmlFor="send-subject" error={errors?.subject}>
        <input
          id="send-subject"
          name="subject"
          className="input"
          defaultValue={subject}
          aria-invalid={Boolean(errors?.subject)}
        />
      </Field>
      <Field
        label="Message"
        htmlFor="send-message"
        error={errors?.message}
        hint="A button that opens the quote goes underneath, then your signature."
      >
        <textarea
          id="send-message"
          name="message"
          className="input min-h-44"
          defaultValue={message}
          aria-invalid={Boolean(errors?.message)}
        />
      </Field>
      <p className="rounded-md bg-sunken px-3 py-2 text-[12.5px] break-all text-ink-3">{link}</p>
      <FormError>{form.state?.error}</FormError>
      <DialogFooter>
        <button type="button" className="btn" onClick={close} disabled={form.pending}>
          Cancel
        </button>
        <SubmitButton pending={form.pending} pendingLabel="Sending…">
          Send quote
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
