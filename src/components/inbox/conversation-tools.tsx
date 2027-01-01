"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ListPlus, Loader2, MailOpen } from "lucide-react";
import { toast } from "sonner";

import { linkThread, markThread, taskFromThread } from "@/app/(app)/inbox/actions";
import { EntityPicker } from "@/components/kit/entity-picker";
import { Field, FormError, SubmitButton } from "@/components/kit/form";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { EntityOption } from "@/lib/crm/search";
import { useActionForm } from "@/lib/use-action-form";

import { archiveWithUndo } from "./thread-actions";

/** Marks a conversation read once its owner has it in front of them. */
export function MarkRead({ threadId }: { threadId: string }) {
  useEffect(() => {
    void markThread(threadId, true);
  }, [threadId]);
  return null;
}

export function ArchiveButton({ threadId, archived, nextHref }: { threadId: string; archived: boolean; nextHref: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const Icon = archived ? ArchiveRestore : Archive;
  return (
    <button
      type="button"
      className="btn"
      disabled={pending}
      onClick={() =>
        start(async () => {
          if ((await archiveWithUndo(threadId, !archived)) && !archived) router.push(nextHref);
        })
      }
    >
      {pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Icon size={15} aria-hidden />}
      <span className="max-sm:sr-only">{archived ? "Move to inbox" : "Archive"}</span>
    </button>
  );
}

/** Leaves the conversation as well, or it would be marked read again at once. */
export function MarkUnreadButton({ threadId, listHref }: { threadId: string; listHref: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <button
      type="button"
      className="btn"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const { error } = await markThread(threadId, false);
          if (error) toast.error(error);
          else router.push(listHref);
        })
      }
    >
      <MailOpen size={15} aria-hidden />
      Mark unread
    </button>
  );
}

type LinkRowProps = {
  threadId: string;
  kind: "contact" | "organization" | "deal";
  label: string;
  current: (EntityOption & { href: string }) | null;
};

/** One record a conversation is filed under, and a way to change it. */
export function LinkRow({ threadId, kind, label, current }: LinkRowProps) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const noun = label.toLowerCase();

  function save(option: EntityOption | null) {
    start(async () => {
      const { error } = await linkThread(threadId, kind, option?.id ?? null);
      if (error) return void toast.error(error);
      setEditing(false);
    });
  }

  return (
    <div className="grid gap-1 border-b border-line-soft py-2.5 first:pt-0 last:border-0 last:pb-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink-3">{label}</span>
        <button
          type="button"
          className="link text-[13px] pointer-coarse:py-2"
          aria-label={editing ? `Stop changing the ${noun}` : `${current ? "Change" : "Choose"} the ${noun}`}
          disabled={pending}
          onClick={() => setEditing(!editing)}
        >
          {editing ? "Cancel" : current ? "Change" : "Choose"}
        </button>
      </div>
      {editing ? (
        <EntityPicker kind={kind} defaultValue={current} onChange={save} disabled={pending} />
      ) : current ? (
        <div className="min-w-0">
          <Link className="link block truncate" href={current.href}>
            {current.label}
          </Link>
          {current.sublabel ? <span className="block truncate text-[13px] text-ink-3">{current.sublabel}</span> : null}
        </div>
      ) : (
        <span className="text-ink-4">None</span>
      )}
    </div>
  );
}

/** Turns a conversation into something to do. */
export function MakeTaskButton({
  threadId,
  title,
  members,
  me,
}: {
  threadId: string;
  title: string;
  members: { id: string; name: string }[];
  me: string;
}) {
  const [open, setOpen] = useState(false);
  const form = useActionForm(taskFromThread.bind(null, threadId), {
    onSuccess: () => {
      setOpen(false);
      toast.success("Task added");
    },
  });
  const errors = form.state?.fieldErrors;
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <ListPlus size={15} aria-hidden />
        Make a task
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={form.onSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Make a task</DialogTitle>
              <DialogDescription>It is filed under the same deal, contact or company as this conversation.</DialogDescription>
            </DialogHeader>
            <Field label="What needs doing" htmlFor="task-title" error={errors?.title}>
              <input id="task-title" name="title" className="input" defaultValue={title} required maxLength={200} />
            </Field>
            <Field label="Details" htmlFor="task-details" error={errors?.description} optional>
              <textarea id="task-details" name="description" className="input" maxLength={5000} />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Due" htmlFor="task-due" error={errors?.dueAt} optional>
                <input id="task-due" name="dueAt" type="date" className="input" />
              </Field>
              <Field label="For" htmlFor="task-for" error={errors?.assignedTo}>
                <select id="task-for" name="assignedTo" className="input" defaultValue={me}>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === me ? `${m.name} (you)` : m.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <FormError>{errors ? null : form.state?.error}</FormError>
            <DialogFooter>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
              <SubmitButton pending={form.pending} pendingLabel="Adding…">
                Add task
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
