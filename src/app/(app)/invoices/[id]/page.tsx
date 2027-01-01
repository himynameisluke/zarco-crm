import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Receipt } from "lucide-react";

import { Facts } from "@/components/kit/facts";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { daysUntil } from "@/lib/dates/business";
import { balancePence, daysLate } from "@/lib/finance/figures";
import { INVOICE_STATUS, paymentMethod } from "@/lib/finance/labels";
import { getInvoice } from "@/lib/finance/queries";
import { formatAgo, formatDateShort, formatMoneyExact } from "@/lib/format";
import { idParam } from "@/lib/ids";
import { inDays } from "@/lib/renewals/dates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const found = await getInvoice(workspace.id, idParam((await params).id));
  return { title: found ? `Invoice ${found.invoice.number}` : "Invoice" };
}

export default async function InvoicePage({ params }: Params) {
  const workspace = await requireCurrentWorkspace();
  const found = await getInvoice(workspace.id, idParam((await params).id));
  if (!found) notFound();
  const { invoice, company, account, stillThere } = found;
  const money = (pence: number) => formatMoneyExact(pence, invoice.currency);
  const status = INVOICE_STATUS[invoice.status];
  const owed = balancePence(invoice);
  const late = invoice.status === "overdue" ? daysLate(invoice.dueDate) : 0;
  const waiting = owed > 0;

  return (
    <>
      <Topbar
        crumbs={[{ icon: Receipt, label: "Invoices", href: "/invoices" }, { label: invoice.number }]}
        actions={
          invoice.externalUrl && stillThere ? (
            <a href={invoice.externalUrl} target="_blank" rel="noreferrer" className="btn pointer-coarse:h-10">
              <ExternalLink size={15} aria-hidden /> Open in the licensing portal
            </a>
          ) : null
        }
      />
      <Page className="grid content-start gap-4">
        {stillThere ? null : (
          <p role="status" className="rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
            The licensing portal no longer has this invoice. This is the copy from {formatAgo(invoice.syncedAt)}.
          </p>
        )}
        <StatStrip
          stats={[
            {
              label: "Owed",
              value: money(owed),
              hint: waiting && invoice.paidPence > 0 ? `${money(invoice.paidPence)} paid so far` : undefined,
              tone: late > 0 ? "crit" : undefined,
            },
            { label: "Total", value: money(invoice.totalPence), hint: "With VAT" },
            invoice.status === "paid" && invoice.paidAt
              ? {
                  label: "Paid",
                  value: formatDateShort(invoice.paidAt),
                  hint: `${Math.max(0, daysUntil(invoice.paidAt, new Date(`${invoice.issueDate}T12:00:00Z`)))} days after it was sent`,
                }
              : {
                  label: "Due",
                  value: formatDateShort(invoice.dueDate),
                  hint: waiting ? (late > 0 ? `${late} day${late === 1 ? "" : "s"} late` : inDays(daysUntil(invoice.dueDate))) : undefined,
                },
          ]}
        />
        <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
          <div className="grid gap-4">
            <Section title="What it is for" flush>
              {invoice.lines.length === 0 ? (
                <p className="px-4 pb-4 text-ink-3">The portal did not send any lines for this invoice.</p>
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Description</th>
                        <th className="text-right">Quantity</th>
                        <th className="hidden text-right sm:table-cell">Each</th>
                        <th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.lines.map((l, i) => (
                        <tr key={i}>
                          <td className="[overflow-wrap:anywhere]">{l.description}</td>
                          <td className="t-num text-right">{l.quantity.toLocaleString("en-GB")}</td>
                          <td className="t-num hidden text-right sm:table-cell">{money(l.unitPricePence)}</td>
                          <td className="t-num text-right">{money(l.totalPence)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
              <dl className="t-num ml-auto grid w-full max-w-72 grid-cols-2 gap-y-1 px-4 py-3 text-right">
                <dt className="text-ink-3">Before VAT</dt>
                <dd>{money(invoice.subtotalPence)}</dd>
                <dt className="text-ink-3">VAT</dt>
                <dd>{money(invoice.vatPence)}</dd>
                <dt className="font-semibold">Total</dt>
                <dd className="font-semibold">{money(invoice.totalPence)}</dd>
                {invoice.paidPence > 0 ? (
                  <>
                    <dt className="text-ink-3">Paid</dt>
                    <dd>{money(invoice.paidPence)}</dd>
                  </>
                ) : null}
                {waiting ? (
                  <>
                    <dt className="font-semibold">Owed</dt>
                    <dd className="font-semibold">{money(owed)}</dd>
                  </>
                ) : null}
              </dl>
            </Section>
            <Section title="Payments" flush={invoice.payments.length > 0}>
              {invoice.payments.length === 0 ? (
                <p className="text-ink-3">{invoice.status === "paid" ? "The portal has no details of the payment." : "Nothing has been paid yet."}</p>
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Received</th>
                        <th>How</th>
                        <th className="hidden sm:table-cell">Reference</th>
                        <th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.payments.map((p, i) => (
                        <tr key={i}>
                          <td className="whitespace-nowrap">{formatDateShort(p.receivedAt)}</td>
                          <td>{paymentMethod(p.method)}</td>
                          <td className="hidden [overflow-wrap:anywhere] sm:table-cell">{p.reference ?? "—"}</td>
                          <td className="t-num text-right">{money(p.amountPence)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Section>
          </div>
          <Section title="Details">
            <Facts
              items={[
                { label: "Status", value: <Pill tone={status.tone}>{status.label}</Pill> },
                {
                  label: "Company",
                  value: company ? (
                    <Link className="link" href={`/organizations/${company.id}`}>
                      {company.name}
                    </Link>
                  ) : (
                    `${invoice.customerName}, not linked to a company`
                  ),
                },
                account && {
                  label: "Licence",
                  value: (
                    <Link className="link" href={`/licences/${account.id}`}>
                      {account.name}
                    </Link>
                  ),
                },
                { label: "Sent", value: formatDateShort(invoice.issueDate) },
                { label: "Due", value: formatDateShort(invoice.dueDate) },
                { label: "PO number", value: invoice.poNumber },
                { label: "Copied", value: formatAgo(invoice.syncedAt) },
              ]}
            />
            <p className="mt-4 border-t border-line pt-3 text-[13px] text-ink-3">
              This is a copy. To change the invoice or record a payment, do it in the licensing portal.
            </p>
          </Section>
        </div>
      </Page>
    </>
  );
}
