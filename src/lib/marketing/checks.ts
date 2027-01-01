import { MERGE_FIELDS, type MergeKey } from "@/lib/email/merge";

import { people } from "./figures";

// What is looked at before a campaign may go. Pure: the same list is shown on
// the review page and enforced when Send is pressed.

export type Check = {
  /** "stop" must be put right first. "warn" is for a person to decide. */
  level: "stop" | "warn";
  /** Set on the ones about what it goes from: they stop a test email too. */
  about?: "sender";
  title: string;
  detail?: string;
  /** Where to put it right. */
  fix?: { label: string; href: string };
};

export type CheckInput = {
  campaignId: string;
  subject: string;
  bodyText: string;
  hasPreviewText: boolean;
  /** Null when no list is chosen, or it has been deleted. */
  audience: { listId: string; total: number; reachable: number } | null;
  unknownFields: string[];
  /** Recipients with nothing to put in a field that has no fallback. */
  missing: Partial<Record<MergeKey, number>>;
  /** The company's name and address, which the law wants at the foot of the email. */
  hasCompanyDetails: boolean;
  sender:
    | { via: "resend"; connected: boolean; domainOk: boolean; fromEmail: string; reportsBack: boolean }
    | { via: "mailbox"; connected: boolean; isOwn: boolean; email: string | null };
  isAdmin: boolean;
};

export function campaignChecks(input: CheckInput): Check[] {
  const checks: Check[] = [];
  const edit = { label: "Edit the campaign", href: `/campaigns/${input.campaignId}/edit` };
  const connections = { label: "Open Connections", href: "/settings/integrations" };
  const askAdmin = input.isAdmin ? undefined : "An owner or admin can do this in Settings.";
  const stop = (title: string, detail?: string, fix?: Check["fix"]) => checks.push({ level: "stop", title, detail, fix });
  const warn = (title: string, detail?: string, fix?: Check["fix"]) => checks.push({ level: "warn", title, detail, fix });

  if (!input.subject.trim()) stop("There is no subject", undefined, edit);
  if (!input.bodyText.trim()) stop("The email is empty", undefined, edit);

  if (!input.audience) {
    stop("No list is chosen", "Choose who this goes to.", edit);
  } else if (input.audience.reachable === 0) {
    stop(
      input.audience.total === 0 ? "Nobody is in the list" : "Nobody in the list can be emailed",
      input.audience.total === 0 ? undefined : "They have no address, have opted out, or their address bounced.",
      { label: "Open the list", href: `/lists/${input.audience.listId}` },
    );
  }

  const { sender } = input;
  const beforeSender = checks.length;
  if (sender.via === "resend") {
    if (!sender.connected) {
      stop("Resend is not connected", askAdmin ?? "It sends the email. Connect it, or send from your own mailbox.", connections);
    } else if (!sender.domainOk) {
      stop(
        sender.fromEmail ? `Email cannot be sent from ${sender.fromEmail}` : "There is no From address",
        sender.fromEmail
          ? "Resend has not verified that domain as ours. Use an address at a verified domain, or finish verifying it in Resend."
          : undefined,
        sender.fromEmail && input.isAdmin ? connections : edit,
      );
    }
  } else if (!sender.connected) {
    stop("The mailbox is not connected", "Connect it again in Settings, or send through Resend.", connections);
  } else if (!sender.isOwn) {
    stop(`This goes from ${sender.email}`, "Only the person whose mailbox it is can send from it. Edit the campaign to use yours.", edit);
  }

  for (const check of checks.slice(beforeSender)) check.about = "sender";

  if (input.unknownFields.length > 0) {
    const names = input.unknownFields.map((f) => `{{${f}}}`).join(", ");
    stop(`${names} is not a field we know`, "It would be sent exactly as written. Use Insert field in the editor.", edit);
  }
  if (!input.hasCompanyDetails) {
    stop(
      "Your company name and address are missing",
      `UK law wants them in business email. ${askAdmin ?? "Add them once and every email has them."}`,
      { label: "Open Company details", href: "/settings/workspace" },
    );
  }

  for (const { key, label } of MERGE_FIELDS) {
    const gap = input.missing[key] ?? 0;
    if (gap === 0) continue;
    warn(
      `${people(gap)} will see a gap where ${label === "Company" ? "their company" : `their ${label.toLowerCase()}`} should be`,
      `Say what to use instead: {{${key}|${key === "company" ? "your company" : "there"}}}.`,
      edit,
    );
  }
  if (sender.via === "resend" && sender.connected && !sender.reportsBack) {
    warn(
      "You will not see what was delivered or bounced",
      askAdmin ?? "Resend has not been told where to report it.",
      connections,
    );
  }
  if (!input.hasPreviewText) {
    warn("There is no preview text", "Mail apps will show the first line of the email after the subject.", edit);
  }
  return checks;
}

export const isBlocked = (checks: Check[]) => checks.some((c) => c.level === "stop");
