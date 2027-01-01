import { NextResponse, type NextRequest } from "next/server";

import { getCustomFields } from "@/lib/crm/custom-fields";
import { customCell, customValues } from "@/lib/crm/custom-fields-values";
import { formatTotals } from "@/lib/crm/organizations-figures";
import { readCompanyList } from "@/lib/crm/organizations-filters";
import { allCompanies } from "@/lib/crm/organizations-queries";
import { COMPANY_KINDS, LEAD_SOURCES, term } from "@/lib/crm/vocabulary";
import { csvResponse } from "@/lib/csv";
import { businessDateString } from "@/lib/dates/business";
import { getCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

const day = (date: Date | null) => (date ? businessDateString(date) : null);

/** The companies list as a CSV: the same companies, in the same order. The headings are ones the import knows. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const state = readCompanyList(Object.fromEntries(request.nextUrl.searchParams));
  const [rows, fields, members] = await Promise.all([
    allCompanies(workspace, state),
    getCustomFields(workspace.id, "organization"),
    getWorkspaceMembers(workspace.id),
  ]);
  const owners = new Map(members.map((m) => [m.id, m.email]));

  return csvResponse(
    `companies-${businessDateString(new Date())}.csv`,
    [
      "Company", "Domain", "Website", "Kind", "Industry", "Employees", "Annual revenue", "Phone", "Address", "Town",
      "Postcode", "Country", "Company number", "LinkedIn", "Source", "Tags", "Owner", "People", "Open deals",
      "Open pipeline", "Won", "Last contacted", "Added", "Description", "Notes",
      ...fields.map((f) => f.label),
    ],
    rows.map((c) => [
      c.name, c.domain, c.website, term(COMPANY_KINDS, c.kind).label, c.industry, c.employeeCount,
      c.annualRevenuePence === null ? null : c.annualRevenuePence / 100, c.phone, c.addressLine, c.city,
      c.postcode, c.country, c.companyNumber, c.linkedinUrl, c.leadSource ? term(LEAD_SOURCES, c.leadSource).label : null,
      c.tags.join(", "), c.ownerId ? owners.get(c.ownerId) : null, c.people, c.openDeals,
      formatTotals(c.openValue), formatTotals(c.wonValue), day(c.lastContactedAt), day(c.createdAt), c.description, c.notes,
      ...fields.map((f) => customCell(f, customValues(c.custom)[f.key])),
    ]),
  );
}
