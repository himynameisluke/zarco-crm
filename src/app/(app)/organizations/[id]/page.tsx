import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Globe, Mail, Merge, Pencil, Phone, Plus, Trash2, Users } from "lucide-react";

import { CustomFieldFacts } from "@/components/crm/custom-fields";
import { DeleteButton } from "@/components/crm/delete-button";
import { InlineSelect } from "@/components/crm/inline-select";
import { InlineTags } from "@/components/crm/inline-tags";
import { RelatedContracts, RelatedDeals, RelatedProjects, RelatedQuotes } from "@/components/crm/related";
import { StepLinks } from "@/components/crm/step-links";
import { RecordEmails } from "@/components/email/record-emails";
import { EmptyState } from "@/components/empty-state";
import { OrganizationInsights } from "@/components/enrichment/organization-insights";
import { CompanyLogo, PersonAvatar } from "@/components/kit/avatar";
import { Facts } from "@/components/kit/facts";
import { Page, Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { StatStrip } from "@/components/kit/stat-strip";
import { OrganizationLicencePanel } from "@/components/licensing/organization-licence-panel";
import { Topbar } from "@/components/nav/topbar";
import { RecordTasks } from "@/components/tasks/record-tasks";
import { RecordTimeline } from "@/components/timeline/record-timeline";
import { requireUser } from "@/lib/auth";
import {
  getCompanyCounts,
  getContracts,
  getDeals,
  getPeople,
  getProjects,
  getQuotes,
  getSubsidiaries,
} from "@/lib/crm/contacts-related";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { customText, customValues } from "@/lib/crm/custom-fields-values";
import { mergedInto } from "@/lib/crm/merge-run";
import { contactName } from "@/lib/crm/names";
import { formatTotals } from "@/lib/crm/organizations-figures";
import { companyTags, getCompany, getCompanyFigures } from "@/lib/crm/organizations-queries";
import { counted, type SearchParams } from "@/lib/crm/views";
import { COMPANY_KINDS, LEAD_SOURCES, LIFECYCLE_STAGES, term } from "@/lib/crm/vocabulary";
import { formatAgo, formatDateShort, formatMoney } from "@/lib/format";
import { idParam, oneParam } from "@/lib/ids";
import { companyWarnings } from "@/lib/licensing/standing";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type PageProps = { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> };
type Company = NonNullable<Awaited<ReturnType<typeof getCompany>>>;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const company = await getCompany(workspace.id, idParam((await params).id));
  return { title: company?.name ?? "Company" };
}

export default async function CompanyPage({ params, searchParams }: PageProps) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const company = await getCompany(workspace.id, id);
  if (!company) {
    const winner = await mergedInto(workspace.id, "organization", id);
    if (winner) redirect(`/organizations/${winner}`);
    notFound();
  }

  const [figures, counts, members, tags, subsidiaries, warnings] = await Promise.all([
    getCompanyFigures(workspace.id, id),
    getCompanyCounts(workspace.id, id),
    getWorkspaceMembers(workspace.id),
    companyTags(workspace.id),
    getSubsidiaries(workspace.id, id),
    companyWarnings(workspace.id, id),
  ]);
  const base = `/organizations/${id}`;
  const all = [
    { id: "overview", label: "Overview", href: base },
    { id: "people", label: "People", href: `${base}?tab=people`, count: figures.people },
    { id: "deals", label: "Deals and quotes", href: `${base}?tab=deals`, count: counts.deals },
    { id: "email", label: "Email", href: `${base}?tab=email` },
    { id: "money", label: "Licences and money", href: `${base}?tab=money`, hidden: counts.money === 0 && company.kind === "prospect" },
    { id: "projects", label: "Projects", href: `${base}?tab=projects`, count: counts.projects, hidden: counts.projects === 0 },
  ];
  const wanted = oneParam((await searchParams).tab);
  const tab = all.some((t) => t.id === wanted) ? wanted! : "overview";
  const tabs = all.filter((t) => !t.hidden || t.id === tab).map((t) => ({ ...t, active: t.id === tab }));

  return (
    <>
      <Topbar
        crumbs={[{ label: "Companies", href: "/organizations" }, { label: company.name }]}
        tabs={tabs}
        actions={
          <>
            <StepLinks entity="organizations" id={id} />
            <Link href={`${base}/edit`} className="btn">
              <Pencil size={14} aria-hidden /> Edit
            </Link>
            <Link href={`/organizations/merge?keep=${id}`} className="btn">
              <Merge size={14} aria-hidden /> <span className="max-sm:sr-only">Merge</span>
            </Link>
            <DeleteButton entity="organizations" ids={[id]} name={company.name} leave>
              <Trash2 size={14} aria-hidden /> <span className="max-sm:sr-only">Delete</span>
            </DeleteButton>
          </>
        }
      />
      <Page className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
        <section className="card flex flex-wrap items-center gap-x-5 gap-y-4 p-4 sm:p-5" aria-label="At a glance">
          <CompanyLogo name={company.name} logoUrl={company.logoUrl} size={56} />
          <div className="min-w-0 flex-[1_1_16rem]">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <p className="text-[19px] leading-6 font-semibold [overflow-wrap:anywhere]">{company.name}</p>
              {warnings.map((warning) => (
                <Link key={warning} href={`${base}?tab=money`} className="inline-flex items-center pointer-coarse:min-h-10">
                  <Pill tone="crit">{warning}</Pill>
                </Link>
              ))}
            </div>
            <p className="flex flex-wrap gap-x-4 text-[13.5px] text-ink-3">
              {company.industry ? <span>{company.industry}</span> : null}
              {company.website || company.domain ? (
                <a
                  href={company.website ?? `https://${company.domain}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="link inline-flex items-center gap-1"
                >
                  <Globe size={13} aria-hidden /> {company.domain ?? company.website}
                </a>
              ) : null}
              {company.phone ? (
                <a href={`tel:${company.phone}`} className="link inline-flex items-center gap-1">
                  <Phone size={13} aria-hidden /> {company.phone}
                </a>
              ) : null}
            </p>
            {company.parentId ? (
              <p className="text-[13px] text-ink-3">
                Part of{" "}
                <Link href={`/organizations/${company.parentId}`} className="link">
                  {company.parentName}
                </Link>
              </p>
            ) : null}
            {subsidiaries.length > 0 ? (
              <p className="text-[13px] text-ink-3">
                Includes{" "}
                {subsidiaries.map((s, i) => (
                  <span key={s.id}>
                    {i > 0 ? ", " : ""}
                    <Link href={`/organizations/${s.id}`} className="link">
                      {s.name}
                    </Link>
                  </span>
                ))}
                {subsidiaries[0].total > subsidiaries.length ? (
                  <>
                    {" "}
                    and{" "}
                    <Link href={`/organizations?parent=${id}`} className="link">
                      {subsidiaries[0].total - subsidiaries.length} more
                    </Link>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/deals/new?organizationId=${id}`} className="btn btn-primary">
              <Plus size={15} aria-hidden /> New deal
            </Link>
            <Link href={`/contacts/new?organizationId=${id}`} className="btn">
              <Plus size={15} aria-hidden /> Add contact
            </Link>
            <a href={tab === "overview" ? "#tasks" : `${base}#tasks`} className="btn">
              <Plus size={15} aria-hidden /> Add task
            </a>
          </div>
        </section>

        <StatStrip
          stats={[
            {
              label: "Open pipeline",
              value: formatTotals(figures.openValue) ?? "£0",
              hint: figures.openDeals ? counted(figures.openDeals, "open deal") : "No open deals",
              href: `${base}?tab=deals`,
            },
            {
              label: "Won so far",
              value: formatTotals(figures.wonValue) ?? "£0",
              hint: figures.wonDeals ? counted(figures.wonDeals, "deal") : "Nothing yet",
            },
            { label: "People", value: figures.people, href: `${base}?tab=people` },
            {
              label: "Last contacted",
              value: (
                <span className="inline-block first-letter:uppercase">
                  {figures.lastContactedAt ? formatAgo(figures.lastContactedAt) : "Never"}
                </span>
              ),
              hint: "The company or anyone in it",
            },
          ]}
        />

        {tab === "overview" ? <Overview workspaceId={workspace.id} company={company} members={members} tags={tags} /> : null}
        {tab === "people" ? <People workspaceId={workspace.id} company={company} /> : null}
        {tab === "deals" ? <Deals workspaceId={workspace.id} id={id} /> : null}
        {tab === "email" ? (
          <>
            {counts.emails === 0 ? (
              <div className="card">
                <EmptyState
                  icon={Mail}
                  title="No email yet"
                  description={
                    figures.people
                      ? "Email to and from the people here shows up by itself."
                      : "Add the people you deal with here, and email with them shows up by itself."
                  }
                />
              </div>
            ) : null}
            <RecordEmails workspaceId={workspace.id} userId={workspace.userId} subject={{ type: "organization", id }} />
          </>
        ) : null}
        {tab === "money" ? (
          <>
            {counts.money === 0 ? (
              <p className="text-[13.5px] text-ink-3">No licences, contracts or invoices for this company yet.</p>
            ) : null}
            <OrganizationLicencePanel workspaceId={workspace.id} organizationId={id} />
            <RelatedContracts contracts={await getContracts(workspace.id, id)} />
          </>
        ) : null}
        {tab === "projects" ? <RelatedProjects projects={await getProjects(workspace.id, id)} /> : null}
      </Page>
    </>
  );
}

async function Overview({
  workspaceId,
  company,
  members,
  tags,
}: {
  workspaceId: string;
  company: Company;
  members: Array<{ id: string; name: string }>;
  tags: string[];
}) {
  const subject = { type: "organization", id: company.id } as const;
  const fields = await getCustomFields(workspaceId, "organization");
  const custom = customValues(company.custom);
  const address = [company.addressLine, company.city, company.postcode, company.country].filter(Boolean).join(", ");
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Section title="Details">
          <div className="mb-4 grid grid-cols-2 gap-3">
            <InlineSelect entity="organizations" id={company.id} field="stage" label="Kind" value={company.kind} options={[...COMPANY_KINDS]} />
            <InlineSelect
              entity="organizations" id={company.id} field="owner" label="Owner" value={company.ownerId}
              options={members.map((m) => ({ value: m.id, label: m.name }))}
            />
            <div className="col-span-2">
              <InlineTags entity="organizations" id={company.id} tags={company.tags} suggestions={tags} />
            </div>
          </div>
          <Facts
            items={[
              { label: "What they do", value: company.description },
              { label: "Employees", value: company.employeeCount?.toLocaleString("en-GB") },
              { label: "Revenue", value: company.annualRevenuePence === null ? null : formatMoney(company.annualRevenuePence) },
              { label: "Address", value: address },
              { label: "Number", value: company.companyNumber },
              company.linkedinUrl !== null && {
                label: "LinkedIn",
                value: (
                  <a href={company.linkedinUrl} target="_blank" rel="noopener noreferrer" className="link">
                    {company.linkedinUrl.replace(/^https?:\/\/(www\.)?/, "")}
                  </a>
                ),
              },
              { label: "Source", value: company.leadSource && term(LEAD_SOURCES, company.leadSource).label },
              { label: "Added", value: formatDateShort(company.createdAt) },
            ]}
          />
          {fields.some((f) => customText(f, custom[f.key]) !== null) ? (
            <div className="mt-4 border-t border-line-soft pt-4">
              <CustomFieldFacts fields={fields} values={company.custom} />
            </div>
          ) : null}
        </Section>
        {company.notes ? (
          <Section title="Notes">
            <p className="text-[13.5px] [overflow-wrap:anywhere] whitespace-pre-wrap">{company.notes}</p>
          </Section>
        ) : null}
        <div id="tasks" className="scroll-mt-4">
          <RecordTasks workspaceId={workspaceId} subject={subject} />
        </div>
        <OrganizationInsights workspaceId={workspaceId} organizationId={company.id} />
      </div>
      <RecordTimeline workspaceId={workspaceId} subject={subject} />
    </div>
  );
}

async function People({ workspaceId, company }: { workspaceId: string; company: Company }) {
  const people = await getPeople(workspaceId, company.id);
  if (people.length === 0) {
    return (
      <div className="card">
        <EmptyState
          icon={Users}
          title="Nobody here yet"
          description={`Add the people you deal with at ${company.name}.`}
          action={
            <Link className="btn" href={`/contacts/new?organizationId=${company.id}`}>
              Add contact
            </Link>
          }
        />
      </div>
    );
  }
  return (
    <Section
      title="People"
      flush
      action={
        <Link className="btn btn-sm" href={`/contacts?company=${company.id}`}>
          {people[0].total > people.length ? `See all ${people[0].total}` : "Open as a list"}
        </Link>
      }
    >
      <ul className="divide-y divide-line-soft">
        {people.map((p) => {
          const name = contactName(p);
          const stage = term(LIFECYCLE_STAGES, p.stage);
          return (
            <li key={p.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 hover:bg-canvas">
              <PersonAvatar name={name} size={32} />
              <div className="min-w-0 flex-[1_1_10rem]">
                <Link href={`/contacts/${p.id}`} className="block truncate text-[13.5px] font-semibold after:absolute after:inset-0">
                  {name}
                </Link>
                <p className="truncate text-[12.5px] text-ink-3">{p.title}</p>
              </div>
              <div className="relative grid min-w-0 flex-[1_1_12rem] justify-items-start text-[13px]">
                {p.email ? (
                  <a href={`mailto:${p.email}`} className="link max-w-full truncate">
                    {p.email}
                  </a>
                ) : null}
                {p.phone ? (
                  <a href={`tel:${p.phone}`} className="text-ink-3 hover:underline">
                    {p.phone}
                  </a>
                ) : null}
              </div>
              <p className="flex-[0_1_9rem] text-[13px] text-ink-3">
                {p.lastContactedAt ? `Contacted ${formatAgo(p.lastContactedAt)}` : "Never contacted"}
              </p>
              <Pill tone={stage.tone}>{stage.label}</Pill>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

async function Deals({ workspaceId, id }: { workspaceId: string; id: string }) {
  const [deals, quotes] = await Promise.all([
    getDeals(workspaceId, { organizationId: id }),
    getQuotes(workspaceId, { organizationId: id }),
  ]);
  return (
    <>
      <RelatedDeals
        deals={deals}
        action={
          <Link className="btn btn-sm" href={`/deals/new?organizationId=${id}`}>
            New deal
          </Link>
        }
      />
      <RelatedQuotes quotes={quotes} />
    </>
  );
}
