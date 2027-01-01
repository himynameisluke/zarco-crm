import {
  Building2,
  FileText,
  FolderKanban,
  KeyRound,
  LayoutTemplate,
  ListChecks,
  ListFilter,
  Mail,
  Megaphone,
  Receipt,
  RefreshCw,
  Route,
  SquareKanban,
  User,
  type LucideIcon,
} from "lucide-react";

import type { RecordKind } from "@/lib/search/records";

export const KIND_ICONS: Record<RecordKind, LucideIcon> = {
  contact: User,
  organization: Building2,
  deal: SquareKanban,
  quote: FileText,
  contract: RefreshCw,
  project: FolderKanban,
  thread: Mail,
  licence: KeyRound,
  invoice: Receipt,
  task: ListChecks,
  campaign: Megaphone,
  sequence: Route,
  list: ListFilter,
  template: LayoutTemplate,
};
