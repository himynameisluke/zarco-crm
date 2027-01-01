import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, KeyRound } from "lucide-react";

import { unlinkAccount } from "@/app/(app)/licences/actions";
import { InvoiceTable } from "@/components/finance/invoice-table";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pill, type Tone } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { AccountStatus, CompanyLink } from "@/components/licensing/account-parts";
import { LinkCompany } from "@/components/licensing/link-company";
import { AccountTaskButton, GrowthDealButton } from "@/components/licensing/next-steps";
import { SyncNotice } from "@/components/licensing/sync-notice";
import { UsageBar } from "@/components/licensing/usage-bar";
import { Topbar } from "@/components/nav/topbar";
import { businessDateString, daysUntil } from "@/lib/dates/business";
import { balancePence } from "@/lib/finance/figures";
import { formatAgo, formatDateShort, formatMoney } from "@/lib/format";
import { idParam } from "@/lib/ids";
import { getIntegration } from "@/lib/integrations/store";
import { suggestedTask } from "@/lib/licensing/attention";
import { deploymentStatus, productLabel, subscriptionStatus, topologyLabel } from "@/lib/licensing/labels";
import { getAccount, openGrowthDeals, suggestionsFor, type LicenceAlert } from "@/lib/licensing/queries";
import { lastSeen, silentDeployments, trialEnd } from "@/lib/licensing/rules";
import { addDays, inDays } from "@/lib/renewals/dates";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const found = await getAccount(workspace.id, idParam((await params).id));
  return { title: found?.account.name ?? "Licence" };
}

const SEVERITY: Record<LicenceAlert["severity"], { label: string; tone: Tone }> = {
  critical: { label: "Critical", tone: "crit" },
  warning: { label: "Warning", tone: "warn" },
  info: { label: "For information", tone: "info" },
};

export default async function LicencePage({ params }: Params) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const found = await getAccount(workspace.id, id);
  if (!found) notFound();
  const { account, company, children, parent, alerts, invoices, reasons } = found;
  const [members, integration, growth, suggestions] = await Promise.all([
    getWorkspaceMembers(workspace.id),
    getIntegration(workspace.id, "licensing"),
    company ? openGrowthDeals(workspace.id, company.id) : new Map<string, string>(),
    suggestionsFor(workspace.id, [account]),
  ]);

  const now = new Date();
  const today = businessDateString(now);
  const silent = new Set(silentDeployments(account.deployments, now));
  const trial = trialEnd(account);
  const full = account.products.find((p) => p.state !== "ok");
  const owed = invoices.filter((i) => i.currency === "GBP").reduce((sum, i) => sum + balancePence(i), 0);
  const overdue = invoices.filter((i) => i.status === "overdue" && i.currency === "GBP").reduce((sum, i) => sum + balancePence(i), 0);
  const open = alerts.filter((a) => !a.acknowledgedAt);
  const ends = trial ?? account.renewsAt?.toISOString() ?? null;
  const portal = integration?.config.url;

  return (
    <>
      <Topbar
        crumbs={[{ icon: KeyRound, label: "Licences", href: "/licences" }, { label: account.name }]}
        actions={
          <>
            {portal ? (
              <a href={portal} target="_blank" rel="noreferrer" className="btn pointer-coarse:h-10">
                <ExternalLink size={15} aria-hidden />
                <span><span className="max-sm:sr-only">Open in the licensing </span><span className="max-sm:capitalize">portal</span></span>
              </a>
            ) : null}
            <AccountTaskButton
              accountId={id}
              suggestedTitle={suggestedTask(account.name, reasons[0])}
              dueOn={addDays(today, 1)}
              members={members}
              userId={workspace.userId}
              className="btn"
            />
            {company ? (
              <GrowthDealButton
                accountId={id}
                openDealId={growth.get(company.id) ?? null}
                suggestedName={`${company.name}: more ${full ? productLabel(full.product) : "licences"}`}
                paysNow={account.arrPence ? `${formatMoney(account.arrPence)} a year` : null}
                closeDate={addDays(today, 30)}
                className={full ? "btn btn-primary" : "btn"}
              />
            ) : (
              <LinkCompany
                account={account}
                suggestions={suggestions.get(id) ?? []}
                className="btn btn-primary pointer-coarse:h-10"
              />
            )}
          </>
        }
      />
      <Page className="grid content-start gap-4">
        {account.removedAt ? (
          <p role="status" className="rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
            The licensing portal stopped listing this account on {formatDateShort(account.removedAt)}. This is how it was then.
          </p>
        ) : (
          <SyncNotice workspaceId={workspace.id} hasData />
        )}
        {account.status === "suspended" && !account.removedAt ? (
          <p role="status" className="rounded-lg bg-crit-bg px-4 py-3 text-crit-text">
            This account is suspended. {account.statusReason ?? "The portal does not say why."}
          </p>
        ) : null}

        <StatStrip
          stats={[
            {
              label: "Licences a year",
              value: account.arrPence ? formatMoney(account.arrPence) : "—",
              hint: account.status === "suspended" && account.arrPence ? "Not counted while suspended" : undefined,
            },
            {
              label: trial ? "Trial ends" : "Renews",
              value: ends ? formatDateShort(ends) : "—",
              hint: ends ? inDays(daysUntil(new Date(ends), now)) : undefined,
              tone: trial && daysUntil(new Date(trial), now) <= 7 ? "warn" : undefined,
            },
            {
              label: "Owed",
              value: formatMoney(owed),
              hint: overdue ? `${formatMoney(overdue)} overdue` : owed ? "None of it late" : undefined,
              tone: overdue ? "crit" : undefined,
            },
            { label: "Last seen", value: formatAgo(lastSeen(account)), hint: `${account.userCount} user${account.userCount === 1 ? "" : "s"}` },
          ]}
        />

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="grid min-w-0 gap-4">
            <Section title="Products and usage">
              {account.products.length === 0 ? (
                <p className="text-ink-3">This account has no products.</p>
              ) : (
                <div className="grid gap-5 sm:grid-cols-2">
                  {account.products.map((p) => (
                    <UsageBar key={`${p.product}:${p.metric}`} product={p} size="large" />
                  ))}
                </div>
              )}
            </Section>

            <Section title="Subscriptions" flush={account.subscriptions.length > 0}>
              {account.subscriptions.length === 0 ? (
                <p className="text-ink-3">
                  {parent ? `It has none of its own. ${parent.name} pays for it.` : "It has none."}
                </p>
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Status</th>
                        <th className="hidden sm:table-cell">Runs until</th>
                        <th className="text-right">Price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {account.subscriptions.map((s, i) => {
                        const status = subscriptionStatus(s);
                        return (
                          <tr key={i}>
                            <td>{s.plan}</td>
                            <td>
                              <Pill tone={status.tone}>{status.label}</Pill>
                            </td>
                            <td className="hidden whitespace-nowrap sm:table-cell">{formatDateShort(s.periodEnd)}</td>
                            <td className="t-num text-right whitespace-nowrap">
                              {s.pricePence ? `${formatMoney(s.pricePence)} a ${s.interval === "monthly" ? "month" : "year"}` : "Free"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Section>

            {children.length > 0 ? (
              <Section title="Customers of this MSP" description="They use its licences and have accounts of their own." flush>
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Account</th>
                        <th>Usage</th>
                        <th className="hidden sm:table-cell">State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {children.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <Link href={`/licences/${c.id}`} className="link [overflow-wrap:anywhere]">
                              {c.name}
                            </Link>
                          </td>
                          <td>
                            <div className="grid gap-2">
                              {c.products.map((p) => (
                                <UsageBar key={`${p.product}:${p.metric}`} product={p} />
                              ))}
                            </div>
                          </td>
                          <td className="hidden sm:table-cell">
                            <AccountStatus account={c} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </Section>
            ) : null}

            <Section title="Deployments" flush={account.deployments.length > 0}>
              {account.deployments.length === 0 ? (
                <p className="text-ink-3">Nothing has been deployed yet.</p>
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Deployment</th>
                        <th>State</th>
                        <th>Last checked in</th>
                      </tr>
                    </thead>
                    <tbody>
                      {account.deployments.map((d, i) => {
                        const status = silent.has(d) ? { label: "Gone quiet", tone: "high" as Tone } : deploymentStatus(d);
                        return (
                          <tr key={i}>
                            <td>
                              <span className="[overflow-wrap:anywhere]">{d.name}</span>
                              <span className="block text-[13px] text-ink-3">
                                {productLabel(d.product)}
                                {d.topology ? `, ${topologyLabel(d.topology).toLowerCase()}` : ""}
                              </span>
                            </td>
                            <td>
                              <Pill tone={status.tone}>{status.label}</Pill>
                            </td>
                            <td className="whitespace-nowrap">{formatAgo(d.lastHeartbeatAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </TableWrap>
              )}
            </Section>

            <Section
              title="Invoices"
              action={
                company && invoices.length > 0 ? (
                  <Link className="link" href={`/invoices?company=${company.id}`}>
                    All for this company
                  </Link>
                ) : null
              }
              flush={invoices.length > 0}
            >
              {invoices.length === 0 ? (
                <p className="text-ink-3">{parent ? `None. ${parent.name} is billed for it.` : "None yet."}</p>
              ) : (
                <InvoiceTable rows={invoices} showCustomer={false} />
              )}
            </Section>
          </div>

          <div className="grid gap-4">
            <Section title="Details">
              <Facts
                items={[
                  { label: "State", value: <AccountStatus account={account} /> },
                  { label: "Company", value: company ? <CompanyLink company={company} /> : "Not linked yet" },
                  parent && {
                    label: "Part of",
                    value: (
                      <Link className="link" href={`/licences/${parent.id}`}>
                        {parent.name}
                      </Link>
                    ),
                  },
                  { label: "Type", value: account.accountType === "msp" ? "MSP" : parent ? "Customer of an MSP" : "Direct customer" },
                  { label: "Billing contact", value: account.billingContactName },
                  {
                    label: "Billing email",
                    value: account.billingEmail ? (
                      <a className="link" href={`mailto:${account.billingEmail}`}>
                        {account.billingEmail}
                      </a>
                    ) : null,
                  },
                  { label: "Region", value: account.region },
                  { label: "Since", value: account.externalCreatedAt ? formatDateShort(account.externalCreatedAt) : null },
                  { label: "Copied", value: formatAgo(account.syncedAt) },
                ]}
              />
              {company ? (
                <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
                  <LinkCompany account={account} suggestions={[]} label="Change company" />
                  <ConfirmButton
                    action={unlinkAccount.bind(null, id)}
                    title={`Take ${account.name} off ${company.name}?`}
                    description="Its licences and invoices no longer show on the company's page, and it stays without a company until somebody links it again."
                    confirmLabel="Unlink"
                    successMessage={`${account.name} unlinked`}
                    className="btn btn-sm btn-ghost pointer-coarse:h-10"
                  >
                    Unlink
                  </ConfirmButton>
                </div>
              ) : null}
            </Section>

            <Section title="Alerts">
              {alerts.length === 0 ? (
                <p className="text-ink-3">None.</p>
              ) : (
                <div className="grid gap-3">
                  {open.length === 0 ? <p className="text-ink-3">None are waiting for anybody.</p> : null}
                  {open.map((a) => (
                    <Alert key={a.id} alert={a} />
                  ))}
                  {alerts.length > open.length ? (
                    <details>
                      <summary className="link">{alerts.length - open.length} dealt with</summary>
                      <div className="mt-3 grid gap-3">
                        {alerts
                          .filter((a) => a.acknowledgedAt)
                          .map((a) => (
                            <Alert key={a.id} alert={a} />
                          ))}
                      </div>
                    </details>
                  ) : null}
                </div>
              )}
            </Section>
          </div>
        </div>
      </Page>
    </>
  );
}

function Alert({ alert }: { alert: LicenceAlert }) {
  const severity = SEVERITY[alert.severity];
  return (
    <div className="grid gap-0.5">
      <p className="flex items-center gap-2 text-[13px] text-ink-3">
        <Pill tone={alert.acknowledgedAt ? "neutral" : severity.tone}>{severity.label}</Pill>
        {formatAgo(alert.raisedAt)}
      </p>
      <p className="font-medium [overflow-wrap:anywhere]">{alert.title}</p>
      {alert.detail ? <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">{alert.detail}</p> : null}
    </div>
  );
}
