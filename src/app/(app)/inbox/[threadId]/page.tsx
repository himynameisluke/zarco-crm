import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown, ChevronUp, Trash2 } from "lucide-react";

import { KeepPrivateButton } from "@/components/email/keep-private-dialog";
import { SendResults } from "@/components/email/send-results";
import { ArchiveButton, LinkRow, MakeTaskButton, MarkRead, MarkUnreadButton } from "@/components/inbox/conversation-tools";
import { MessageCard, type ShownMessage } from "@/components/inbox/message-card";
import { ConversationKeys, ReplyArea, ReplyProvider, TopReplyButton } from "@/components/inbox/reply-area";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import type { EmailAddress } from "@/lib/db/schema";
import { cleanAddress } from "@/lib/email/addresses";
import { filterQuery, readFilters } from "@/lib/email/filters";
import { getThread, neighbours } from "@/lib/email/inbox";
import { outsiders } from "@/lib/email/matching";
import { readableMessage } from "@/lib/email/message-view";
import { privateChoices } from "@/lib/email/private";
import { loadUs } from "@/lib/email/threads";
import { getMyMailbox } from "@/lib/email/transports/mailbox";
import { formatDateTime, formatRelative } from "@/lib/format";
import { idParam, oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

import { removeFromCrm } from "../actions";

export const metadata: Metadata = { title: "Conversation" };

type Props = {
  params: Promise<{ threadId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ConversationPage({ params, searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const threadId = idParam((await params).threadId);
  const query = await searchParams;
  const [thread, mailbox, members] = await Promise.all([
    getThread(workspace.id, threadId),
    getMyMailbox(workspace.id, workspace.userId),
    getWorkspaceMembers(workspace.id),
  ]);
  if (!thread || thread.messages.length === 0) notFound();

  const filters = readFilters(
    Object.fromEntries(Object.entries(query).map(([key, value]) => [key, oneParam(value)])),
    Boolean(mailbox),
  );
  const { newer, older } = await neighbours(workspace.id, workspace.userId, filters, thread);
  const here = filterQuery(filters);
  const listHref = `/inbox${here}`;
  const hrefOf = (id: string | null) => (id ? `/inbox/${id}${here}` : null);

  const isMine = thread.mailboxUserId === workspace.userId;
  const people = isMine ? await outsidersOn(workspace.id, thread.messages) : [];
  const owner = members.find((m) => m.id === thread.mailboxUserId)?.name ?? "a former colleague";
  const subject = thread.subject || "(no subject)";
  const last = thread.messages[thread.messages.length - 1];
  const firstUnread = thread.messages.findIndex((m) => !m.isRead && m.direction === "in");
  const names = (people: EmailAddress[]) =>
    people.map((p) => (mailbox && cleanAddress(p.email) === cleanAddress(mailbox.email) ? "you" : p.name || p.email)).join(", ");

  const shown = thread.messages.map((m, i): { message: ShownMessage; open: boolean; sendId?: string } => ({
    message: {
      id: m.id,
      from: m.fromName || m.fromEmail,
      fromEmail: m.fromEmail,
      to: names(m.toRecipients) || "nobody",
      cc: names(m.ccRecipients),
      sentAt: formatDateTime(m.sentAt),
      sentAgo: formatRelative(m.sentAt),
      snippet: m.snippet ?? "",
      isRead: m.isRead,
      hasAttachments: m.hasAttachments,
      content: readableMessage(m),
    },
    open: m.id === last.id || (firstUnread !== -1 && i >= firstUnread),
    sendId: thread.sends.find((s) => s.internetMessageId !== null && s.internetMessageId === m.internetMessageId)?.id,
  }));

  return (
    <ReplyProvider key={threadId} lastMessageId={last.id}>
      <Topbar
        crumbs={[{ label: "Inbox", href: listHref }, { label: subject }]}
        actions={
          <>
            <span className="hidden sm:flex">
              <StepLink href={hrefOf(newer)} label="Newer conversation" icon={ChevronUp} />
              <StepLink href={hrefOf(older)} label="Older conversation" icon={ChevronDown} />
            </span>
            {isMine ? (
              <ArchiveButton threadId={threadId} archived={Boolean(thread.archivedAt)} nextHref={hrefOf(older) ?? listHref} />
            ) : null}
            <TopReplyButton />
          </>
        }
      />
      <Page>
        {isMine && thread.isUnread ? <MarkRead threadId={threadId} /> : null}
        {/* The top bar has no room for a whole subject on a phone, nor for the way back. */}
        <div className="mb-4 sm:hidden">
          <Link href={listHref} className="link inline-flex min-h-10 items-center gap-1.5">
            <ArrowLeft size={16} aria-hidden />
            Inbox
          </Link>
          <p className="text-[17px] font-semibold [overflow-wrap:anywhere]">{subject}</p>
        </div>
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="grid min-w-0 grid-cols-1 gap-3">
            {shown.map(({ message, open, sendId }) => {
              const send = thread.sends.find((s) => s.id === sendId);
              return (
                <MessageCard
                  key={message.id}
                  message={message}
                  startOpen={open}
                  results={send ? <SendResults send={send} className="sm:grid-cols-2" /> : undefined}
                />
              );
            })}
            <ReplyArea threadId={threadId} dealId={thread.dealId} />
            <ConversationKeys
              threadId={threadId}
              archived={isMine ? Boolean(thread.archivedAt) : null}
              listHref={listHref}
              newerHref={hrefOf(newer)}
              olderHref={hrefOf(older)}
            />
          </div>

          <aside className="grid gap-4">
            <Section title="Filed under">
              <LinkRow
                key={`contact-${thread.contactId}`}
                threadId={threadId}
                kind="contact"
                label="Contact"
                current={
                  thread.contactId
                    ? {
                        id: thread.contactId,
                        label: thread.who,
                        sublabel: thread.contactEmail ?? undefined,
                        href: `/contacts/${thread.contactId}`,
                      }
                    : null
                }
              />
              <LinkRow
                key={`company-${thread.organizationId}`}
                threadId={threadId}
                kind="organization"
                label="Company"
                current={
                  thread.organizationId && thread.organizationName
                    ? { id: thread.organizationId, label: thread.organizationName, href: `/organizations/${thread.organizationId}` }
                    : null
                }
              />
              <LinkRow
                key={`deal-${thread.dealId}`}
                threadId={threadId}
                kind="deal"
                label="Deal"
                current={
                  thread.dealId && thread.dealName
                    ? { id: thread.dealId, label: thread.dealName, href: `/deals/${thread.dealId}` }
                    : null
                }
              />
            </Section>
            <Section title="Do something with it">
              <div className="flex flex-wrap gap-2">
                <MakeTaskButton
                  threadId={threadId}
                  title={thread.lastDirection === "in" ? `Reply to ${thread.who}: ${subject}`.slice(0, 200) : `Chase ${thread.who}: ${subject}`.slice(0, 200)}
                  members={members.map(({ id, name }) => ({ id, name }))}
                  me={workspace.userId}
                />
                {thread.messages.some((m) => m.direction === "in") ? <MarkUnreadButton threadId={threadId} listHref={listHref} /> : null}
                {people.length > 0 ? <KeepPrivateButton choices={people} nextHref={listHref} /> : null}
                <ConfirmButton
                  action={removeFromCrm.bind(null, threadId, listHref)}
                  title="Remove this conversation from the CRM?"
                  description={
                    <>
                      {thread.messages.length === 1 ? "The email" : `All ${thread.messages.length} emails`} and what they added to
                      timelines will go, for everyone. Later emails in this conversation will stay out as well. Nothing changes in
                      Outlook. This cannot be undone.
                    </>
                  }
                  confirmLabel="Remove conversation"
                >
                  <Trash2 size={15} aria-hidden />
                  Remove from the CRM
                </ConfirmButton>
              </div>
              {isMine ? null : <p className="mt-3 text-[13px] text-ink-3">This is from {owner}&apos;s mailbox. A reply goes from yours.</p>}
            </Section>
          </aside>
        </div>
      </Page>
    </ReplyProvider>
  );
}

/** Everybody from outside on a conversation, and then their domains, for its owner to keep private. */
async function outsidersOn(workspaceId: string, messages: NonNullable<Awaited<ReturnType<typeof getThread>>>["messages"]) {
  const us = await loadUs(workspaceId);
  const found = messages.flatMap((m) =>
    outsiders({ from: { email: m.fromEmail, name: m.fromName }, to: m.toRecipients, cc: m.ccRecipients }, us).map((p) => p.email),
  );
  const choices = found.flatMap(privateChoices);
  return [...new Set(choices.filter((c) => c.includes("@"))), ...new Set(choices.filter((c) => !c.includes("@")))];
}

function StepLink({ href, label, icon: Icon }: { href: string | null; label: string; icon: typeof ChevronUp }) {
  if (!href) {
    return (
      <span className="btn btn-ghost btn-icon" aria-disabled="true">
        <Icon size={18} aria-label={`${label}: there is none`} />
      </span>
    );
  }
  return (
    <Link href={href} className="btn btn-ghost btn-icon" aria-label={label} title={label}>
      <Icon size={18} />
    </Link>
  );
}
