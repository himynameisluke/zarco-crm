import type { Metadata } from "next";

import { DuplicatesPage } from "@/components/crm/duplicates-page";

export const metadata: Metadata = { title: "Possible duplicates" };

export default function Page() {
  return <DuplicatesPage entity="organizations" />;
}
