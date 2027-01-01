import { NextResponse, type NextRequest } from "next/server";

import { readContactList } from "@/lib/crm/contacts-filters";
import { allContacts } from "@/lib/crm/contacts-queries";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { customCell, customValues } from "@/lib/crm/custom-fields-values";
import { LEAD_SOURCES, LIFECYCLE_STAGES, term } from "@/lib/crm/vocabulary";
import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { getCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

const day = (date: Date | null) => (date ? businessDateString(date) : null);

/** The contacts list as a CSV: the same people, in the same order. The headings are ones the import knows. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const state = readContactList(Object.fromEntries(request.nextUrl.searchParams));
  const [rows, fields, members] = await Promise.all([
    allContacts(workspace, state),
    getCustomFields(workspace.id, "contact"),
    getWorkspaceMembers(workspace.id),
  ]);
  const owners = new Map(members.map((m) => [m.id, m.email]));

  return csvResponse(
    `contacts-${businessDateString(new Date())}.csv`,
    [
      "First name", "Last name", "Email", "Phone", "Job title", "Company", "Company domain", "Stage", "Source",
      "Location", "LinkedIn", "Tags", "Owner", "Score", "Open deals", "Last contacted", "Last reply", "Added", "Notes",
      ...fields.map((f) => f.label),
    ],
    rows.map((c) => [
      c.firstName, c.lastName, c.email, c.phone, c.title, c.company, c.companyDomain,
      term(LIFECYCLE_STAGES, c.stage).label, c.leadSource ? term(LEAD_SOURCES, c.leadSource).label : null,
      c.location, c.linkedinUrl, c.tags.join(", "), c.ownerId ? owners.get(c.ownerId) : null, c.score, c.openDeals,
      day(c.lastContactedAt), day(c.lastReplyAt), day(c.createdAt), c.notes,
      ...fields.map((f) => customCell(f, customValues(c.custom)[f.key])),
    ]),
  );
}
