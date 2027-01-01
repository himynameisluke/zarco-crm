import type { Metadata } from "next";
import { and, count, desc, eq } from "drizzle-orm";

import { SelectFilter } from "@/components/kit/list-filters";
import { Section } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { JobStatus } from "@/components/settings/history/job-status";
import { readableFields } from "@/components/settings/history/readable";
import { SettingsPage } from "@/components/settings/settings-page";
import { db } from "@/lib/db";
import { auditLog, authUsers } from "@/lib/db/schema";
import { formatDateTime } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail } from "@/lib/workspace/display-name";

export const metadata: Metadata = { title: "History" };
/** "Run now" waits for the job. */
export const maxDuration = 60;

const PAGE_SIZE = 25;
const VIA = [
  { value: "web", label: "By people" },
  { value: "mcp", label: "By assistants" },
  { value: "job", label: "By the CRM itself" },
] as const;

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspace = await requireCurrentWorkspace();
  if (workspace.role === "member") {
    return (
      <SettingsPage tab="history">
        <Section title="History">
          <p className="text-ink-3">Only owners and admins can see what was deleted, sent and changed about access.</p>
        </Section>
      </SettingsPage>
    );
  }

  const query = await searchParams;
  const page = parsePage(oneParam(query.page));
  const via = VIA.find((v) => v.value === oneParam(query.via))?.value;
  const where = and(eq(auditLog.workspaceId, workspace.id), via ? eq(auditLog.via, via) : undefined);
  const [entries, [{ total }]] = await Promise.all([
    db
      .select({
        id: auditLog.id,
        via: auditLog.via,
        clientName: auditLog.clientName,
        summary: auditLog.summary,
        before: auditLog.before,
        createdAt: auditLog.createdAt,
        actorId: auditLog.actorId,
        actorEmail: authUsers.email,
      })
      .from(auditLog)
      .leftJoin(authUsers, eq(authUsers.id, auditLog.actorId))
      .where(where)
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(auditLog).where(where),
  ]);

  return (
    <SettingsPage tab="history">
      {workspace.type === "real" ? <JobStatus /> : null}
      <Section
        title="History"
        description="What was deleted or sent, and every change to who has access."
        action={<SelectFilter param="via" label="Who" anyLabel="Everything" options={[...VIA]} />}
        flush
      >
        {entries.length === 0 ? (
          <p className="px-4 pb-4 text-ink-3">{total > 0 ? "There is nothing on this page." : "Nothing yet."}</p>
        ) : (
          <ul>
            {entries.map((entry) => {
              const person = entry.actorId ? displayNameFromEmail(entry.actorEmail) : null;
              const who =
                entry.via === "mcp"
                  ? `An assistant (${entry.clientName ?? "unnamed"}), for ${person ?? "somebody who has left"}`
                  : entry.via === "job"
                    ? "The CRM itself"
                    : (person ?? "Somebody who has left");
              const fields = entry.before ? readableFields(entry.before) : [];
              return (
                <li key={entry.id} className="border-t border-line-soft px-4 py-2.5">
                  <p className="[overflow-wrap:anywhere]">{entry.summary}</p>
                  <p className="text-[13px] text-ink-3 [overflow-wrap:anywhere]">
                    {who}, {formatDateTime(entry.createdAt)}
                  </p>
                  {fields.length > 0 ? (
                    <details className="mt-1">
                      <summary className="link cursor-pointer text-[13px]">What it was before</summary>
                      <dl className="mt-2 grid gap-x-4 gap-y-1 rounded-lg bg-sunken p-3 text-[13px] sm:grid-cols-[minmax(110px,auto)_1fr]">
                        {fields.map((f) => (
                          <div key={f.label} className="contents">
                            <dt className="text-ink-3">{f.label}</dt>
                            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{f.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {total > 0 ? (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          noun={total === 1 ? "entry" : "entries"}
          hrefFor={(n) => `/settings/history?${new URLSearchParams({ ...(via ? { via } : {}), page: String(n) })}`}
        />
      ) : null}
    </SettingsPage>
  );
}
