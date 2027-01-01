import {
  Activity,
  BarChart3,
  Building2,
  FileText,
  FolderKanban,
  Home,
  Inbox,
  KeyRound,
  ListChecks,
  Megaphone,
  Receipt,
  RefreshCw,
  Route,
  Settings,
  SquareKanban,
  Users,
  ListFilter,
  type LucideIcon,
} from "lucide-react";

export type SidebarCounts = {
  inbox?: number;
  tasks?: number;
  renewals?: number;
  invoices?: number;
  licences?: number;
};

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  count?: keyof SidebarCounts;
};

export type NavGroup = { label?: string; items: NavItem[] };

/** The sidebar, and the "go to" section of the command palette. */
export const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { href: "/", label: "Home", icon: Home },
      { href: "/inbox", label: "Inbox", icon: Inbox, count: "inbox" },
      { href: "/tasks", label: "Tasks", icon: ListChecks, count: "tasks" },
    ],
  },
  {
    label: "Sell",
    items: [
      { href: "/deals", label: "Deals", icon: SquareKanban },
      { href: "/contacts", label: "Contacts", icon: Users },
      { href: "/organizations", label: "Companies", icon: Building2 },
      { href: "/quotes", label: "Quotes", icon: FileText },
    ],
  },
  {
    label: "Customers",
    items: [
      { href: "/licences", label: "Licences", icon: KeyRound, count: "licences" },
      { href: "/invoices", label: "Invoices", icon: Receipt, count: "invoices" },
      { href: "/renewals", label: "Renewals", icon: RefreshCw, count: "renewals" },
      { href: "/projects", label: "Projects", icon: FolderKanban },
    ],
  },
  {
    label: "Marketing",
    items: [
      { href: "/campaigns", label: "Campaigns", icon: Megaphone },
      { href: "/sequences", label: "Sequences", icon: Route },
      { href: "/lists", label: "Lists", icon: ListFilter },
    ],
  },
  {
    label: "Insight",
    items: [
      { href: "/reports", label: "Reports", icon: BarChart3 },
      { href: "/activity", label: "Activity", icon: Activity },
    ],
  },
];

export const SETTINGS_ITEM: NavItem = { href: "/settings", label: "Settings", icon: Settings };
