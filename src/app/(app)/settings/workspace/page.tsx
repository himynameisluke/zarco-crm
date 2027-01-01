import type { Metadata } from "next";
import { eq } from "drizzle-orm";

import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { SettingsPage } from "@/components/settings/settings-page";
import { db } from "@/lib/db";
import { workspaces } from "@/lib/db/schema";
import { formVersion } from "@/lib/forms";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { parseWorkspaceSettings } from "@/lib/workspace/settings";

import { CompanyForm } from "./company-form";

export const metadata: Metadata = { title: "Company details" };

export default async function CompanyDetailsPage() {
  const workspace = await requireCurrentWorkspace();
  const [row] = await db
    .select({ name: workspaces.name, settings: workspaces.settings, updatedAt: workspaces.updatedAt })
    .from(workspaces)
    .where(eq(workspaces.id, workspace.id));
  const settings = parseWorkspaceSettings(row.settings);

  if (workspace.role !== "member") {
    const version = formVersion(row.updatedAt);
    return (
      <SettingsPage tab="workspace">
        {/* A new version means new values: start the form again from them. */}
        <CompanyForm key={version} name={row.name} settings={settings} version={version} />
      </SettingsPage>
    );
  }

  return (
    <SettingsPage tab="workspace">
      <Section title={row.name} description="Only an owner or admin can change these.">
        <Facts
          items={[
            { label: "Legal name", value: settings.legalName },
            { label: "Company number", value: settings.companyNumber },
            { label: "VAT number", value: settings.vatNumber },
            {
              label: "Registered address",
              value: settings.registeredAddress ? <span className="whitespace-pre-line">{settings.registeredAddress}</span> : null,
            },
            { label: "Website", value: settings.website },
            { label: "Quotes are valid for", value: `${settings.quoteValidDays} days` },
            { label: "VAT on quotes", value: `${settings.defaultTaxPercent}%` },
            {
              label: "Terms on quotes",
              value: settings.quoteTerms ? <span className="whitespace-pre-line">{settings.quoteTerms}</span> : null,
            },
            { label: "Deals go cold after", value: `${settings.staleDealDays} days` },
            { label: "Renewals show", value: `${settings.renewalNoticeDays} days ahead` },
          ]}
        />
      </Section>
    </SettingsPage>
  );
}
