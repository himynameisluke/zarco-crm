"use client";

import { useState } from "react";
import { Calendar, Mail, Phone, StickyNote } from "lucide-react";
import { toast } from "sonner";

import { logManualActivity } from "@/app/activities/actions";
import { FormError, SubmitButton } from "@/components/kit/form";
import type { SubjectRef } from "@/lib/crm/subjects";
import { useActionForm } from "@/lib/use-action-form";
import { cn } from "@/lib/utils";

const TYPES = [
  { id: "note", label: "Note", icon: StickyNote, hint: "What do you want to remember?" },
  { id: "call", label: "Call", icon: Phone, hint: "Who did you speak to, and about what?" },
  { id: "meeting", label: "Meeting", icon: Calendar, hint: "What was it about?" },
  { id: "email", label: "Email", icon: Mail, hint: "What was it about?" },
] as const;

/** Writes a note, or logs a call, meeting or email, on a record. */
export function ActivityComposer({ subject }: { subject: SubjectRef }) {
  const [type, setType] = useState<(typeof TYPES)[number]>(TYPES[0]);
  const form = useActionForm(logManualActivity, {
    onSuccess: (element) => {
      element.reset();
      toast.success(`${type.label} saved`);
    },
  });

  return (
    <form onSubmit={form.onSubmit} className="grid gap-2.5">
      <input type="hidden" name="subjectType" value={subject.type} />
      <input type="hidden" name="subjectId" value={subject.id} />
      <input type="hidden" name="type" value={type.id} />
      <div role="group" aria-label="What to add" className="flex flex-wrap gap-1">
        {TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === type.id}
            onClick={() => setType(t)}
            className={cn("btn btn-ghost btn-sm", t.id === type.id && "bg-sunken text-ink")}
          >
            <t.icon size={14} aria-hidden />
            {t.label}
          </button>
        ))}
      </div>
      <input
        name="subject"
        className="input"
        required
        maxLength={500}
        autoComplete="off"
        aria-label={type.hint}
        placeholder={type.hint}
      />
      <textarea name="body" rows={2} className="input" aria-label="Details" placeholder="Details (optional)" />
      <FormError>{form.state?.error}</FormError>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {type.id === "note" ? null : (
          <label className="mr-auto flex items-center gap-2 text-[13px] text-ink-3">
            When
            <input type="datetime-local" name="occurredAt" className="input w-auto" />
          </label>
        )}
        <SubmitButton pending={form.pending} tone="plain">
          {type.id === "note" ? "Save note" : `Log ${type.id}`}
        </SubmitButton>
      </div>
    </form>
  );
}
