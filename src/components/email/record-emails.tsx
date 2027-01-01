import Link from "next/link";

import { ThreadLink } from "@/components/inbox/thread-row";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import type { SubjectRef } from "@/lib/crm/subjects";
import { looseSends, sendsIn, threadsOf, type SendSummary } from "@/lib/email/inbox";
import { listMailboxes } from "@/lib/email/mailboxes";
import { isUnconfirmed } from "@/lib/email/outcome";
import { formatDateTime } from "@/lib/format";

import { FindPastMailButton } from "./find-past-mail-button";
import { SendResults } from "./send-results";

const SHOWN = 8;
const SENDS_PER_THREAD = 3;

/** Email threads with a contact, company or deal, and how our emails to them did. */
export async function RecordEmails({ workspaceId, userId, subject }: { workspaceId: string; userId: string; subject: SubjectRef }) {
  const [{ threads, total }, loose, boxes] = await Promise.all([
    threadsOf(workspaceId, subject, SHOWN),
    looseSends(workspaceId, subject, SHOWN),
    subject.type === "contact" ? listMailboxes(workspaceId) : [],
  ]);
  const sends = await sendsIn(workspaceId, threads.map((t) => t.id));
  const canLook = boxes.some((b) => b.userId === userId && b.status === "active");
  const isEmpty = threads.length === 0 && loose.length === 0;
  // The company's page has its own words for having nothing yet.
  if (isEmpty && subject.type === "organization") return null;

  return (
    <Section
      title="Email"
      flush
      action={canLook ? <FindPastMailButton contactId={subject.id} /> : undefined}
    >
      {isEmpty ? (
        <p className="px-4 pb-4 text-[13.5px] text-ink-3">
          {subject.type === "deal"
            ? "No email about this deal yet. Email you send from here is filed with it."
            : "No email yet. New email with them shows here by itself."}
        </p>
      ) : null}
      {!canLook && boxes.some((b) => b.status === "active") ? (
        <p className="px-4 pb-4 text-[13px] text-ink-3">
          Earlier email can be fetched from a connected mailbox, and only by its owner. Yours is not connected, so ask a colleague
          who has written to them to open this page.
        </p>
      ) : null}
      {threads.length > 0 ? (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {threads.map((t) => (
            <li key={t.id}>
              <div className="flex hover:bg-canvas">
                <ThreadLink
                  thread={t}
                  href={`/inbox/${t.id}?who=everyone`}
                  hideCompany={subject.type !== "deal"}
                  hideDeal={subject.type === "deal"}
                />
              </div>
              <ThreadSends sends={sends.filter((s) => s.threadId === t.id)} threadId={t.id} />
            </li>
          ))}
        </ul>
      ) : null}
      {total > threads.length ? (
        <p className="border-t border-line-soft px-4 py-2.5 text-[13px] text-ink-3">
          These are the latest {threads.length} of {total} conversations.
        </p>
      ) : null}
      {loose.length > 0 ? (
        <div className="border-t border-line px-4 py-3">
          <h3 className="text-[13px] font-semibold text-ink-3">Other email we sent</h3>
          <ul className="divide-y divide-line-soft">
            {loose.map((s) => (
              <li key={s.id} className="py-2.5">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{s.subject || "(no subject)"}</span>
                  {KIND[s.kind] ? <Pill>{KIND[s.kind]}</Pill> : null}
                </p>
                <SentLine send={s} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  );
}

const KIND: Partial<Record<SendSummary["kind"], string>> = { campaign: "Campaign", sequence: "Sequence" };

/** The emails in a conversation that went from the CRM, the latest first, each with what became of it. */
function ThreadSends({ sends, threadId }: { sends: SendSummary[]; threadId: string }) {
  if (sends.length === 0) return null;
  const more = sends.length - SENDS_PER_THREAD;
  return (
    <ul className="grid gap-2 pr-4 pb-3 pl-[calc(32px+1.75rem)]">
      {sends.slice(0, SENDS_PER_THREAD).map((s) => (
        <li key={s.id}>
          <SentLine send={s} />
        </li>
      ))}
      {more > 0 ? (
        <li className="text-[13px]">
          <Link className="link" href={`/inbox/${threadId}?who=everyone`}>
            See {more} earlier {more === 1 ? "email" : "emails"} we sent
          </Link>
        </li>
      ) : null}
    </ul>
  );
}

function SentLine({ send }: { send: SendSummary }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-0.5 text-[13px] text-ink-3">
      <span>
        {!send.sentAt ? "Tried" : `${isUnconfirmed(send) ? "Tried" : "Sent"} ${formatDateTime(send.sentAt)}`} to {send.toEmail}
      </span>
      <SendResults send={send} className="flex flex-wrap" />
    </div>
  );
}
