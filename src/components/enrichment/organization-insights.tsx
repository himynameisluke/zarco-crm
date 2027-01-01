import { Fragment, type ReactNode } from "react";

import { Facts, type Fact } from "@/components/kit/facts";
import { Section } from "@/components/kit/page";
import { Pill } from "@/components/kit/pill";
import { emailSafety } from "@/lib/enrichment/dns-read";
import { addressLine } from "@/lib/enrichment/address";
import { getCompanyFacts } from "@/lib/enrichment/lookup";
import { PROVIDERS } from "@/lib/enrichment/provider";
import { candidatesToConfirm, domainOf, FIELD_LABELS, registeredCompany, suggestions } from "@/lib/enrichment/suggestions";
import { emailStatuses, gaps, inWords, yearsSince } from "@/lib/enrichment/summary";
import type { CompaniesHouseProfile, DnsFacts, Enrichment, FillField, Finding, NewsItem, RegistrationFacts, WebsiteFacts } from "@/lib/enrichment/types";
import { formatAgo, formatDateShort } from "@/lib/format";
import { getIntegration } from "@/lib/integrations/store";
import { getCurrentWorkspace } from "@/lib/workspace/current";

import { ConfirmCompany } from "./confirm-company";
import { LookupButton } from "./lookup-button";
import { Suggestions } from "./suggestions";

/** What the internet says about a company: website, registration, news. */
export async function OrganizationInsights({ workspaceId, organizationId }: { workspaceId: string; organizationId: string }) {
  const [found, companiesHouse, workspace] = await Promise.all([
    getCompanyFacts(workspaceId, organizationId),
    getIntegration(workspaceId, "companies_house"),
    getCurrentWorkspace(),
  ]);
  if (!found) return null;
  const { company, facts, enrichedAt, justMade } = found;
  const domain = domainOf(company);
  const context = { domain, hasCompaniesHouse: Boolean(companiesHouse?.hasSecret), isAdmin: workspace?.role !== "member" };

  const button = (
    <LookupButton
      organizationId={organizationId}
      lookedUpAt={enrichedAt?.toISOString() ?? null}
      startWaiting={justMade && !enrichedAt && domain !== null}
    />
  );

  if (!enrichedAt || !hasAnything(facts)) {
    return (
      <Section title="Company facts" action={button}>
        <p className="text-[13.5px] text-ink-3">
          {domain
            ? `Reads ${domain}, its public email records, ${context.hasCompaniesHouse ? "Companies House " : ""}and the news, and fills in what is blank here. Nothing you have typed is changed.`
            : "Add a website or an email domain to this company to look up who they are and how well their email is protected. Without one, only the name can be looked up."}
        </p>
      </Section>
    );
  }

  const differences = suggestions(company, facts);
  const candidates = candidatesToConfirm(facts);
  const site = facts.website?.data;
  const register = registeredCompany(facts);
  const filled = (Object.keys(facts.filled ?? {}) as FillField[]).filter((f) => facts.filled?.[f] && f in FIELD_LABELS);

  return (
    <Section title="Company facts" description={`Looked up ${formatAgo(enrichedAt)}`} action={button}>
      <div className="@container">
        <div className="divide-y divide-line-soft *:py-4 *:first:pt-2 *:last:pb-0">
          {differences.length > 0 ? (
            <Suggestions
              organizationId={organizationId}
              items={differences.map(({ field, label, value, current, source }) => ({ field, label, value, current, source }))}
            />
          ) : null}
          {candidates.length > 0 ? (
            <ConfirmCompany organizationId={organizationId} companyName={company.name} candidates={candidates} />
          ) : null}
          {facts.dns?.data ? <EmailSecurity dns={facts.dns.data} /> : null}
          {register ? <Registered profile={register} /> : null}
          {site?.state === "live" || facts.registration?.data ? (
            <Online site={site?.state === "live" ? site : null} registration={facts.registration?.data ?? null} />
          ) : null}
          {facts.news?.data ? <News items={facts.news.data.items} /> : null}
          <Footnotes facts={facts} missing={gaps(facts, context)} filled={filled.map((f) => FIELD_LABELS[f])} />
        </div>
      </div>
    </Section>
  );
}

const hasAnything = (facts: Enrichment) =>
  Boolean(facts.website || facts.dns || facts.registration || facts.companiesHouse || facts.news);

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-[13px] font-semibold text-ink-2">{title}</h3>
      {children}
    </div>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="link">
      {children}
    </a>
  );
}

function EmailSecurity({ dns }: { dns: DnsFacts }) {
  const security = dns.tools.filter((t) => t.kind === "security").map((t) => t.name);
  const other = dns.tools.filter((t) => t.kind === "other").map((t) => t.name);
  return (
    <Part title="Email security">
      <div className="flex flex-wrap gap-1.5">
        {emailStatuses(dns).map((s) => (
          <Pill key={s.label} tone={s.tone}>
            {s.label}
          </Pill>
        ))}
      </div>
      <p className="text-[13.5px]">{emailSafety(dns).line}</p>
      <Facts
        items={[
          { label: "Email runs on", value: dns.acceptsEmail ? dns.emailHost : "Nothing: this domain takes no email" },
          { label: "Filtered by", value: dns.emailFilter },
          { label: "Security tools", value: security.length > 0 ? inWords(security) : null },
          { label: "Also uses", value: other.length > 0 ? inWords(other) : null },
        ]}
      />
    </Part>
  );
}

function Registered({ profile }: { profile: CompaniesHouseProfile }) {
  const years = profile.incorporatedOn && !profile.ceasedOn ? yearsSince(profile.incorporatedOn) : null;
  const filings = [
    { what: "Accounts", were: "were", ...profile.accounts },
    { what: "Confirmation statement", were: "was", ...profile.confirmationStatement },
  ].filter((f) => f.dueOn);
  const more = profile.officerCount - profile.officers.length;
  const facts: (Fact | null)[] = [
    {
      label: "Name",
      value: (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Out href={`https://find-and-update.company-information.service.gov.uk/company/${encodeURIComponent(profile.number)}`}>
            {profile.name}
          </Out>
          <span className="t-num text-ink-3">{profile.number}</span>
          <Pill tone={profile.status === "Active" ? "ok" : "crit"}>{profile.status}</Pill>
        </span>
      ),
    },
    { label: "Take care", value: profile.statusNote },
    {
      label: "Formed",
      value: profile.incorporatedOn && `${formatDateShort(profile.incorporatedOn)}${years ? `, ${years} year${years === 1 ? "" : "s"} ago` : ""}`,
    },
    { label: "Closed", value: profile.ceasedOn && formatDateShort(profile.ceasedOn) },
    { label: "Does", value: profile.activities.length > 0 ? profile.activities.map((a) => a.label).join("; ") : null },
    { label: "Office", value: addressLine(profile.address) },
    {
      label: "Filings",
      value:
        filings.length > 0 ? (
          <ul>
            {filings.map((f) => (
              <li key={f.what}>
                {f.what} {f.overdue ? `${f.were} due` : "due"} {formatDateShort(f.dueOn)}
                {f.overdue ? <Pill tone="crit" className="ml-1.5">Overdue</Pill> : null}
              </li>
            ))}
          </ul>
        ) : null,
    },
    {
      label: "People",
      value:
        profile.officers.length > 0 ? (
          <ul>
            {profile.officers.map((o) => (
              <li key={`${o.name} ${o.role} ${o.appointedOn}`}>
                {o.name} <span className="text-ink-3">{o.role.toLowerCase().replace("llp", "LLP")}</span>
              </li>
            ))}
            {more > 0 ? <li className="text-ink-3">and {more} more</li> : null}
          </ul>
        ) : null,
    },
  ];
  return (
    <Part title="Companies House">
      <Facts items={facts} />
    </Part>
  );
}

function Online({ site, registration }: { site: WebsiteFacts | null; registration: RegistrationFacts | null }) {
  const years = registration?.registeredOn ? yearsSince(registration.registeredOn) : null;
  return (
    <Part title="Online">
      <Facts
        items={[
          site && {
            label: "Website",
            value: (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <Out href={site.url}>{new URL(site.url).hostname.replace(/^www\./, "")}</Out>
                {site.badCertificate ? <Pill tone="crit">Browsers warn about it</Pill> : null}
              </span>
            ),
          },
          {
            label: "Found on",
            value:
              site && site.socials.length > 0 ? (
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {site.socials.map((s) => (
                    <Out key={s.url} href={s.url}>
                      {s.network}
                    </Out>
                  ))}
                </span>
              ) : null,
          },
          {
            label: "Domain since",
            value:
              registration?.registeredOn &&
              `${formatDateShort(registration.registeredOn)}${years ? `, ${years} year${years === 1 ? "" : "s"} ago` : ""}`,
          },
          { label: "Registrar", value: registration?.registrar },
        ]}
      />
    </Part>
  );
}

function News({ items }: { items: NewsItem[] }) {
  return (
    <Part title="In the news">
      <ul className="grid gap-2.5 text-[13.5px]">
        {items.map((story) => (
          <li key={story.url}>
            <Out href={story.url}>{story.title}</Out>
            <p className="text-[12.5px] text-ink-3">
              {[story.source, story.publishedAt && formatDateShort(story.publishedAt)].filter(Boolean).join(", ")}
            </p>
          </li>
        ))}
      </ul>
    </Part>
  );
}

function Footnotes({ facts, missing, filled }: { facts: Enrichment; missing: string[]; filled: string[] }) {
  const newsHost = new URL(PROVIDERS.news()).hostname;
  const answered: [ReactNode, Finding<unknown> | undefined][] = [
    ["their website", facts.website],
    ["public DNS records", facts.dns],
    ["the domain registry", facts.registration],
    ["Companies House", facts.companiesHouse],
    [newsHost.endsWith("gdeltproject.org") ? <Out href="https://www.gdeltproject.org/">the GDELT Project</Out> : newsHost, facts.news],
  ];
  // Usually one date. More when a source did not answer this time.
  const byDate = new Map<string, ReactNode[]>();
  for (const [name, finding] of answered) {
    if (!finding?.data || !finding.at) continue;
    const date = formatDateShort(finding.at);
    byDate.set(date, [...(byDate.get(date) ?? []), name]);
  }

  return (
    <div className="grid gap-2 text-[12.5px] text-ink-3">
      {filled.length > 0 ? <p>Filled in for you: {inWords(filled.map((f) => (f === "LinkedIn" ? f : f.toLowerCase())))}.</p> : null}
      {missing.length > 0 ? (
        <ul className="grid gap-1">
          {missing.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {[...byDate].map(([date, names]) => (
        <p key={date}>
          From{" "}
          {names.map((name, i) => (
            <Fragment key={i}>
              {i === 0 ? "" : i === names.length - 1 ? " and " : ", "}
              {name}
            </Fragment>
          ))}{" "}
          on {date}.
        </p>
      ))}
    </div>
  );
}
