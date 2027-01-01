import { SunMark } from "@/components/brand/sun-mark";
import { formatDateShort, formatMoneyExact } from "@/lib/format";
import type { QuoteDocument } from "@/lib/quotes/document";
import { formatQuantity, vatLabel } from "@/lib/quotes/totals";
import { cn } from "@/lib/utils";

/**
 * A quote as the client reads it, on their page and in the CRM. The PDF
 * (quote-pdf.tsx) is laid out the same way and drawn from the same document.
 */
export function QuoteSheet({
  document: quote,
  headingLevel: Heading = "h1",
  className,
}: {
  document: QuoteDocument;
  headingLevel?: "h1" | "h2";
  className?: string;
}) {
  const Subheading = Heading === "h1" ? "h2" : "h3";
  const money = (pence: number) => formatMoneyExact(pence, quote.currency);
  const { issuer, customer } = quote;
  const small = [
    issuer.companyNumber && `Company number ${issuer.companyNumber}`,
    issuer.vatNumber && `VAT number ${issuer.vatNumber}`,
  ].filter(Boolean);

  return (
    <article className={cn("[overflow-wrap:anywhere]", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-5">
        <div className="flex min-w-0 items-start gap-3">
          <SunMark size={44} />
          <div className="min-w-0">
            <p className="text-[17px] leading-6 font-bold">{issuer.name}</p>
            {issuer.address ? (
              <p className="text-[13px] whitespace-pre-line text-ink-3">{issuer.address}</p>
            ) : null}
            {issuer.website ? (
              <p className="text-[13px] text-ink-3">{issuer.website.replace(/^https?:\/\/|\/$/g, "")}</p>
            ) : null}
          </div>
        </div>
        <div className="sm:text-right">
          <Heading className="t-display text-[27px] [word-spacing:0.16em]">Quote {quote.number}</Heading>
          <dl className="mt-1.5 grid grid-cols-[auto_auto] justify-start gap-x-3 gap-y-0.5 text-[13.5px] sm:justify-end">
            <dt className="text-ink-3">Date</dt>
            <dd className="t-num">{formatDateShort(quote.date)}</dd>
            {quote.validUntil ? (
              <>
                <dt className="text-ink-3">Valid until</dt>
                <dd className="t-num font-semibold">{formatDateShort(quote.validUntil)}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </header>

      <div className="mt-7">
        <p className="text-[12.5px] font-semibold text-ink-3">Prepared for</p>
        <p className="text-[16px] font-semibold">{customer.company}</p>
        {customer.contact ? <p className="text-ink-2">{customer.contact}</p> : null}
      </div>

      <table className="mt-6 w-full border-collapse text-[14px] max-sm:block">
        <thead className="max-sm:sr-only">
          <tr className="border-b border-line-2 text-left text-[12.5px] text-ink-3">
            <th className="py-2 pr-4 font-semibold">Description</th>
            <th className="w-20 py-2 pr-4 text-right font-semibold">Quantity</th>
            <th className="w-28 py-2 pr-4 text-right font-semibold whitespace-nowrap">Unit price</th>
            <th className="w-32 py-2 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody className="max-sm:block max-sm:border-t max-sm:border-line-2">
          {quote.lines.map((line, i) => (
            <tr
              key={i}
              className="break-inside-avoid border-b border-line align-top max-sm:grid max-sm:grid-cols-[auto_auto_1fr] max-sm:gap-x-1 max-sm:py-2.5 [&_td]:max-sm:p-0"
            >
              <td className="py-2.5 pr-4 whitespace-pre-line max-sm:col-span-3 max-sm:pb-1!">{line.description}</td>
              <td className="t-num py-2.5 pr-4 text-right max-sm:text-ink-3">
                {formatQuantity(line.quantity)}
                <span className="sm:hidden" aria-hidden>
                  {" ×"}
                </span>
              </td>
              <td className="t-num py-2.5 pr-4 text-right max-sm:text-ink-3">{money(line.unitPricePence)}</td>
              <td className="t-num py-2.5 text-right font-semibold">{money(line.totalPence)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="t-num mt-4 ml-auto grid w-full break-inside-avoid grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1.5 text-[14px] sm:w-72 [&_dd]:text-right">
        <dt className="text-ink-3">Subtotal</dt>
        <dd>{money(quote.subtotalPence)}</dd>
        <dt className="text-ink-3">{vatLabel(quote.taxRate)}</dt>
        <dd>{money(quote.taxPence)}</dd>
        <div className="col-span-2 mt-1 flex items-baseline justify-between gap-6 border-t border-line-2 pt-2">
          <dt className="text-[15px] font-semibold">Total</dt>
          <dd className="text-[21px] font-bold">{money(quote.totalPence)}</dd>
        </div>
      </dl>

      {quote.notes ? <Words title="Notes" heading={Subheading}>{quote.notes}</Words> : null}
      {quote.terms ? <Words title="Terms" heading={Subheading}>{quote.terms}</Words> : null}

      {small.length > 0 ? (
        <p className="mt-7 border-t border-line pt-3 text-[12.5px] text-ink-3">
          {[issuer.name, ...small].join(" · ")}
        </p>
      ) : null}
    </article>
  );
}

function Words({
  title,
  heading: Heading,
  children,
}: {
  title: string;
  heading: "h2" | "h3";
  children: string;
}) {
  return (
    <section className="mt-6">
      <Heading className="text-[12.5px] font-semibold text-ink-3">{title}</Heading>
      <p className="mt-0.5 text-[14px] whitespace-pre-line text-ink-2">{children}</p>
    </section>
  );
}
