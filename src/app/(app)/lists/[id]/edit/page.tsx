import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Page } from "@/components/kit/page";
import { ListForm } from "@/components/marketing/list-form";
import { Topbar } from "@/components/nav/topbar";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getList } from "@/lib/marketing/audience";
import { parseFilters } from "@/lib/marketing/filters";
import { getFilterOptions } from "@/lib/marketing/lists";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

type Props = { params: Promise<{ id: string }> };

export const metadata: Metadata = { title: "Edit list" };

export default async function EditListPage({ params }: Props) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const [list, options] = await Promise.all([getList(workspace.id, id), getFilterOptions(workspace.id)]);
  if (!list) notFound();
  const filters = list.kind === "dynamic" ? parseFilters(list.filters) : {};
  return (
    <>
      <Topbar
        crumbs={[{ label: "Lists", href: "/lists" }, { label: list.name, href: `/lists/${id}` }, { label: "Edit" }]}
      />
      <Page className="max-w-5xl">
        {filters ? null : (
          <p role="alert" className="mb-4 rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
            The filters of this list cannot be read, so nobody is on it. Set them again below.
          </p>
        )}
        <ListForm
          options={options}
          list={{
            id, name: list.name, description: list.description, kind: list.kind,
            filters: filters ?? {}, version: formVersion(list.updatedAt),
          }}
        />
      </Page>
    </>
  );
}
