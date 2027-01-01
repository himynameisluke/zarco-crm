import { and, count, eq } from "drizzle-orm";

import { SyncWatcher } from "@/components/inbox/sync-watcher";
import { Facts } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill, type Tone } from "@/components/kit/pill";
import { hasEncryptionKey } from "@/lib/crypto/secrets";
import { db } from "@/lib/db";
import { emailMessages } from "@/lib/db/schema";
import { listMailboxes, syncStamp, type MailboxSummary } from "@/lib/email/mailboxes";
import { getMyMailbox, type MyMailbox } from "@/lib/email/transports/mailbox";
import { formatAgo } from "@/lib/format";
import { getIntegration } from "@/lib/integrations/store";
import { GRAPH_PERMISSIONS, redirectUri } from "@/lib/microsoft/config";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { ConnectResult } from "./microsoft-connect-result";
import { CalendarSwitch, DisconnectButton, PauseButton, SignatureForm, SyncNowButton } from "./microsoft-mailbox-controls";
import { MicrosoftAppForm } from "./microsoft-app-form";
import { PrivateAddresses } from "./private-addresses";
import type { IntegrationCardProps } from "./types";

const STATUS: Record<MailboxSummary["status"], { label: string; tone: Tone }> = {
  active: { label: "Connected", tone: "ok" },
  paused: { label: "Paused", tone: "neutral" },
  needs_reconnect: { label: "Needs reconnecting", tone: "crit" },
  disconnected: { label: "Not connected", tone: "neutral" },
};

/** Outlook mail and calendar. Each person connects their own mailbox. */
export async function MicrosoftCard({ workspaceId, userId, isAdmin }: IntegrationCardProps) {
  const [integration, mailbox, all, members] = await Promise.all([
    getIntegration(workspaceId, "microsoft"),
    getMyMailbox(workspaceId, userId),
    listMailboxes(workspaceId),
    getWorkspaceMembers(workspaceId),
  ]);
  const isSetUp = Boolean(integration?.hasSecret);
  const others = all.filter((b) => b.userId !== userId);
  const status = STATUS[mailbox?.status ?? "disconnected"];

  return (
    <Section
      title="Email and calendar"
      description="Connect your Microsoft 365 mailbox to send email from the CRM, see every conversation beside the customer it is with, and know when an email has been opened."
      action={<Pill tone={status.tone}>{status.label}</Pill>}
    >
      <div className="grid gap-5 pt-1">
        <ConnectResult />
        {mailbox ? (
          <Connected workspaceId={workspaceId} mailbox={mailbox} isSetUp={isSetUp} />
        ) : isSetUp ? (
          <div className="grid justify-items-start gap-3">
            <p className="text-ink-2">You sign in with Microsoft, and the CRM looks through the last 90 days.</p>
            <ul className="grid list-disc gap-1.5 pl-5 text-ink-2">
              <li>
                <strong>The whole team can read</strong> every email it keeps, which is your email with people and companies in
                the CRM: in the inbox under Everyone&apos;s, on the customer&apos;s page, in search and through AI assistants.
                They see your meetings with them too.
              </li>
              <li>
                <strong>Only you see</strong> who else you write to. They are suggested to you as contacts, by name, address and
                last subject. Nothing else of that email is kept.
              </li>
              <li>
                <strong>Nobody sees</strong> email between colleagues, or with anybody you keep private. You can list those here
                once you are connected, which also takes out what came in before.
              </li>
            </ul>
            {/* A plain link: it leaves the CRM for Microsoft's sign-in page. */}
            <a href="/api/mailbox/connect" className="btn btn-primary">
              Connect your mailbox
            </a>
          </div>
        ) : isAdmin ? null : (
          <p className="text-ink-3">An owner or admin has to set up Microsoft 365 first. Then you can connect yours here.</p>
        )}

        {others.length > 0 ? (
          <div className="grid gap-2 border-t border-line pt-4">
            <h3 className="text-[13.5px] font-semibold">Colleagues</h3>
            <ul className="grid gap-2">
              {others.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-medium">{members.find((m) => m.id === b.userId)?.name ?? "Left the team"}</span>{" "}
                    <span className="text-ink-3">{b.email}</span>
                  </span>
                  <Pill tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Pill>
                  <span className="text-[13px] text-ink-3">Checked {formatAgo(b.lastSyncedAt)}</span>
                  {isAdmin ? <DisconnectButton mailboxId={b.id} email={b.email} isOwn={false} /> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {isAdmin && hasEncryptionKey() ? (
          <div className="grid gap-3 border-t border-line pt-4">
            <h3 className="text-[13.5px] font-semibold">Microsoft 365 app</h3>
            {integration?.lastError ? (
              <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
                {integration.lastError}
              </p>
            ) : null}
            <MicrosoftAppForm
              key={`${integration?.updatedAt.toISOString()}`}
              tenantId={integration?.config.tenantId ?? ""}
              clientId={integration?.config.clientId ?? ""}
              isSetUp={isSetUp}
              connected={all.length}
              redirectUri={redirectUri()}
              permissions={GRAPH_PERMISSIONS}
            />
          </div>
        ) : null}
      </div>
    </Section>
  );
}

async function Connected({
  workspaceId,
  mailbox,
  isSetUp,
}: {
  workspaceId: string;
  mailbox: MyMailbox;
  isSetUp: boolean;
}) {
  const [[messages], stamp] = await Promise.all([
    db
      .select({ n: count() })
      .from(emailMessages)
      .where(and(eq(emailMessages.workspaceId, workspaceId), eq(emailMessages.mailboxId, mailbox.id))),
    syncStamp(workspaceId),
  ]);
  const isFirst = mailbox.status === "active" && !mailbox.lastSyncedAt && !mailbox.lastError;
  const isBroken = mailbox.status === "needs_reconnect";
  return (
    <div className="grid gap-4">
      {isFirst ? <SyncWatcher stamp={stamp} forMs={10 * 60_000} /> : null}
      <Facts
        items={[
          { label: "Mailbox", value: mailbox.email },
          {
            label: "Last checked",
            value: isFirst ? "Looking through the last 90 days. You can leave this page." : formatAgo(mailbox.lastSyncedAt),
          },
          {
            label: "In the CRM",
            value: `${messages.n.toLocaleString("en-GB")} ${messages.n === 1 ? "email" : "emails"}, which the whole team can read`,
          },
        ]}
      />
      {mailbox.lastError ? (
        <p role="alert" className="rounded-md bg-crit-bg px-3 py-2 text-crit-text">
          {isBroken ? "Microsoft needs you to sign in again. Until you do, no new email comes in." : mailbox.lastError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {isBroken && isSetUp ? (
          <a href="/api/mailbox/connect" className="btn btn-primary">
            Reconnect
          </a>
        ) : null}
        {mailbox.status === "active" ? <SyncNowButton /> : null}
        {isBroken ? null : <PauseButton paused={mailbox.status === "paused"} />}
        <DisconnectButton mailboxId={mailbox.id} email={mailbox.email} isOwn />
      </div>
      <CalendarSwitch on={mailbox.syncCalendar} />
      <PrivateAddresses entries={mailbox.privateAddresses} />
      <SignatureForm signature={mailbox.signatureHtml ?? ""} />
    </div>
  );
}
