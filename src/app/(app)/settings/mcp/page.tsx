import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { CopyButton } from "@/components/settings/copy-button";
import { SettingsPage } from "@/components/settings/settings-page";
import { subjectHref } from "@/lib/crm/subjects";
import { db } from "@/lib/db";
import { activities } from "@/lib/db/schema";
import { formatAgo, formatDateShort } from "@/lib/format";
import { getBaseUrl, OAUTH_CONSTANTS, urls } from "@/lib/oauth/config";
import { getConnections } from "@/lib/oauth/connections";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { disconnect, setAssistantMaySend } from "./actions";

export const metadata: Metadata = { title: "AI access" };

const unusedDays = OAUTH_CONSTANTS.REFRESH_TTL_SECONDS / (24 * 60 * 60);

export default async function AiAccessPage() {
  const workspace = await requireCurrentWorkspace();
  const isOwner = workspace.role === "owner";
  const [baseUrl, { assistantMaySend }, connections, changes] = await Promise.all([
    getBaseUrl(),
    getWorkspaceSettings(workspace.id),
    getConnections(workspace.id, isOwner ? undefined : workspace.userId),
    db
      .select({
        id: activities.id,
        subject: activities.subject,
        subjectType: activities.subjectType,
        subjectId: activities.subjectId,
        occurredAt: activities.occurredAt,
      })
      .from(activities)
      .where(and(eq(activities.workspaceId, workspace.id), eq(activities.source, "mcp")))
      .orderBy(desc(activities.occurredAt))
      .limit(10),
  ]);
  const address = urls(baseUrl).resource;
  const command = `claude mcp add --transport http zarco-crm ${address}`;

  return (
    <SettingsPage tab="mcp">
      <Section
        title="Connect an assistant"
        description="Claude can read and update the CRM for you. It works as you, in this workspace."
      >
        <ol className="grid list-decimal gap-3 pl-5">
          <li>
            <p>In Claude, open Settings, Connectors, and add a custom connector with this address:</p>
            <CopyLine text={address} />
          </li>
          <li>
            <p>Claude brings you back here to sign in. Check where access goes, then allow it.</p>
          </li>
        </ol>
        <details className="mt-3">
          <summary className="link cursor-pointer text-[13.5px]">Using Claude Code instead?</summary>
          <p className="mt-2">Run this, then type /mcp to sign in:</p>
          <CopyLine text={command} />
        </details>
      </Section>

      <Section
        title="Sending"
        description="Text in an email or a note can try to give an assistant orders. With sending off, the worst it can do stays inside the CRM, where deletes can be looked up in History."
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2">
            <Pill tone={assistantMaySend ? "warn" : "ok"}>{assistantMaySend ? "On" : "Off"}</Pill>
            {assistantMaySend
              ? "Assistants can send email and quotes to customers."
              : "Assistants can write drafts, but not send them."}
          </p>
          {workspace.role === "member" ? (
            <p className="text-[13px] text-ink-3">An owner or admin can change this.</p>
          ) : assistantMaySend ? (
            <ConfirmButton
              key="off"
              action={setAssistantMaySend.bind(null, false)}
              title="Stop assistants sending?"
              description="They can still write drafts of quotes for you to send yourself."
              confirmLabel="Switch sending off"
              tone="primary"
              successMessage="Assistants can no longer send"
            >
              Switch sending off
            </ConfirmButton>
          ) : (
            <ConfirmButton
              key="on"
              action={setAssistantMaySend.bind(null, true)}
              title="Let assistants send?"
              description="Every assistant anybody here has connected will be able to send email and quotes to customers, from the mailbox of the person who connected it. Each one is asked to check with you first, but the CRM cannot make it. Everything sent is kept in History."
              confirmLabel="Let them send"
              successMessage="Assistants can now send"
            >
              Switch sending on
            </ConfirmButton>
          )}
        </div>
      </Section>

      <Section
        title={isOwner ? "Everybody’s connections" : "Your connections"}
        description={`A connection ends by itself after ${unusedDays} days without use, and when somebody changes their password or leaves.`}
        flush
      >
        {connections.length === 0 ? (
          <p className="px-4 pb-4 text-ink-3">Nothing is connected.</p>
        ) : (
          <ul>
            {connections.map((c) => {
              const isOwn = c.userId === workspace.userId;
              return (
                <li
                  key={`${c.userId}:${c.clientId}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-soft px-4 py-3"
                >
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="font-medium [overflow-wrap:anywhere]">{c.sentBackTo}</p>
                    <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
                      Calls itself &ldquo;{c.clientName}&rdquo;
                      {isOwner ? `. Connected by ${isOwn ? "you" : c.userName}` : ". Connected"} on{" "}
                      {formatDateShort(c.connectedAt)}, last used {formatAgo(c.lastUsedAt)}
                    </p>
                  </div>
                  <ConfirmButton
                    action={disconnect.bind(null, c.userId, c.clientId)}
                    className="btn btn-sm"
                    ariaLabel={`Disconnect ${c.clientName}, connected by ${isOwn ? "you" : c.userName}`}
                    title={`Disconnect “${c.clientName}”?`}
                    description={`It loses access straight away. ${isOwn ? "You" : c.userName} can connect it again by signing in.`}
                    confirmLabel="Disconnect"
                    successMessage="Disconnected"
                  >
                    Disconnect
                  </ConfirmButton>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section
        title="What assistants did lately"
        action={
          workspace.role === "member" ? null : (
            <Link href="/settings/history?via=mcp" className="link text-[13px]">
              Deletes and sends
            </Link>
          )
        }
        flush
      >
        {changes.length === 0 ? (
          <p className="px-4 pb-4 text-ink-3">Nothing yet. What an assistant adds or changes shows here.</p>
        ) : (
          <ul>
            {changes.map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-3 border-t border-line-soft px-4 py-2">
                {a.subjectType && a.subjectId ? (
                  <Link href={subjectHref({ type: a.subjectType, id: a.subjectId })} className="link min-w-0 truncate">
                    {a.subject ?? "Changed a record"}
                  </Link>
                ) : (
                  <span className="min-w-0 truncate">{a.subject ?? "Changed a record"}</span>
                )}
                <span className="shrink-0 text-[13px] text-ink-3">{formatAgo(a.occurredAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </SettingsPage>
  );
}

function CopyLine({ text }: { text: string }) {
  return (
    <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-sunken py-1.5 pr-1.5 pl-3">
      <code className="t-code min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</code>
      <CopyButton text={text} />
    </div>
  );
}
