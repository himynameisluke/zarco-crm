import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { ListForm } from "@/components/marketing/list-form";
import { Topbar } from "@/components/nav/topbar";
import { getFilterOptions } from "@/lib/marketing/lists";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

export const metadata: Metadata = { title: "New list" };

export default async function NewListPage() {
  const workspace = await requireCurrentWorkspace();
  const options = await getFilterOptions(workspace.id);
  return (
    <>
      <Topbar crumbs={[{ label: "Lists", href: "/lists" }, { label: "New list" }]} />
      <Page className="max-w-5xl">
        <ListForm options={options} />
      </Page>
    </>
  );
}
