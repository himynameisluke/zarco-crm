import Link from "next/link";
import { Check } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { requireUser } from "@/lib/auth";
import { possibleDuplicates, type MergeSide } from "@/lib/crm/merge-pages";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import type { Listed } from "./actions";
import { NotDuplicatesButton } from "./not-duplicates-button";

/** /contacts/duplicates and /organizations/duplicates. */
export async function DuplicatesPage({ entity }: { entity: Listed }) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const isContacts = entity === "contacts";
  const { pairs, total } = await possibleDuplicates(workspace.id, isContacts ? "contact" : "organization");

  return (
    <>
      <Topbar
        crumbs={[{ label: isContacts ? "Contacts" : "Companies", href: `/${entity}` }, { label: "Possible duplicates" }]}
      />
      <Page width="narrow">
        {pairs.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={Check}
              title="No duplicates found"
              description={
                isContacts
                  ? "No two contacts share an address, or a phone number or company and a name."
                  : "No two companies share a domain or have nearly the same name."
              }
              action={
                <Link className="btn" href={`/${entity}`}>
                  Back to {isContacts ? "contacts" : "companies"}
                </Link>
              }
            />
          </div>
        ) : (
          <>
            <p className="mb-3 text-[13.5px] text-ink-3">
              {total === 1 ? "1 pair" : `${total.toLocaleString("en-GB")} pairs`} that may be the same{" "}
              {isContacts ? "person" : "company"}, the likeliest first.
              {total > pairs.length ? ` These are the first ${pairs.length}.` : ""}
            </p>
            <ul className="grid gap-3">
              {pairs.map(({ a, b, reason }) => (
                <li key={`${a.id}${b.id}`} className="card p-4">
                  <p className="mb-2 text-[12.5px] font-semibold text-ink-3">{reason}</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Record side={a} entity={entity} />
                    <Record side={b} entity={entity} />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link href={`/${entity}/merge?keep=${a.id}&other=${b.id}`} className="btn btn-sm">
                      Compare and merge
                    </Link>
                    <NotDuplicatesButton entity={entity} a={a.id} b={b.id} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Page>
    </>
  );
}

function Record({ side, entity }: { side: MergeSide; entity: Listed }) {
  return (
    <div className="min-w-0 text-[13px] text-ink-3 [overflow-wrap:anywhere]">
      <Link href={`/${entity}/${side.id}`} className="link text-[14px] font-semibold">
        {side.name}
      </Link>
      <p>{side.detail}</p>
      <p>Added {side.added}</p>
    </div>
  );
}
