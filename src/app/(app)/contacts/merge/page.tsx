import type { Metadata } from "next";

import { MergePage } from "@/components/crm/merge-page";
import type { SearchParams } from "@/lib/crm/views";

export const metadata: Metadata = { title: "Merge contacts" };

export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <MergePage entity="contacts" params={await searchParams} />;
}
