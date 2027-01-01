import type { Metadata } from "next";

import { Section } from "@/components/kit/page";
import { CompaniesHouseCard } from "@/components/settings/integrations/companies-house-card";
import { LicensingCard } from "@/components/settings/integrations/licensing-card";
import { MicrosoftCard } from "@/components/settings/integrations/microsoft-card";
import { ResendCard } from "@/components/settings/integrations/resend-card";
import { SettingsPage } from "@/components/settings/settings-page";
import { requireUser } from "@/lib/auth";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "Connections" };

export default async function IntegrationsPage() {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();
  if (workspace.type === "demo") {
    return (
      <SettingsPage tab="integrations">
        <Section title="Connections">
          <p className="text-ink-3">
            The people in a demo workspace are made up, so nothing can be connected here and nothing is sent. Switch to your own
            workspace to connect your mailbox and other services.
          </p>
        </Section>
      </SettingsPage>
    );
  }
  const props = { workspaceId: workspace.id, userId: user.id, isAdmin: workspace.role !== "member" };

  return (
    <SettingsPage tab="integrations">
      {hasEncryptionKey() ? null : (
        <p role="alert" className="rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
          Nothing can be connected yet. Set <code className="t-code">APP_ENCRYPTION_KEY</code> on the server first:
          it is what keeps saved keys secret. See docs/SETUP.md.
        </p>
      )}
      <MicrosoftCard {...props} />
      <LicensingCard {...props} />
      <ResendCard {...props} />
      <CompaniesHouseCard {...props} />
    </SettingsPage>
  );
}
