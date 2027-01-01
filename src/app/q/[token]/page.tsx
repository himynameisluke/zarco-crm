import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, Download } from "lucide-react";

import { Answer } from "@/components/quotes/answer";
import { Outcome, OutcomePill } from "@/components/quotes/outcome";
import { QuoteSheet } from "@/components/quotes/quote-sheet";
import { RecordView } from "@/components/quotes/record-view";
import { formatMoneyExact } from "@/lib/format";
import { idParam, isUuid } from "@/lib/ids";
import { documentHash } from "@/lib/quotes/document";
import { findPublicQuote, loadQuoteDocument } from "@/lib/quotes/queries";

import { answerQuote, recordView } from "./actions";
import { isOurOwnTeam } from "./viewer";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { token } = await params;
  const found = isUuid(token) ? await findPublicQuote(token) : null;
  return {
    title: { absolute: found ? `Quote ${found.quote.quoteNumber}` : "Quote" },
    description: null,
    robots: { index: false, follow: false, nocache: true },
    // The address is the key to the quote, so it is not passed on to other sites.
    referrer: "no-referrer",
  };
}

export default async function ClientQuotePage({ params }: Props) {
  const token = idParam((await params).token);
  const found = await findPublicQuote(token);
  const document = found && (await loadQuoteDocument(found.quote.id));
  if (!found || !document) notFound();
  const { quote, status, newer } = found;
  const ours = await isOurOwnTeam(token);
  const open = status === "sent" || status === "viewed";
  const version = documentHash(document);
  // Only the client the first version was for may follow it to the next.
  const newerHref = newer && newer.organizationId === quote.organizationId ? `/q/${newer.publicToken}` : null;
  const outcome = <Outcome quote={quote} status={status} newerNumber={newer?.quoteNumber} newerHref={newerHref} />;

  return (
    <main className="min-h-dvh bg-gradient-to-b from-sky to-canvas to-[640px] px-3 py-5 sm:px-6 sm:py-10 print:bg-none print:p-0">
      <div className="mx-auto grid max-w-3xl gap-4">
        {ours ? (
          <p className="rounded-lg bg-surface px-4 py-3 text-[13.5px] text-ink-2 shadow-card print:hidden">
            This is what the client sees. You are signed in to the CRM, so this visit is not recorded and you
            cannot answer for them.{" "}
            <Link href={`/quotes/${quote.id}`} className="link">
              Back to the quote
            </Link>
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          {open ? (
            <a href="#answer" className="btn">
              <ArrowDown size={15} aria-hidden />
              Accept or decline
            </a>
          ) : (
            <OutcomePill quote={quote} status={status} />
          )}
          <a href={`/q/${token}/pdf`} className="btn" download>
            <Download size={15} aria-hidden />
            Download PDF
          </a>
        </div>

        <div className="rounded-[var(--r-xl)] bg-surface p-5 shadow-card sm:p-10 print:rounded-none print:p-0 print:shadow-none">
          <QuoteSheet document={document} />
        </div>

        <section
          id="answer"
          aria-label="Your answer"
          className="scroll-mt-4 rounded-[var(--r-xl)] bg-surface p-5 shadow-card sm:p-10 print:hidden"
        >
          <Answer
            action={answerQuote.bind(null, token, version)}
            version={version}
            open={open}
            ours={ours}
            company={document.customer.company}
            total={formatMoneyExact(document.totalPence, document.currency)}
            hasTerms={Boolean(document.terms)}
            outcome={outcome}
          />
        </section>
      </div>
      {open && !ours && !quote.viewedAt ? <RecordView record={recordView.bind(null, token)} /> : null}
    </main>
  );
}
