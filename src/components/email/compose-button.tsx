"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PenLine } from "lucide-react";
import { toast } from "sonner";

import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { Composer } from "./composer";

export type ComposeButtonProps = {
  /** Who it is to. Leave out to choose in the window. */
  to?: { contactId: string; name: string; email: string } | null;
  dealId?: string;
  subject?: string;
  className?: string;
  children?: React.ReactNode;
};

/** Opens a window to write an email from your own mailbox. */
export function ComposeButton({ to, dealId, subject = "", className = "btn", children }: ComposeButtonProps) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  function sent(threadId: string | null) {
    setOpen(false);
    toast.success(
      "Sent",
      threadId ? { action: { label: "Open it", onClick: () => router.push(`/inbox/${threadId}`) } } : undefined,
    );
  }

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {children ?? (
          <>
            <PenLine size={15} aria-hidden />
            Write email
          </>
        )}
      </button>
      {/* A click outside does not close it: too easy to do by accident in the middle of a sentence. */}
      <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal>
        <DialogContent className="top-0 left-0 flex h-dvh max-h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:max-w-2xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl">
          <DialogHeader className="px-4 pt-3.5 pb-1 sm:px-5">
            <DialogTitle>New email</DialogTitle>
          </DialogHeader>
          <Composer
            start={{
              to: to ? [{ email: to.email, name: to.name, kind: "contact" }] : [],
              cc: [],
              subject,
              dealId: dealId ?? null,
              answering: null,
            }}
            draftKey={`new:${to?.contactId ?? ""}:${dealId ?? ""}`}
            onSent={sent}
            onCancel={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
