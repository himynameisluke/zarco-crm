import type { Metadata } from "next";
import Link from "next/link";
import { Copy, LayoutTemplate, Plus, Send, Trash2 } from "lucide-react";

import { campaignTabs } from "@/components/campaigns/campaign-tabs";
import { EmptyState } from "@/components/empty-state";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { SearchFilter } from "@/components/kit/list-filters";
import { Page } from "@/components/kit/page";
import { Pagination, parsePage } from "@/components/kit/pagination";
import { ActionButton } from "@/components/marketing/action-button";
import { Topbar } from "@/components/nav/topbar";
import { htmlToText, snippetOf } from "@/lib/email/sanitize";
import { formatAgo } from "@/lib/format";
import { oneParam } from "@/lib/ids";
import { listTemplates } from "@/lib/marketing/templates";
import { withQuery } from "@/lib/marketing/url";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { deleteTemplate, duplicateTemplate } from "./actions";

export const metadata: Metadata = { title: "Email templates" };

const PAGE_SIZE = 24;

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function TemplatesPage({ searchParams }: Props) {
  const workspace = await requireCurrentWorkspace();
  const params = await searchParams;
  const q = oneParam(params.q)?.trim() ?? "";
  const page = parsePage(params.page);
  const { templates, total } = await listTemplates(workspace.id, {
    query: q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
  });
  const add = (
    <Link href="/campaigns/templates/new" className="btn btn-primary">
      <Plus size={15} aria-hidden />
      New template
    </Link>
  );

  return (
    <>
      <Topbar
        crumbs={[{ label: "Campaigns" }]}
        tabs={campaignTabs("templates")}
        actions={total > 0 || q ? add : null}
      />
      <Page>
        {total === 0 && !q ? (
          <div className="card">
            <EmptyState
              icon={LayoutTemplate}
              title="No templates yet"
              description="Write an email once and start campaigns, sequences and everyday email from it."
              action={add}
            />
          </div>
        ) : (
          <>
            <div className="mb-3">
              <SearchFilter placeholder="Search templates" />
            </div>
            {templates.length === 0 ? (
              <div className="card">
                <EmptyState icon={LayoutTemplate} title="No template matches" description="Try another word." />
              </div>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {templates.map((t) => (
                  <li key={t.id} className="card flex flex-col gap-2 p-4">
                    <div>
                      <Link href={`/campaigns/templates/${t.id}`} className="font-semibold hover:underline">
                        {t.name}
                      </Link>
                      <p className="truncate text-[13.5px] text-ink-2">{t.subject || "No subject"}</p>
                    </div>
                    <p className="line-clamp-3 flex-1 text-[13px] text-ink-3">{snippetOf(htmlToText(t.bodyHtml), 200)}</p>
                    <div className="flex items-center gap-1">
                      <span className="mr-auto text-[12.5px] text-ink-3">Changed {formatAgo(t.updatedAt)}</span>
                      <Link href={`/campaigns/new?template=${t.id}`} className="btn btn-sm">
                        <Send size={13} aria-hidden />
                        Use
                      </Link>
                      <ActionButton
                        action={duplicateTemplate.bind(null, t.id)}
                        className="btn btn-ghost btn-icon"
                        ariaLabel={`Duplicate ${t.name}`}
                      >
                        <Copy size={14} aria-hidden />
                      </ActionButton>
                      <ConfirmButton
                        action={deleteTemplate.bind(null, t.id)}
                        title={`Delete ${t.name}?`}
                        description="Campaigns and sequences started from it keep their text. This cannot be undone."
                        confirmLabel="Delete template"
                        className="btn btn-ghost btn-icon"
                        ariaLabel={`Delete ${t.name}`}
                      >
                        <Trash2 size={14} aria-hidden />
                      </ConfirmButton>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              noun={total === 1 ? "template" : "templates"}
              hrefFor={(p) => withQuery("/campaigns/templates", { q, page: p })}
            />
          </>
        )}
      </Page>
    </>
  );
}
