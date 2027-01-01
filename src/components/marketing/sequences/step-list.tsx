import Link from "next/link";
import { ArrowDown, ArrowUp, ListChecks, Mail, Pencil, Plus, Trash2 } from "lucide-react";

import { removeStep, shiftStep } from "@/app/(app)/sequences/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { ActionButton } from "@/components/marketing/action-button";
import { OPEN_IS_AN_ESTIMATE } from "@/lib/email/outcome";
import { htmlToText, snippetOf } from "@/lib/email/sanitize";
import { people, percent, type SendCounts } from "@/lib/marketing/figures";
import type { SequenceStep } from "@/lib/marketing/sequences";
import { whenDue } from "@/lib/marketing/steps";

/** The steps in order, with what became of each and how many people wait for it. */
export function StepList({
  sequenceId,
  steps,
  sends,
  waiting,
  canMove,
}: {
  sequenceId: string;
  steps: SequenceStep[];
  sends: Map<number, SendCounts>;
  waiting: Map<number, number>;
  /** False while people are part-way through. */
  canMove: boolean;
}) {
  return (
    <ol className="grid gap-2">
      {steps.map((step, i) => {
        const Icon = step.kind === "email" ? Mail : ListChecks;
        const counts = sends.get(i);
        const here = waiting.get(i) ?? 0;
        return (
          <li key={step.id}>
            <div className="card p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sky-soft text-link">
                  <Icon size={17} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-ink-3">
                    Step {i + 1} · {whenDue(step.delayDays, i)}
                  </p>
                  <Link href={`/sequences/${sequenceId}/steps/${step.id}`} className="font-semibold [overflow-wrap:anywhere] hover:underline">
                    {step.kind === "task" ? step.taskTitle : step.subject || "Reply to the email before"}
                  </Link>
                  {step.kind === "email" ? (
                    <p className="line-clamp-2 text-[13.5px] text-ink-3">{snippetOf(htmlToText(step.bodyHtml ?? ""), 200)}</p>
                  ) : null}
                </div>
                <div className="flex shrink-0 gap-0.5">
                  {canMove && i > 0 ? (
                    <ActionButton
                      action={shiftStep.bind(null, sequenceId, step.id, -1)}
                      className="btn btn-ghost btn-icon"
                      ariaLabel={`Move step ${i + 1} up`}
                    >
                      <ArrowUp size={15} aria-hidden />
                    </ActionButton>
                  ) : null}
                  {canMove && i < steps.length - 1 ? (
                    <ActionButton
                      action={shiftStep.bind(null, sequenceId, step.id, 1)}
                      className="btn btn-ghost btn-icon"
                      ariaLabel={`Move step ${i + 1} down`}
                    >
                      <ArrowDown size={15} aria-hidden />
                    </ActionButton>
                  ) : null}
                  <Link
                    href={`/sequences/${sequenceId}/steps/${step.id}`}
                    className="btn btn-ghost btn-icon"
                    aria-label={`Edit step ${i + 1}`}
                  >
                    <Pencil size={14} aria-hidden />
                  </Link>
                  <ConfirmButton
                    action={removeStep.bind(null, sequenceId, step.id)}
                    title={`Delete step ${i + 1}?`}
                    description={
                      here > 0
                        ? `${people(here)} waiting for it will go on to the step after, on the same date. This cannot be undone.`
                        : "This cannot be undone."
                    }
                    confirmLabel="Delete step"
                    className="btn btn-ghost btn-icon"
                    ariaLabel={`Delete step ${i + 1}`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </ConfirmButton>
                </div>
              </div>
              <p className="t-num mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line-soft pt-2.5 text-[13px] text-ink-3">
                <span className={here > 0 ? "font-semibold text-ink" : undefined}>{here} waiting for it</span>
                {step.kind === "email" ? <Figures counts={counts} /> : null}
              </p>
            </div>
            <div className="flex justify-center pt-2">
              <Link href={`/sequences/${sequenceId}/steps/new?at=${i + 1}`} className="btn btn-sm">
                <Plus size={13} aria-hidden />
                {i === steps.length - 1 ? "Add a step" : "Add a step here"}
              </Link>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Figures({ counts }: { counts: SendCounts | undefined }) {
  if (!counts?.sent) return <span>none sent yet</span>;
  const arrived = counts.sent - counts.bounced;
  const figure = (n: number, word: string) => <span>{`${n} ${word} (${percent(n, arrived)})`}</span>;
  return (
    <>
      <span>{counts.sent} sent</span>
      {counts.unconfirmed > 0 ? <span className="text-warn-text">{counts.unconfirmed} not confirmed</span> : null}
      <span title={OPEN_IS_AN_ESTIMATE}>{figure(counts.opened, "opened (estimate)")}</span>
      {figure(counts.clicked, "clicked")}
      {figure(counts.replied, "replied")}
      {counts.bounced > 0 ? <span className="text-crit-text">{counts.bounced} bounced</span> : null}
      {counts.optedOut > 0 ? <span>{counts.optedOut} opted out</span> : null}
    </>
  );
}
