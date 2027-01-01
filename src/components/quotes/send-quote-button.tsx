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
  to: { name: string; email: string };
  subject: string;
  message: string;
  link: string;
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
          {props.from ? <SendForm {...props} from={props.from} close={() => setOpen(false)} /> : <NoMailbox close={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function NoMailbox({ close }: { close: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Connect your mailbox to send this</DialogTitle>
        <DialogDescription>
          Quotes go out from your own address, so that replies come back to you. Connect it in Settings, Connections, or
          reconnect it there if Microsoft has signed it out.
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
        <Link href="/settings/integrations" className="btn btn-primary">
          Connect my mailbox
        </Link>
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
    <form onSubmit={form.onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Send quote {quoteNumber}</DialogTitle>
        <DialogDescription>From {from}</DialogDescription>
      </DialogHeader>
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
