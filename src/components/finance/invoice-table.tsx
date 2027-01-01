import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";

import { TableWrap } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { balancePence, daysLate } from "@/lib/finance/figures";
import { INVOICE_STATUS } from "@/lib/finance/labels";
import type { Invoice, InvoiceSort } from "@/lib/finance/queries";
import { formatDateShort, formatMoneyExact } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SortLinks = { current?: InvoiceSort; descending: boolean; hrefFor: (sort: InvoiceSort) => string };

/** Invoices in rows. Without `sort` the headings are plain text, for a short list on another record's page. */
export function InvoiceTable({
  rows,
  sort,
  showCustomer = true,
}: {
  rows: (Invoice & { companyName?: string | null })[];
  sort?: SortLinks;
  showCustomer?: boolean;
}) {
  return (
    <TableWrap>
      <table className="tbl">
        <thead>
          <tr>
            <Heading sort={sort} by="number">
              Invoice
            </Heading>
            {showCustomer ? (
              <Heading sort={sort} by="customer" className="hidden sm:table-cell">
                Customer
              </Heading>
            ) : null}
            <th>Status</th>
            <Heading sort={sort} by="issued" className="hidden lg:table-cell">
              Sent
            </Heading>
            <Heading sort={sort} by="due" className="hidden sm:table-cell">
              Due
            </Heading>
            <Heading sort={sort} by="total" className="hidden text-right md:table-cell">
              Total
            </Heading>
            <Heading sort={sort} by="owed" className="text-right">
              Owed
            </Heading>
          </tr>
        </thead>
        <tbody>
          {rows.map((i) => {
            const status = INVOICE_STATUS[i.status];
            const owed = balancePence(i);
            const late = i.status === "overdue" ? daysLate(i.dueDate) : 0;
            return (
              <tr key={i.id}>
                <td>
                  <Link href={`/invoices/${i.id}`} className="link whitespace-nowrap">
                    {i.number}
                  </Link>
                  {showCustomer ? (
                    <span className="block text-[13px] text-ink-3 sm:hidden">{i.companyName ?? i.customerName}</span>
                  ) : null}
                </td>
                {showCustomer ? (
                  <td className="hidden sm:table-cell">
                    {i.organizationId && i.companyName ? (
                      <Link href={`/organizations/${i.organizationId}`} className="hover:underline">
                        {i.companyName}
                      </Link>
                    ) : (
                      i.customerName
                    )}
                  </td>
                ) : null}
                <td>
                  <Pill tone={status.tone}>{status.label}</Pill>
                  {late > 0 ? (
                    <span className="block text-[13px] whitespace-nowrap text-ink-3">
                      {late} day{late === 1 ? "" : "s"}
                    </span>
                  ) : null}
                </td>
                <td className="hidden whitespace-nowrap lg:table-cell">{formatDateShort(i.issueDate)}</td>
                <td className="hidden whitespace-nowrap sm:table-cell">{formatDateShort(i.dueDate)}</td>
                <td className="t-num hidden text-right whitespace-nowrap md:table-cell">
                  {formatMoneyExact(i.totalPence, i.currency)}
                </td>
                <td className={cn("t-num text-right whitespace-nowrap", owed === 0 && "text-ink-3")}>
                  {formatMoneyExact(owed, i.currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

function Heading({
  sort,
  by,
  className,
  children,
}: {
  sort?: SortLinks;
  by: InvoiceSort;
  className?: string;
  children: string;
}) {
  const active = sort?.current === by;
  const Arrow = sort?.descending ? ArrowDown : ArrowUp;
  return (
    <th className={className} aria-sort={active ? (sort.descending ? "descending" : "ascending") : undefined}>
      {sort ? (
        <Link href={sort.hrefFor(by)} scroll={false} className="inline-flex items-center gap-1 hover:text-ink">
          {children}
          {active ? <Arrow size={13} aria-hidden /> : null}
        </Link>
      ) : (
        children
      )}
    </th>
  );
}
