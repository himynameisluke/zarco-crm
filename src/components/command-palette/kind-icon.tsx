import { Building2, FileText, FolderKanban, KeyRound, ListChecks, Mail, Receipt, SquareKanban, User, type LucideIcon } from "lucide-react";

import type { RecordKind } from "@/lib/search/records";

export const KIND_ICONS: Record<RecordKind, LucideIcon> = {
  contact: User,
  organization: Building2,
  deal: SquareKanban,
  quote: FileText,
  project: FolderKanban,
  thread: Mail,
  licence: KeyRound,
  invoice: Receipt,
  task: ListChecks,
};
