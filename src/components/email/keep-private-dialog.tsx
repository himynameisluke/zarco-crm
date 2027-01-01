"use client";

import { useEffect, useState, useTransition } from "react";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { addPrivate, checkPrivate } from "@/app/(app)/settings/integrations/private-actions";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Props = {
  /** Addresses and domains to choose between. The first is chosen to begin with. Empty while the dialog is closed. */
  choices: string[];
  onClose: () => void;
  /** Where to go afterwards, if what is on the page may be gone. */
  nextHref?: string;
  onDone?: () => void;
};

/** Asks before somebody is kept out of the CRM, and says how much that takes out. */
export function KeepPrivateDialog({ choices, ...rest }: Props) {
  return (
    <Dialog open={choices.length > 0} onOpenChange={(open) => !open && rest.onClose()}>
      <DialogContent className="sm:max-w-md">
        {choices.length > 0 ? <KeepPrivate key={choices.join(" ")} choices={choices} {...rest} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** For a conversation in the reader's own mailbox. */
export function KeepPrivateButton({ choices, nextHref }: { choices: string[]; nextHref: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <EyeOff size={15} aria-hidden />
        Keep private…
      </button>
      <KeepPrivateDialog choices={open ? choices : []} nextHref={nextHref} onClose={() => setOpen(false)} />
    </>
  );
}

type Checked = Awaited<ReturnType<typeof checkPrivate>>;

function KeepPrivate({ choices, onClose, nextHref, onDone }: Props) {
  const [chosen, setChosen] = useState(choices[0]);
  const [checks, setChecks] = useState<Record<string, Checked>>({});
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const check = checks[chosen];

  useEffect(() => {
    let current = true;
    checkPrivate(chosen)
      .catch((): Checked => ({ error: "We could not look up what is stored. Close this and try again." }))
      .then((result) => {
        if (current) setChecks((all) => ({ ...all, [chosen]: result }));
      });
    return () => {
      current = false;
    };
  }, [chosen]);

  function keep() {
    setError(undefined);
    start(async () => {
      const result = await addPrivate(chosen, nextHref);
      if (result?.error) return setError(result.error);
      toast.success(`${chosen} is private now`);
      onDone?.();
      onClose();
    });
  }

  const problem = error ?? (check && "error" in check ? check.error : undefined);
  const name = check && "entry" in check ? check.entry : chosen;
  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="[overflow-wrap:anywhere]">
          {choices.length > 1 ? "Keep who private?" : `Keep ${name} private?`}
        </DialogTitle>
        <DialogDescription render={<div />}>
          Email and meetings with them, whoever else is on them, stay out of the CRM from now on. Only you see this list.
        </DialogDescription>
      </DialogHeader>
      {choices.length > 1 ? (
        <fieldset className="grid gap-1" disabled={pending}>
          <legend className="sr-only">Who to keep private</legend>
          {choices.map((c) => (
            <label key={c} className="flex items-center gap-2.5 pointer-coarse:min-h-10">
              <input
                type="radio"
                name="private"
                className="size-4.5 shrink-0 accent-(--blue)"
                checked={c === chosen}
                onChange={() => {
                  setError(undefined);
                  setChosen(c);
                }}
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">{c.includes("@") ? c : `Everybody at ${c}`}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {problem ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
          {problem}
        </p>
      ) : (
        <p role="status" className="rounded-md bg-sunken px-3 py-2 text-ink-2">
          {check && "entry" in check ? whatGoes(check) : "Looking up what is stored…"}
        </p>
      )}
      <DialogFooter>
        <button type="button" className="btn" disabled={pending} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-danger" disabled={pending || !check || "error" in check} onClick={keep}>
          {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : null}
          {check && "entry" in check && check.emails + check.meetings > 0 ? "Keep private and remove" : "Keep private"}
        </button>
      </DialogFooter>
    </div>
  );
}

function whatGoes({ emails, meetings }: { emails: number; meetings: number }): string {
  const parts = [
    emails > 0 ? `${emails.toLocaleString("en-GB")} ${emails === 1 ? "email" : "emails"}` : "",
    meetings > 0 ? `${meetings.toLocaleString("en-GB")} ${meetings === 1 ? "meeting" : "meetings"}` : "",
  ].filter(Boolean);
  if (parts.length === 0) return "Nothing from your mailbox with them is in the CRM, so nothing has to be removed.";
  return `This takes ${parts.join(" and ")} from your mailbox out of the CRM, for everyone, with what was tracked about them. That cannot be undone. Nothing changes in Outlook, and a colleague's own email with them stays.`;
}
