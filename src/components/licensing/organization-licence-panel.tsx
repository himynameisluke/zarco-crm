import Link from "next/link";

import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { AccountStatus, planNames } from "@/components/licensing/account-parts";
import { UsageBar } from "@/components/licensing/usage-bar";
import { getInvoiceFigures, listInvoices } from "@/lib/finance/queries";
import { formatDateShort, formatMoney } from "@/lib/format";
import { accountsOfCompany } from "@/lib/licensing/queries";

/** Licences, usage and invoices for a company. Renders nothing if it has none. */
export async function OrganizationLicencePanel({
  workspaceId,
  organizationId,
}: {
  workspaceId: string;
  organizationId: string;
}) {
  const [{ accounts, alerts }, figures, { rows: invoices, total }] = await Promise.all([
    accountsOfCompany(workspaceId, organizationId),
    getInvoiceFigures(workspaceId, organizationId),
    listInvoices(workspaceId, { view: "all", companyId: organizationId }, { limit: 100, offset: 0 }),
  ]);
  if (accounts.length === 0 && total === 0) return null;

  const payments = invoices.flatMap((i) =>
    i.payments.length > 0
      ? i.payments.map((p) => ({ at: new Date(p.receivedAt), pence: p.amountPence, currency: i.currency }))
      : i.status === "paid" && i.paidAt
        ? [{ at: i.paidAt, pence: i.paidPence, currency: i.currency }]
        : [],
  );
  const lastPayment = payments.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
  const others = figures.otherCurrencies.map((o) => formatMoney(o.owedPence, o.currency));
  const owed = [figures.owed.pence || others.length === 0 ? formatMoney(figures.owed.pence) : null, ...others].filter(Boolean).join(" and ");

  return (
    <Section
      title="Licences and invoices"
      action={
        total > 0 ? (
          <Link href={`/invoices?company=${organizationId}`} className="link">
            {total === 1 ? "1 invoice" : `${total} invoices`}
          </Link>
        ) : null
      }
    >
      <div className="grid gap-4">
        {accounts.map((account) => (
          <div key={account.id} className="grid gap-2.5 border-b border-line pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/licences/${account.id}`} className="link [overflow-wrap:anywhere]">
                  {planNames(account) || account.name}
                </Link>
                {account.arrPence ? <p className="t-num text-[13px] text-ink-3">{formatMoney(account.arrPence)} a year</p> : null}
              </div>
              <AccountStatus account={account} />
            </div>
            {account.products.map((p) => (
              <UsageBar key={`${p.product}:${p.metric}`} product={p} />
            ))}
            {account.renewsAt ? (
              <p className="text-[13px] text-ink-3">
                {account.status === "trial" ? "Trial ends" : "Renews"} {formatDateShort(account.renewsAt)}
              </p>
            ) : null}
            {alerts
              .filter((a) => a.licenceAccountId === account.id)
              .slice(0, 3)
              .map((a) => (
                <p key={a.id} className="flex items-start gap-2 text-[13px]">
                  <Pill tone={a.severity === "critical" ? "crit" : a.severity === "warning" ? "warn" : "info"}>Alert</Pill>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{a.title}</span>
                </p>
              ))}
          </div>
        ))}
        {total > 0 ? (
          <Facts
            items={[
              { label: "Owed", value: <span className="t-num">{owed}</span> },
              figures.overdue.pence > 0 && {
                label: "Overdue",
                value: (
                  <Link
                    href={`/invoices?company=${organizationId}&view=overdue`}
                    className="t-num font-semibold text-crit-text hover:underline"
                  >
                    {formatMoney(figures.overdue.pence)}
                  </Link>
                ),
              },
              {
                label: "Last payment",
                value: lastPayment ? `${formatMoney(lastPayment.pence, lastPayment.currency)} on ${formatDateShort(lastPayment.at)}` : "None yet",
              },
              figures.averageDaysToPay !== null && { label: "Usually pays in", value: `${figures.averageDaysToPay} days` },
            ]}
          />
        ) : (
          <p className="text-[13px] text-ink-3">No invoices yet.</p>
        )}
      </div>
    </Section>
  );
}
