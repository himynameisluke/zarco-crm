"use client";

import { useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createAccountTask, createGrowthDeal } from "@/app/(app)/licences/actions";
import { Field } from "@/components/kit/form";
import { FormDialog } from "@/components/licensing/form-dialog";
import { cn } from "@/lib/utils";

const TOUCH = "pointer-coarse:h-10";

/** A deal for more licences, filled in. Once there is one, a link to it. */
export function GrowthDealButton({
  accountId,
  openDealId,
  suggestedName,
  paysNow,
  closeDate,
  className = "btn btn-sm",
}: {
  accountId: string;
  openDealId: string | null;
  suggestedName: string;
  /** "£68,000 a year", to price the new deal against. */
  paysNow: string | null;
  closeDate: string;
  className?: string;
}) {
  const router = useRouter();
  const made = useRef<string>(undefined);
  if (openDealId) {
    return (
      <Link href={`/deals/${openDealId}`} className={cn(className, TOUCH)}>
        Open the deal
      </Link>
    );
  }
  return (
    <FormDialog
      trigger="Create deal"
      triggerClassName={cn(className, TOUCH)}
      title="A deal for more licences"
      submitLabel="Create deal"
      action={async (state, data) => {
        const result = await createGrowthDeal(accountId, state, data);
        made.current = result.href;
        return result.error ? result : null;
      }}
      onDone={() => made.current && router.push(made.current)}
    >
      {(errors) => (
        <>
          <Field label="Name" htmlFor="growth-name" error={errors.name}>
            <input id="growth-name" name="name" className="input" defaultValue={suggestedName} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Worth a year (£)"
              htmlFor="growth-value"
              error={errors.valuePence}
              hint={paysNow ? `They pay ${paysNow} now.` : undefined}
              optional
            >
              <input id="growth-value" name="valuePence" className="input t-num" inputMode="decimal" autoComplete="off" />
            </Field>
            <Field label="Expected to close" htmlFor="growth-close" error={errors.closeDate}>
              <input id="growth-close" name="closeDate" type="date" className="input" defaultValue={closeDate} />
            </Field>
          </div>
        </>
      )}
    </FormDialog>
  );
}

export function AccountTaskButton({
  accountId,
  suggestedTitle,
  dueOn,
  members,
  userId,
  className = "btn btn-sm",
}: {
  accountId: string;
  suggestedTitle: string;
  dueOn: string;
  members: { id: string; name: string }[];
  userId: string;
  className?: string;
}) {
  return (
    <FormDialog
      trigger="Make a task"
      triggerClassName={cn(className, TOUCH)}
      title="Make a task"
      submitLabel="Add task"
      action={createAccountTask.bind(null, accountId)}
      onDone={() => toast.success("Task added")}
    >
      {(errors) => (
        <>
          <Field label="What has to be done" htmlFor="task-title" error={errors.title}>
            <input id="task-title" name="title" className="input" defaultValue={suggestedTitle} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Due" htmlFor="task-due" error={errors.dueOn}>
              <input id="task-due" name="dueOn" type="date" className="input" defaultValue={dueOn} />
            </Field>
            <Field label="For" htmlFor="task-for" error={errors.assignedTo}>
              <select id="task-for" name="assignedTo" className="input" defaultValue={userId}>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === userId ? `${m.name} (you)` : m.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </>
      )}
    </FormDialog>
  );
}
