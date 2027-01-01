import { and, count, eq, isNull } from "drizzle-orm";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { ConnectionForm } from "@/components/licensing/connection-form";
import { SyncButton } from "@/components/licensing/sync-button";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { invoices, licenceAccounts } from "@/lib/db/schema";
import { formatAgo, formatDateTime } from "@/lib/format";
import { getIntegration } from "@/lib/integrations/store";
import { acceptMissingRecords, removeLicensingConnection } from "@/lib/licensing/actions";
import { readSyncState } from "@/lib/licensing/sync-state";

import type { IntegrationCardProps } from "./types";

/** The Zarco licensing portal: licences, usage and invoices. */
export async function LicensingCard({ workspaceId, isAdmin }: IntegrationCardProps) {
  const integration = await getIntegration(workspaceId, "licensing");
  const connected = Boolean(integration?.hasSecret);
  const failing = connected && integration?.status === "error";

  return (
    <Section
      title="Licensing portal"
      description="Licences, usage, alerts and invoices for every customer, copied every 15 minutes. The CRM only reads from the portal and never changes anything in it."
      action={
        <Pill tone={failing ? "crit" : connected ? "ok" : "neutral"}>
          {failing ? "Not syncing" : connected ? "Connected" : "Not connected"}
        </Pill>
      }
    >
      <div className="grid gap-4 pt-1">
        {connected && integration ? (
          <Connected workspaceId={workspaceId} isAdmin={isAdmin} integration={integration} />
        ) : null}
        {isAdmin && hasEncryptionKey() ? (
          <div className="flex flex-wrap items-start gap-2">
            {connected ? <SyncButton className="btn btn-sm" /> : null}
            <ConnectionForm
              // A new address or key starts with the form closed again.
              key={`${integration?.config.url}:${connected}`}
              url={integration?.config.url}
              hasKey={connected}
            />
            {connected ? (
              <ConfirmButton
                action={removeLicensingConnection}
                title="Remove the licensing portal?"
                description="The saved key and the CRM's copies of the accounts, alerts and invoices are deleted, along with which company each account was linked to. Companies, deals and timelines stay, and nothing changes in the portal. You can connect it again later."
                confirmLabel="Remove connection"
                successMessage="Licensing portal removed"
                className="btn btn-sm btn-ghost pointer-coarse:h-10"
              >
                Remove
              </ConfirmButton>
            ) : null}
          </div>
        ) : null}
        {!connected && !isAdmin ? (
          <p className="text-[13.5px] text-ink-3">An owner or admin can connect it.</p>
        ) : null}
      </div>
    </Section>
  );
}

async function Connected({
  workspaceId,
  isAdmin,
  integration,
}: {
  workspaceId: string;
  isAdmin: boolean;
  integration: NonNullable<Awaited<ReturnType<typeof getIntegration>>>;
}) {
  const state = readSyncState(integration.syncState);
  const [[accounts], [bills]] = await Promise.all([
    db
      .select({ n: count() })
      .from(licenceAccounts)
      .where(and(eq(licenceAccounts.workspaceId, workspaceId), isNull(licenceAccounts.removedAt))),
    db
      .select({ n: count() })
      .from(invoices)
      .where(and(eq(invoices.workspaceId, workspaceId), eq(invoices.source, "licensing"))),
  ]);
  const held = [
    state.held.accounts > 0 && `${state.held.accounts} account${state.held.accounts === 1 ? "" : "s"}`,
    state.held.invoices > 0 && `${state.held.invoices} unpaid invoice${state.held.invoices === 1 ? "" : "s"}`,
  ].filter(Boolean);

  return (
    <>
      <Facts
        items={[
          { label: "Address", value: <span className="t-code">{integration.config.url}</span> },
          { label: "Key", value: "Saved, and never shown again" },
          {
            label: "Last sync",
            value: integration.lastSyncedAt
              ? `${formatAgo(integration.lastSyncedAt)} (${formatDateTime(integration.lastSyncedAt)})`
              : "Not yet",
          },
          { label: "Copied", value: `${counted(accounts.n, "account")} and ${counted(bills.n, "invoice")}` },
        ]}
      />
      {integration.lastError ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
          {integration.lastError}
          {state.failingSince ? ` Not working since ${formatDateTime(state.failingSince)}.` : ""} What was copied before is
          still here.
        </p>
      ) : null}
      {held.length > 0 ? (
        <div className="grid gap-2 rounded-md bg-warn-bg px-3 py-2.5 text-warn-text">
          <p>
            The portal&apos;s last answer left out {held.join(" and ")} that the CRM knows about. That is more than is
            likely, so nothing was marked as gone. Check the portal before you accept it.
          </p>
          {isAdmin ? (
            <ConfirmButton
              action={acceptMissingRecords}
              title="Accept that they have gone?"
              description={`The ${held.join(" and ")} the portal no longer returns will be marked as gone. Invoices that were not paid will be marked void.`}
              confirmLabel="Mark as gone"
              className="btn btn-sm justify-self-start pointer-coarse:h-10"
            >
              They really have gone
            </ConfirmButton>
          ) : null}
        </div>
      ) : null}
      {state.problems.length > 0 ? (
        <details className="rounded-md bg-warn-bg px-3 py-2.5 text-warn-text">
          <summary className="font-medium">
            {state.problems.length === 1 ? "1 thing" : `${state.problems.length} things`} in the last answer could not be
            read
          </summary>
          <ul className="mt-2 grid list-disc gap-1 pl-5">
            {state.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

const counted = (n: number, noun: string) => `${n.toLocaleString("en-GB")} ${noun}${n === 1 ? "" : "s"}`;
