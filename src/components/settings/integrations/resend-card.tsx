import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill, type Tone } from "@/components/kit/pill";
import { ActionButton } from "@/components/marketing/action-button";
import { ResendForm } from "@/components/marketing/resend-form";
import { CopyButton } from "@/components/settings/copy-button";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { checkDomains, removeResend, sendResendTest, setUpWebhook } from "@/lib/marketing/resend-actions";
import { domainOf, getResendConnection, maySendFrom, webhookUrl, type ResendConnection } from "@/lib/marketing/resend-settings";

import type { IntegrationCardProps } from "./types";

/** Bulk email for campaigns. */
export async function ResendCard({ workspaceId, isAdmin }: IntegrationCardProps) {
  const connection = await getResendConnection(workspaceId);
  const status = statusOf(connection);
  const address = webhookUrl(workspaceId);

  return (
    <Section
      title="Resend"
      description="Sends campaigns to your lists, and reports what was delivered and what bounced. Your own mailbox is for one person at a time: Microsoft blocks mailboxes that send in bulk."
      action={<Pill tone={status.tone}>{status.label}</Pill>}
    >
      <div className="grid gap-5 pt-1">
        {connection?.lastError ? (
          <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
            {connection.lastError}
          </p>
        ) : null}
        {connection ? (
          <div className="grid gap-3">
            <Facts
              items={[
                { label: "Sends from", value: [connection.fromName, connection.fromEmail].filter(Boolean).join(" · ") },
                { label: "Domain", value: <DomainStatus connection={connection} /> },
                {
                  label: "Reports",
                  value: connection.hasWebhook
                    ? "Deliveries, bounces and complaints come back here"
                    : "Not set up, so you cannot see what was delivered",
                },
              ]}
            />
            {isAdmin ? (
              <div className="flex flex-wrap gap-2">
                <ActionButton action={sendResendTest}>Send a test to yourself</ActionButton>
                <ActionButton action={checkDomains}>Check the domain again</ActionButton>
                {connection.hasWebhook ? null : <ActionButton action={setUpWebhook}>Set up reports</ActionButton>}
                <ConfirmButton
                  action={removeResend}
                  title="Remove Resend?"
                  description="The saved key is deleted. Campaigns that are going out stop and wait, and none can be sent until Resend is connected again. Past reports stay."
                  confirmLabel="Remove Resend"
                  successMessage="Resend removed"
                  className="btn btn-ghost"
                >
                  Remove
                </ConfirmButton>
              </div>
            ) : null}
          </div>
        ) : null}
        {isAdmin && hasEncryptionKey() ? (
          <>
            <ResendForm key={connection ? "saved" : "new"} connection={connection} />
            {connection ? (
              <div className="grid gap-1.5 border-t border-line pt-4">
                <label htmlFor="resend-webhook" className="text-[13px] font-semibold text-ink-2">
                  Webhook address
                </label>
                <div className="flex items-center gap-2">
                  <input id="resend-webhook" className="input t-code" readOnly value={address} />
                  <CopyButton text={address} />
                </div>
                <p className="text-[12.5px] text-ink-3">
                  Set up reports does this for you. To do it by hand, add this address under Webhooks in Resend, with the
                  events sent, delivered, bounced, complained, failed and suppressed, and paste its signing secret above.
                </p>
              </div>
            ) : null}
          </>
        ) : null}
        {!connection && !isAdmin ? <p className="text-[13.5px] text-ink-3">An owner or admin can connect it.</p> : null}
      </div>
    </Section>
  );
}

function statusOf(connection: ResendConnection | null): { label: string; tone: Tone } {
  if (!connection) return { label: "Not connected", tone: "neutral" };
  if (connection.lastError) return { label: "Not working", tone: "crit" };
  if (!maySendFrom(connection.fromEmail, connection)) return { label: "Domain not verified", tone: "warn" };
  return { label: "Connected", tone: "ok" };
}

function DomainStatus({ connection }: { connection: ResendConnection }) {
  const domain = domainOf(connection.fromEmail);
  if (connection.domains === null) {
    return `${domain}. This key may only send, so Resend will not say whether it is verified`;
  }
  return connection.domains.includes(domain)
    ? `${domain} is verified`
    : `${domain} is not verified. Add the DNS records Resend shows for it, then check again`;
}
