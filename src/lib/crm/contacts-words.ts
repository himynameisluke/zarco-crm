import { counted } from "./views";

// What the delete dialogs say, worked out from counts. Pure.

export type DeleteImpact = {
  /** How many can be deleted. */
  count: number;
  goes: string[];
  stays: string[];
  /** Records that cannot be deleted yet, and why. */
  blocked: Array<{ id: string; name: string; reason: string }>;
};

export type ContactCounts = {
  people: number;
  history: number;
  tasks: number;
  lists: number;
  sequences: number;
  queued: number;
  deals: number;
  quotes: number;
  threads: number;
};

export function contactImpact(n: ContactCounts): DeleteImpact {
  const many = n.people !== 1;
  const goes = [
    n.history && `${counted(n.history, "entry", "entries")} on ${many ? "their timelines" : "their timeline"}`,
    n.tasks && `${counted(n.tasks, "task")} about them`,
    n.lists && `Their place on ${counted(n.lists, "mailing list")}`,
    n.sequences && `${counted(n.sequences, "sequence")} they are part way through`,
    n.queued && `${counted(n.queued, "email")} waiting to be sent to them`,
  ];
  const stays = [
    n.deals && `${counted(n.deals, "deal")}, without this contact`,
    n.quotes && `${counted(n.quotes, "quote")}, still showing the name`,
    n.threads && `${counted(n.threads, "email conversation")}`,
    "Any opt-out from marketing, in case the address is added again",
  ];
  return { count: n.people, goes: goes.filter(isLine), stays: stays.filter(isLine), blocked: [] };
}

export type CompanyCounts = {
  companies: number;
  history: number;
  tasks: number;
  people: number;
  deals: number;
  projects: number;
  children: number;
  threads: number;
  licences: number;
  invoices: number;
};

export function companyImpact(n: CompanyCounts, blocked: DeleteImpact["blocked"]): DeleteImpact {
  const goes = [
    n.history && `${counted(n.history, "entry", "entries")} on the company's own timeline`,
    n.tasks && `${counted(n.tasks, "task")} about the company`,
  ];
  const stays = [
    n.people && `${counted(n.people, "contact")}, with no company`,
    n.deals && `${counted(n.deals, "deal")}, with no company`,
    n.projects && `${counted(n.projects, "project")}, with no company`,
    n.children && `${counted(n.children, "company", "companies")} that belonged to it`,
    n.threads && `${counted(n.threads, "email conversation")}`,
    n.licences && `${counted(n.licences, "licence account")}, no longer linked to a company`,
    n.invoices && `${counted(n.invoices, "invoice")}, still showing the customer's name`,
  ];
  return { count: n.companies, goes: goes.filter(isLine), stays: stays.filter(isLine), blocked };
}

const isLine = (line: string | 0): line is string => Boolean(line);
