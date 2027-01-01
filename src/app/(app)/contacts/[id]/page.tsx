import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ExternalLink, Mail, Merge, Pencil, Phone, Plus, Trash2 } from "lucide-react";

import { CustomFieldFacts } from "@/components/crm/custom-fields";
import { DeleteButton } from "@/components/crm/delete-button";
import { InlineSelect } from "@/components/crm/inline-select";
import { InlineTags } from "@/components/crm/inline-tags";
import { RelatedDeals, RelatedQuotes } from "@/components/crm/related";
import { ScoreBadge } from "@/components/crm/score-badge";
import { StepLinks } from "@/components/crm/step-links";
import { ComposeButton } from "@/components/email/compose-button";
import { RecordEmails } from "@/components/email/record-emails";
import { PersonAvatar } from "@/components/kit/avatar";
import { Facts } from "@/components/kit/facts";
import { Page, Section } from "@/components/kit/page";
import { ContactMarketingPanel } from "@/components/marketing/contact-marketing-panel";
import { Topbar } from "@/components/nav/topbar";
import { RecordTasks } from "@/components/tasks/record-tasks";
import { RecordTimeline } from "@/components/timeline/record-timeline";
import { requireUser } from "@/lib/auth";
import { contactTags, getContact } from "@/lib/crm/contacts-queries";
import { getDeals, getQuotes } from "@/lib/crm/contacts-related";
import { customText, customValues } from "@/lib/crm/custom-fields-values";
import { getCustomFields } from "@/lib/crm/custom-fields";
import { mergedInto } from "@/lib/crm/merge-run";
import { contactName } from "@/lib/crm/names";
import { readScores } from "@/lib/crm/score-refresh";
import { LEAD_SOURCES, LIFECYCLE_STAGES, term } from "@/lib/crm/vocabulary";
import { formatAgo, formatDateShort } from "@/lib/format";
import { idParam } from "@/lib/ids";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceMembers } from "@/lib/workspace/members";

type PageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const contact = await getContact(workspace.id, idParam((await params).id));
  return { title: contact ? contactName(contact) : "Contact" };
}

export default async function ContactPage({ params }: PageProps) {
  await requireUser();
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const contact = await getContact(workspace.id, id);
  if (!contact) {
    const winner = await mergedInto(workspace.id, "contact", id);
    if (winner) redirect(`/contacts/${winner}`);
    notFound();
  }

  const [members, tags, fields, deals, quotes, scores] = await Promise.all([
    getWorkspaceMembers(workspace.id),
    contactTags(workspace.id),
    getCustomFields(workspace.id, "contact"),
    getDeals(workspace.id, { contactId: id }),
    getQuotes(workspace.id, { contactId: id }),
    readScores([id]),
  ]);
  const name = contactName(contact);
  const score = scores.get(id);
  const subject = { type: "contact", id } as const;
  const custom = customValues(contact.custom);
  const newDeal = new URLSearchParams({
    contactId: id,
    ...(contact.organizationId && { organizationId: contact.organizationId }),
  });

  return (
    <>
      <Topbar
        crumbs={[{ label: "Contacts", href: "/contacts" }, { label: name }]}
        actions={
          <>
            <StepLinks entity="contacts" id={id} />
            <Link href={`/contacts/${id}/edit`} className="btn">
              <Pencil size={14} aria-hidden /> Edit
            </Link>
            <Link href={`/contacts/merge?keep=${id}`} className="btn">
              <Merge size={14} aria-hidden /> <span className="max-sm:sr-only">Merge</span>
            </Link>
            <DeleteButton entity="contacts" ids={[id]} name={name} leave>
              <Trash2 size={14} aria-hidden /> <span className="max-sm:sr-only">Delete</span>
            </DeleteButton>
          </>
        }
      />
      <Page className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
        <section className="card flex flex-wrap items-center gap-x-5 gap-y-4 p-4 sm:p-5" aria-label="At a glance">
          <PersonAvatar name={name} size={56} />
          <div className="min-w-0 flex-[1_1_16rem]">
            <p className="text-[19px] leading-6 font-semibold [overflow-wrap:anywhere]">{name}</p>
            <p className="text-[14px] text-ink-2 [overflow-wrap:anywhere]">
              {contact.title}
              {contact.title && contact.company ? " at " : null}
              {contact.company ? (
                <Link href={`/organizations/${contact.organizationId}`} className="link">
                  {contact.company}
                </Link>
              ) : null}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-4 text-[13px] text-ink-3">
              <span>{contact.lastContactedAt ? `Last contacted ${formatAgo(contact.lastContactedAt)}` : "Never contacted"}</span>
              <span>{contact.lastReplyAt ? `Last replied ${formatAgo(contact.lastReplyAt)}` : "No reply yet"}</span>
              {score ? <ScoreBadge contactId={id} score={score.score} parts={score.parts} /> : null}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {contact.email ? (
              <ComposeButton to={{ contactId: id, name, email: contact.email }} className="btn btn-primary">
                <Mail size={15} aria-hidden /> Email
              </ComposeButton>
            ) : null}
            {contact.phone ? (
              <a href={`tel:${contact.phone}`} className="btn">
                <Phone size={15} aria-hidden /> Call
              </a>
            ) : null}
            {contact.linkedinUrl ? (
              <a href={contact.linkedinUrl} target="_blank" rel="noopener noreferrer" className="btn">
                <ExternalLink size={15} aria-hidden /> LinkedIn
              </a>
            ) : null}
            <Link href={`/deals/new?${newDeal}`} className="btn">
              <Plus size={15} aria-hidden /> New deal
            </Link>
            <a href="#tasks" className="btn">
              <Plus size={15} aria-hidden /> New task
            </a>
          </div>
        </section>

        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <Section title="Details">
              <div className="mb-4 grid grid-cols-2 gap-3">
                <InlineSelect entity="contacts" id={id} field="stage" label="Stage" value={contact.lifecycleStage} options={[...LIFECYCLE_STAGES]} />
                <InlineSelect
                  entity="contacts" id={id} field="owner" label="Owner" value={contact.ownerId}
                  options={members.map((m) => ({ value: m.id, label: m.name }))}
                />
                <div className="col-span-2">
                  <InlineTags entity="contacts" id={id} tags={contact.tags} suggestions={tags} />
                </div>
              </div>
              <Facts
                items={[
                  contact.email !== null && { label: "Email", value: <a href={`mailto:${contact.email}`} className="link">{contact.email}</a> },
                  contact.phone !== null && { label: "Phone", value: <a href={`tel:${contact.phone}`} className="link">{contact.phone}</a> },
                  { label: "Location", value: contact.location },
                  { label: "Source", value: contact.leadSource && term(LEAD_SOURCES, contact.leadSource).label },
                  { label: "Added", value: formatDateShort(contact.createdAt) },
                ]}
              />
              {fields.some((f) => customText(f, custom[f.key]) !== null) ? (
                <div className="mt-4 border-t border-line-soft pt-4">
                  <CustomFieldFacts fields={fields} values={contact.custom} />
                </div>
              ) : null}
            </Section>
            {contact.notes ? (
              <Section title="Notes">
                <p className="text-[13.5px] [overflow-wrap:anywhere] whitespace-pre-wrap">{contact.notes}</p>
              </Section>
            ) : null}
            <div id="tasks" className="scroll-mt-4">
              <RecordTasks workspaceId={workspace.id} subject={subject} />
            </div>
            <RelatedDeals deals={deals} />
            <RelatedQuotes quotes={quotes} />
            <ContactMarketingPanel workspaceId={workspace.id} contactId={id} />
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <RecordTimeline workspaceId={workspace.id} subject={subject} />
            <RecordEmails workspaceId={workspace.id} userId={workspace.userId} subject={subject} />
          </div>
        </div>
      </Page>
    </>
  );
}
