import Link from "next/link";
import { Check, Clock, X } from "lucide-react";

import { formatDateShort } from "@/lib/format";
import type { QuoteStatus } from "@/lib/quotes/status";

type Decided = {
  status: QuoteStatus;
  validUntil: string | null;
  acceptedAt: Date | null;
  declinedAt: Date | null;
  decidedByName: string | null;
};

const ICON = { accepted: Check, declined: X };

/** One line for the top of the client's page, once there is nothing left to answer. */
export function OutcomePill({ quote, status }: { quote: Decided; status: QuoteStatus }) {
  const Icon = status === "accepted" || status === "declined" ? ICON[status] : Clock;
  const words =
    status === "accepted"
      ? `Accepted on ${formatDateShort(quote.acceptedAt)}`
      : status === "declined"
        ? `Declined on ${formatDateShort(quote.declinedAt)}`
        : quote.status === "expired"
          ? "Replaced by a newer quote"
          : `Ran out on ${formatDateShort(quote.validUntil)}`;
  return (
    <p className="flex min-h-(--ctrl-h) items-center gap-2 rounded-full bg-surface px-4 font-semibold shadow-card">
      <Icon size={16} aria-hidden className={status === "accepted" ? "text-ok-text" : "text-ink-3"} />
      {words}
    </p>
  );
}

/** What happened to the quote, and what the client can do now. */
export function Outcome({
  quote,
  status,
  newerNumber,
  newerHref,
}: {
  quote: Decided;
  status: QuoteStatus;
  newerNumber?: string;
  newerHref: string | null;
}) {
  const by = quote.decidedByName ? ` by ${quote.decidedByName}` : "";
  if (status === "accepted") {
    return (
      <Message title="Thank you. This quote is accepted">
        It was accepted{by} on {formatDateShort(quote.acceptedAt)}. We will be in touch about what happens next.
        Download the PDF if you would like a copy.
      </Message>
    );
  }
  if (newerNumber) {
    return (
      <Message title="There is a newer version of this quote">
        Quote {newerNumber} has replaced this one, so this one can no longer be accepted.
        {newerHref ? (
          <Link href={newerHref} className="btn btn-primary mt-4 flex w-fit">
            Open quote {newerNumber}
          </Link>
        ) : (
          " Reply to the email it came in if you need the new link."
        )}
      </Message>
    );
  }
  if (status === "declined") {
    return (
      <Message title="This quote was declined">
        It was declined{by} on {formatDateShort(quote.declinedAt)}. If you have changed your mind, or would like
        something different, reply to the email it came in.
      </Message>
    );
  }
  return (
    <Message title="This quote has run out">
      {quote.validUntil ? `It was valid until ${formatDateShort(quote.validUntil)}. ` : ""}
      If you would still like to go ahead, reply to the email it came in and we will send you a new one.
    </Message>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <h2 className="text-[17px] font-semibold">{title}</h2>
      <div className="mt-1 text-ink-2">{children}</div>
    </>
  );
}
