import Link from "next/link";
import { Square, X } from "lucide-react";

import { optOutContact } from "@/app/(app)/campaigns/opt-outs/actions";
import { removeFromList } from "@/app/(app)/lists/actions";
import { stopPerson } from "@/app/(app)/sequences/actions";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { contactName } from "@/lib/crm/names";
import { carriedOverNote } from "@/lib/email/suppressions";
import { formatDateTime } from "@/lib/format";
import { getAudiencePerson } from "@/lib/marketing/audience";
import { listsOf, sequencesOf } from "@/lib/marketing/contact-marketing";
import { nextWorkingTime } from "@/lib/marketing/hours";
import { ENROLLMENT_STATUSES, statusOf } from "@/lib/marketing/sequence-status";
import { listSequences } from "@/lib/marketing/sequences";
import { stoppedBecause } from "@/lib/marketing/steps";
import { withQuery } from "@/lib/marketing/url";

import { ActionButton } from "./action-button";
import { ReachPill } from "./audience-summary";
import { PickAndAdd } from "./pick-and-add";

/** The lists and sequences a contact is in, and whether they have opted out. */
export async function ContactMarketingPanel({ workspaceId, contactId }: { workspaceId: string; contactId: string }) {
  const [person, lists, runs, running] = await Promise.all([
    getAudiencePerson(workspaceId, contactId),
    listsOf(workspaceId, contactId),
    sequencesOf(workspaceId, contactId),
    listSequences(workspaceId, { query: "", status: "active", limit: 200, offset: 0 }),
  ]);
  if (!person) return null;
  const carriedOver = person.reach === "opted_out" && person.email ? await carriedOverNote(workspaceId, person.email) : null;
  const inNow = new Set(runs.filter((r) => r.enrollment.status === "active").map((r) => r.enrollment.sequenceId));
  const canStart = running.rows.map((r) => r.sequence).filter((s) => !inNow.has(s.id));

  return (
    <Section title="Marketing" action={<ReachPill reach={person.reach} />}>
      <div className="grid gap-4 text-[13.5px]">
        <div className="grid gap-2">
          <h3 className="text-[13px] font-semibold text-ink-2">Lists</h3>
          {lists.on.length === 0 ? <p className="text-ink-3">On no lists.</p> : null}
          <ul className="grid gap-1">
            {lists.on.map((l) => (
              <li key={l.id} className="flex min-h-7 items-center justify-between gap-2">
                <Link href={`/lists/${l.id}`} className="link min-w-0 truncate">
                  {l.name}
                </Link>
                {l.isLive ? (
                  <span className="text-[12.5px] text-ink-3" title="On it because they match its filters">
                    Live
                  </span>
                ) : (
                  <ActionButton
                    action={removeFromList.bind(null, l.id, contactId)}
                    className="btn btn-ghost btn-icon"
                    ariaLabel={`Take them off ${l.name}`}
                  >
                    <X size={14} aria-hidden />
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
          <PickAndAdd contactId={contactId} to="list" options={lists.others.map(({ id, name }) => ({ id, name }))} />
        </div>
        <div className="grid gap-2 border-t border-line-soft pt-3">
          <h3 className="text-[13px] font-semibold text-ink-2">Sequences</h3>
          {runs.length === 0 ? <p className="text-ink-3">In no sequences.</p> : null}
          <ul className="grid gap-2">
            {runs.map(({ enrollment: e, name, sequenceStatus, steps }) => {
              const status = statusOf(ENROLLMENT_STATUSES, e.status);
              return (
                <li key={e.id} className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/sequences/${e.sequenceId}`} className="link">
                      {name}
                    </Link>
                    <p className="text-[12.5px] text-ink-3">
                      {e.status === "active"
                        ? `Step ${e.nextStep + 1} of ${steps ?? 0}${sequenceStatus === "paused" ? ", paused" : e.nextRunAt ? `, due ${formatDateTime(nextWorkingTime(e.nextRunAt))}` : ""}`
                        : e.status === "replied"
                          ? "Stopped because they replied"
                          : (stoppedBecause(e.stoppedReason) ?? "Went through every step")}
                    </p>
                  </div>
                  {e.status === "active" ? (
                    <ActionButton action={stopPerson.bind(null, e.id)} className="btn btn-ghost btn-sm" ariaLabel={`Stop ${name} for them`}>
                      <Square size={13} aria-hidden />
                      Stop
                    </ActionButton>
                  ) : (
                    <Pill tone={status.tone}>{status.label}</Pill>
                  )}
                </li>
              );
            })}
          </ul>
          {person.reach === "ok" ? (
            <PickAndAdd contactId={contactId} to="sequence" options={canStart.map(({ id, name }) => ({ id, name }))} />
          ) : null}
        </div>
        <div className="border-t border-line-soft pt-3">
          {person.reach === "ok" ? (
            <ConfirmButton
              action={optOutContact.bind(null, contactId)}
              title={`Opt ${contactName(person)} out?`}
              description="They get no more campaigns, and any sequence they are in stops. You can still email them yourself."
              confirmLabel="Opt them out"
              successMessage="Opted out"
              className="btn btn-sm"
            >
              Opt out of marketing
            </ConfirmButton>
          ) : person.reach === "no_address" ? (
            <p className="text-ink-3">Add an email address to put them in campaigns and sequences.</p>
          ) : (
            <p className="text-ink-3">
              No campaigns or sequences go to {person.email}. {carriedOver ? `${carriedOver}. ` : null}
              <Link href={withQuery("/campaigns/opt-outs", { q: person.email })} className="link">
                See why
              </Link>
            </p>
          )}
        </div>
      </div>
    </Section>
  );
}
