import type { SubjectRef } from "@/lib/crm/subjects";

/** Email threads with a contact, company or deal, and how our emails to them did. */
export async function RecordEmails(_: { workspaceId: string; subject: SubjectRef }) {
  return null;
}
