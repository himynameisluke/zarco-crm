import type { ReactNode } from "react";

import { Pill } from "@/components/kit/pill";
import { formatDateShort, formatDateTime } from "@/lib/format";
import type { QuoteDetail } from "@/lib/quotes/queries";
import { QUOTE_STATUS_LABEL, QUOTE_STATUS_TONE } from "@/lib/quotes/status";

type Step = { label: string; when: string; detail?: ReactNode };

/** Where a quote has got to: each thing that has happened to it, and who decided and why. */
export function QuoteProgress({ found }: { found: QuoteDetail }) {
  const { quote, status, owner } = found;
  const evidence = quote.decisionEvidence;
  const person = (name: string | null, email: string | null) => [name, email].filter(Boolean).join(", ");
  const replaced = quote.status === "expired";

  const steps: Step[] = [
    { label: "Written", when: formatDateTime(quote.createdAt), detail: owner && `By ${owner}` },
  ];
  if (quote.sentAt) {
    const to = person(quote.recipientName, quote.recipientEmail);
    steps.push({ label: "Sent", when: formatDateTime(quote.sentAt), detail: to && `To ${to}` });
  }
  if (quote.viewedAt) steps.push({ label: "First opened", when: formatDateTime(quote.viewedAt) });
  if (quote.acceptedAt) {
    const by = person(quote.decidedByName, quote.decidedByEmail);
    steps.push({ label: "Accepted", when: formatDateTime(quote.acceptedAt), detail: by && `By ${by}` });
  }
  if (quote.status === "declined") {
    steps.push({
      label: "Declined",
      when: quote.declinedAt ? formatDateTime(quote.declinedAt) : "",
      detail: (
        <>
          {quote.decidedByName ? <span className="block">By {quote.decidedByName}</span> : null}
          {quote.declineReason ? `“${quote.declineReason}”` : "No reason given"}
        </>
      ),
    });
  }
  if (status === "expired" && !replaced) steps.push({ label: "Expired", when: formatDateShort(quote.validUntil) });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={QUOTE_STATUS_TONE[status]}>{replaced ? "Replaced" : QUOTE_STATUS_LABEL[status]}</Pill>
        {status === "draft" || status === "sent" || status === "viewed" ? (
          <span className="text-[13px] text-ink-3">
            {quote.validUntil ? `Valid until ${formatDateShort(quote.validUntil)}` : "No end date"}
          </span>
        ) : null}
      </div>
      <ol className="mt-3.5 grid gap-3">
        {steps.map((step) => (
          <li key={step.label} className="grid grid-cols-[auto_1fr] gap-x-2.5">
            <span aria-hidden className="mt-[7px] size-1.5 rounded-full bg-ink-4" />
            <div className="min-w-0 text-[13.5px]">
              <p>
                <span className="font-semibold">{step.label}</span>{" "}
                <span className="t-num text-ink-3">{step.when}</span>
              </p>
              {step.detail ? (
                <div className="[overflow-wrap:anywhere] whitespace-pre-line text-ink-2">{step.detail}</div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      {evidence?.documentHash ? (
        <details className="mt-3.5 text-[12.5px] text-ink-3">
          <summary className="font-semibold">Record of the decision</summary>
          <dl className="mt-1.5 grid gap-1.5 [overflow-wrap:anywhere]">
            <div>
              <dt className="inline">IP address: </dt>
              <dd className="inline text-ink-2">{evidence.ip}</dd>
            </div>
            <div>
              <dt className="inline">Browser: </dt>
              <dd className="inline text-ink-2">{evidence.userAgent || "Not given"}</dd>
            </div>
            <div>
              <dt className="inline">Fingerprint of what was on the page (SHA-256): </dt>
              <dd className="inline t-code text-ink-2">{evidence.documentHash}</dd>
            </div>
          </dl>
          <p className="mt-1.5">The quote shown here is the one they saw, word for word.</p>
        </details>
      ) : null}
    </>
  );
}
