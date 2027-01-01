import { CompaniesHouseKeyForm } from "@/components/enrichment/companies-house-key-form";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { removeCompaniesHouseKey } from "@/lib/enrichment/settings-actions";
import { formatAgo } from "@/lib/format";
import { getIntegration } from "@/lib/integrations/store";

import type { IntegrationCardProps } from "./types";

/** UK company registration details. */
export async function CompaniesHouseCard({ workspaceId, isAdmin }: IntegrationCardProps) {
  const integration = await getIntegration(workspaceId, "companies_house");
  const connected = Boolean(integration?.hasSecret);
  const failing = connected && integration?.status === "error";

  return (
    <Section
      title="Companies House"
      description="Official name, number, address, officers and filing dates for UK companies, and a search when you add a new one. Free, with a key."
      action={
        <Pill tone={failing ? "crit" : connected ? "ok" : "neutral"}>
          {failing ? "Not working" : connected ? "Connected" : "Not connected"}
        </Pill>
      }
    >
      <div className="grid gap-4 pt-1">
        {connected ? (
          <Facts
            items={[
              { label: "Key", value: "Saved, and never shown again" },
              { label: "Last used", value: integration?.lastSyncedAt ? formatAgo(integration.lastSyncedAt) : "Not yet" },
            ]}
          />
        ) : null}
        {integration?.lastError ? (
          <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
            {integration.lastError}
          </p>
        ) : null}
        {isAdmin && hasEncryptionKey() ? (
          <div className="flex flex-wrap items-start gap-2">
            <CompaniesHouseKeyForm key={String(connected)} hasKey={connected} />
            {connected ? (
              <ConfirmButton
                action={removeCompaniesHouseKey}
                title="Remove Companies House?"
                description="The saved key is deleted. What was already found stays on your companies, and nothing new is looked up there until somebody enters a key again."
                confirmLabel="Remove connection"
                successMessage="Companies House removed"
                className="btn btn-sm btn-ghost pointer-coarse:h-10"
              >
                Remove
              </ConfirmButton>
            ) : null}
          </div>
        ) : null}
        {!connected && !isAdmin ? <p className="text-[13.5px] text-ink-3">An owner or admin can connect it.</p> : null}
      </div>
    </Section>
  );
}
