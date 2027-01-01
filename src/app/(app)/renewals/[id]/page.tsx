import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { DEAL_STAGE_LABELS } from "@/app/(app)/deals/schema";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Page, Section, TableWrap } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { Topbar } from "@/components/nav/topbar";
import { LapseButton, OverlapButton, RenewalDealButton, RenewButton } from "@/components/renewals/renewal-actions";
import { businessDateString, daysUntil } from "@/lib/dates/business";
import { formVersion } from "@/lib/forms";
import { formatDateShort, formatMoney } from "@/lib/format";
import { idParam, oneParam } from "@/lib/ids";
import { yearlyPence as licenceYearlyPence } from "@/lib/licensing/rules";
import { inDays, nextTerm, termLabel } from "@/lib/renewals/dates";
import { getContract } from "@/lib/renewals/queries";
import { LAPSE_AFTER_DAYS } from "@/lib/renewals/rules";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { setContractStatus } from "../actions";
import { contractStatus, PER_PERIOD, yearlyPence } from "../schema";

type Params = { params: Promise<{ id: string }>; searchParams: Promise<Partial<Record<"saved" | "renew", string | string[]>>> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const found = await getContract(workspace.id, idParam((await params).id));
  return { title: found?.contract.name ?? "Contract" };
}

export default async function ContractPage({ params, searchParams }: Params) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const { saved: savedParam, renew } = await searchParams;
  const saved = oneParam(savedParam);
  const [found, members, settings] = await Promise.all([
    getContract(workspace.id, id),
    getWorkspaceMembers(workspace.id),
    getWorkspaceSettings(workspace.id),
  ]);
  if (!found) notFound();
  const { contract, company, sourceDeal, renewalDeal, history, licence, otherLicences, running } = found;

  const days = daysUntil(contract.endDate);
  const active = contract.status === "active";
  const oneOff = contract.billingPeriod === "one_off";
  const ended = active && contract.endDate < businessDateString() && !contract.autoRenew;
  const status = contractStatus(contract);
  const yearly = yearlyPence(contract.valuePence, contract.billingPeriod);
  const canRenew = !oneOff && contract.status !== "renewed";
  const next = nextTerm({ start: contract.startDate, end: contract.endDate });
  const owner = members.find((m) => m.id === contract.ownerId);

  const starting = running ? ` from ${formatDateShort(contract.startDate)}` : "";

  return (
    <>
      <Topbar
        crumbs={[{ icon: RefreshCw, label: "Renewals", href: "/renewals" }, { label: contract.name }]}
        actions={
          <>
            <Link href={`/renewals/${id}/edit`} className="btn pointer-coarse:h-10">
              Edit
            </Link>
            {active && !oneOff && !renewalDeal ? <RenewalDealButton contract={contract} /> : null}
            {canRenew ? (
              <RenewButton
                contract={{ ...contract, version: formVersion(contract.updatedAt) }}
                next={next}
                deal={renewalDeal}
                startOpen={oneParam(renew) === "1"}
                className="btn btn-primary"
              />
            ) : null}
          </>
        }
      />
      <Page className="grid content-start gap-4">
        {saved ? (
          <p role="status" className="rounded-lg bg-ok-bg px-4 py-3 text-ok-text">
            {saved === "new" ? "Contract saved." : "Changes saved."}
            {active && !oneOff && days > 0
              ? ` ${owner ? owner.name : "Everyone"} will be told ${settings.renewalNoticeDays} days before it ends, and again at 30.`
              : ""}
          </p>
        ) : null}
        {ended ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
            <p>
              This ended {days === -1 ? "yesterday" : `${-days} days ago`} and no longer counts as recurring revenue.{" "}
              {renewalDeal?.stage === "won"
                ? "Its renewal deal is won, so renew it to start the new term."
                : renewalDeal && renewalDeal.stage !== "lost"
                  ? "Once the renewal deal is settled, renew it or let it lapse."
                  : `If nobody renews it, it lapses by itself ${LAPSE_AFTER_DAYS} days after you were told.`}
            </p>
            <LapseButton action={setContractStatus.bind(null, id, "active", "lapsed")} name={contract.name} className="btn btn-sm" />
          </div>
        ) : null}

        <StatStrip
          stats={[
            {
              label: active ? (contract.autoRenew ? "Renews by itself" : "Ends") : "Ended",
              value: formatDateShort(contract.endDate),
              hint: !active
                ? undefined
                : days < 0 && contract.autoRenew
                  ? "Will move on to its next term shortly"
                  : inDays(days),
              tone: ended ? "warn" : undefined,
            },
            {
              label: "Price",
              value: contract.valuePence ? formatMoney(contract.valuePence, contract.currency) : "Not set",
              hint: contract.valuePence ? (oneOff ? "One payment" : `${PER_PERIOD[contract.billingPeriod]}${starting}`) : undefined,
            },
            {
              label: "Over a year",
              value: oneOff ? "—" : formatMoney(yearly, contract.currency),
              hint: oneOff
                ? "One-off work does not recur"
                : running
                  ? `Until then it counts at ${formatMoney(yearlyPence(running.valuePence, running.billingPeriod), running.currency)}`
                  : undefined,
            },
          ]}
        />

        <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
          <div className="grid gap-4">
            {licence || otherLicences.length > 0 ? (
              <Section
                title="In the licensing portal"
                action={
                  licence ? (
                    <OverlapButton contractId={id} answer="separate">
                      Count them separately
                    </OverlapButton>
                  ) : (
                    <OverlapButton contractId={id} answer="same">
                      It is the same money
                    </OverlapButton>
                  )
                }
              >
                {licence ? (
                  <p className="text-ink-2">
                    {company?.name} also has the licence{" "}
                    <Link className="link" href={`/licences/${licence.accountId}`}>
                      {licence.plan}
                    </Link>{" "}
                    at {formatMoney(licenceYearlyPence(licence))} a year. {found.pairedByHand ? "Somebody said" : "It looks as if"}{" "}
                    that and this contract are the same money, so it is counted once, at the licence&apos;s price.
                  </p>
                ) : (
                  <p className="text-ink-2">
                    {company?.name} also has{" "}
                    {otherLicences.map((l, i) => (
                      <span key={l.id}>
                        {i > 0 ? " and " : ""}
                        <Link className="link" href={`/licences/${l.accountId}`}>
                          {l.plan}
                        </Link>{" "}
                        at {formatMoney(licenceYearlyPence(l))} a year
                      </span>
                    ))}
                    . That is added to this contract in recurring revenue.
                  </p>
                )}
              </Section>
            ) : null}
            {contract.notes ? (
              <Section title="Notes">
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{contract.notes}</p>
              </Section>
            ) : null}
            <Section title={running ? "Earlier terms" : "Past terms"} flush={history.length > 0}>
              {history.length === 0 ? (
                <p className="text-ink-3">This is its first term. Each renewal adds the one before it here.</p>
              ) : (
                <TableWrap>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Term</th>
                        <th className="text-right">Price</th>
                        <th>Renewed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h) => (
                        <tr key={h.renewedAt.toISOString()}>
                          <td>
                            {formatDateShort(h.startDate)} to {formatDateShort(h.endDate)}
                          </td>
                          <td className="t-num text-right">
                            {h.valuePence ? `${formatMoney(h.valuePence, h.currency)} ${PER_PERIOD[h.billingPeriod]}` : "—"}
                          </td>
                          <td>
                            {formatDateShort(h.renewedAt)}
                            {h.byItself ? <span className="text-ink-3">, by itself</span> : null}
                          </td>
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
                company && {
                  label: "Company",
                  value: (
                    <Link className="link" href={`/organizations/${company.id}`}>
                      {company.name}
                    </Link>
                  ),
                },
                running && {
                  label: "Running now",
                  value: `${formatDateShort(running.startDate)} to ${formatDateShort(running.endDate)}${
                    running.valuePence ? `, ${formatMoney(running.valuePence, running.currency)} ${PER_PERIOD[running.billingPeriod]}` : ""
                  }`,
                },
                {
                  label: running ? "Next term" : "Term",
                  value: `${formatDateShort(contract.startDate)} to ${formatDateShort(contract.endDate)}`,
                },
                { label: "Length", value: termLabel(contract.startDate, contract.endDate) },
                { label: "Owner", value: owner?.name ?? "Nobody" },
                sourceDeal && {
                  label: "Came from",
                  value: (
                    <Link className="link" href={`/deals/${sourceDeal.id}`}>
                      {sourceDeal.name}
                    </Link>
                  ),
                },
                renewalDeal && {
                  label: "Renewal deal",
                  value: (
                    <>
                      <Link className="link" href={`/deals/${renewalDeal.id}`}>
                        {renewalDeal.name}
                      </Link>{" "}
                      ({DEAL_STAGE_LABELS[renewalDeal.stage]})
                    </>
                  ),
                },
              ]}
            />
            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
              {active && !ended && !oneOff ? (
                <LapseButton action={setContractStatus.bind(null, id, "active", "lapsed")} name={contract.name} className="btn btn-sm" />
              ) : null}
              {!active ? (
                <ConfirmButton
                  action={setContractStatus.bind(null, id, contract.status, "active")}
                  title={`Make ${contract.name} active again?`}
                  description={`It keeps its dates, ${formatDateShort(contract.startDate)} to ${formatDateShort(contract.endDate)}. To start a new term, renew it instead.`}
                  confirmLabel="Make active"
                  tone="primary"
                  className="btn btn-sm pointer-coarse:h-10"
                >
                  Make active again
                </ConfirmButton>
              ) : null}
            </div>
          </Section>
        </div>
      </Page>
    </>
  );
}
