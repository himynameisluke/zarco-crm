import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Copy, Download, FilePen, Pencil, SendHorizontal, Trash2, Undo2 } from "lucide-react";

import { ConfirmButton } from "@/components/kit/confirm-button";
import { Facts } from "@/components/kit/facts";
import { Page, Section } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { CopyLinkButton } from "@/components/quotes/copy-link-button";
import { QuoteProgress } from "@/components/quotes/quote-progress";
import { QuoteSheet } from "@/components/quotes/quote-sheet";
import { MissingDetails, SendQuoteButton } from "@/components/quotes/send-quote-button";
import { requireUser } from "@/lib/auth";
import { contactName } from "@/lib/crm/names";
import { formatDateShort } from "@/lib/format";
import { idParam, isUuid, oneParam } from "@/lib/ids";
import { canConnectMailbox } from "@/lib/microsoft/config";
import { getQuote, loadQuoteDocument } from "@/lib/quotes/queries";
import { findMailbox, quoteLink } from "@/lib/quotes/send";
import { isPastValidUntil, quoteActions } from "@/lib/quotes/status";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { displayNameFromEmail } from "@/lib/workspace/display-name";
import { getWorkspaceSettings, hasCompanyDetails } from "@/lib/workspace/settings";

import { duplicate, markSent, remove, revise, sendQuoteByEmail, withdraw } from "../actions";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string | string[] }> };

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const workspace = await requireCurrentWorkspace();
  const { id } = await params;
  const found = isUuid(id) ? await getQuote(workspace.id, id) : null;
  return { title: found ? `${found.quote.quoteNumber}, ${found.company}` : "Quote" };
}

export default async function QuotePage({ params, searchParams }: Props) {
  const [user, workspace] = await Promise.all([requireUser(), requireCurrentWorkspace()]);
  const id = idParam((await params).id);
  const [found, document, mailbox, settings, canConnect] = await Promise.all([
    getQuote(workspace.id, id),
    loadQuoteDocument(id),
    findMailbox(workspace.id, user.id),
    getWorkspaceSettings(workspace.id),
    canConnectMailbox(workspace),
  ]);
  if (!found || !document) notFound();

  const { quote, status, company, deal, contact, revisionOf, revisions } = found;
  const can = quoteActions(status);
  const missingDetails = hasCompanyDetails(settings) ? null : { canAdd: workspace.role !== "member" };
  const link = quoteLink(quote.publicToken);
  const unsure = can.share && oneParam((await searchParams).sent) === "unsure";
  const lapsed = quote.status === "draft" && isPastValidUntil(quote.validUntil);
  const revisionDraft = revisions.find((r) => r.status === "draft");
  const newest = revisions.filter((r) => r.status !== "draft").at(-1);

  const firstName = contact?.firstName?.trim();
  const sender = mailbox?.displayName ?? displayNameFromEmail(user.email ?? null);
  const message = [
    firstName ? `Hi ${firstName},` : "Hello,",
    `Here is our quote ${quote.quoteNumber} for ${company}. You can read it, download it and accept it online.`,
    quote.validUntil ? `It is valid until ${formatDateShort(quote.validUntil)}. Just reply if you have any questions.` : "Just reply if you have any questions.",
    `Kind regards,\n${sender}`,
  ].join("\n\n");

  // Revising is the way on from a quote that did not work out, and a side road from one that is still open.
  const reviseButton = (tone: string) => (
    <ConfirmButton
      action={revise.bind(null, id)}
      title={revisionDraft ? `Carry on with ${revisionDraft.quoteNumber}?` : `Revise ${quote.quoteNumber}?`}
      description={
        revisionDraft
          ? `${revisionDraft.quoteNumber} is already a draft revision of this quote.`
          : "This makes a new draft with the same lines for you to change. When you send it, it replaces this quote, and the old link says there is a newer one. Until then this quote stands."
      }
      confirmLabel={revisionDraft ? "Open the draft" : "Make a revision"}
      tone="primary"
      className={`btn ${tone}`}
    >
      <FilePen size={15} aria-hidden />
      Revise
    </ConfirmButton>
  );

  return (
    <>
      <Topbar
        crumbs={[{ label: "Quotes", href: "/quotes" }, { label: `${quote.quoteNumber}, ${company}` }]}
        actions={
          <>
            <a href={`/quotes/${id}/pdf`} className="btn" download>
              <Download size={15} aria-hidden />
              <span className="max-sm:sr-only">PDF</span>
            </a>
            {can.edit ? (
              <Link href={`/quotes/${id}/edit`} className="btn">
                <Pencil size={15} aria-hidden />
                <span className="max-sm:sr-only">Edit</span>
              </Link>
            ) : null}
            {can.revise ? reviseButton(status === "expired" || status === "declined" ? "btn-primary" : "") : null}
            {can.send ? (
              <SendQuoteButton
                action={sendQuoteByEmail.bind(null, id)}
                quoteNumber={quote.quoteNumber}
                from={mailbox?.email ?? null}
                canConnect={canConnect}
                to={{ name: contact?.id ? contactName(contact) : "", email: contact?.email ?? "" }}
                subject={`Quote ${quote.quoteNumber} from ${document.issuer.name}`}
                message={message}
                link={link}
                missingDetails={missingDetails}
              />
            ) : null}
          </>
        }
      />
      <Page>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid gap-4 max-lg:order-2">
            {unsure ? (
              <Notice>
                Your mailbox did not confirm that the email went. Look in its Sent folder. The client&apos;s link already
                works, so if the email is not there you can copy the link and send it yourself.
              </Notice>
            ) : null}
            {lapsed ? (
              <Notice>
                This draft was only valid until {formatDateShort(quote.validUntil)}. Edit it and choose a later
                day before you send it.
              </Notice>
            ) : null}
            {newest ? (
              <Notice>
                <Link href={`/quotes/${newest.id}`} className="link">
                  {newest.quoteNumber}
                </Link>{" "}
                has replaced this quote.
              </Notice>
            ) : revisionDraft ? (
              <Notice>
                A revision has been started:{" "}
                <Link href={`/quotes/${revisionDraft.id}`} className="link">
                  {revisionDraft.quoteNumber}
                </Link>
                , still a draft.
              </Notice>
            ) : null}
            <div className="card p-5 sm:p-8">
              <QuoteSheet document={document} headingLevel="h2" />
            </div>
          </div>

          <div className="grid gap-4 max-lg:order-1 lg:sticky lg:top-0">
            <Section title="Progress">
              <QuoteProgress found={found} />
            </Section>
            <Section title="About">
              <Facts
                items={[
                  {
                    label: "Company",
                    value: (
                      <Link href={`/organizations/${quote.organizationId}`} className="link">
                        {company}
                      </Link>
                    ),
                  },
                  {
                    label: "Deal",
                    value: (
                      <Link href={`/deals/${deal.id}`} className="link">
                        {deal.name}
                      </Link>
                    ),
                  },
                  Boolean(contact?.id) && {
                    label: "Contact",
                    value: (
                      <Link href={`/contacts/${contact?.id}`} className="link">
                        {contactName(contact ?? {})}
                      </Link>
                    ),
                  },
                  Boolean(revisionOf?.id) && {
                    label: "Revision of",
                    value: (
                      <Link href={`/quotes/${revisionOf?.id}`} className="link">
                        {revisionOf?.quoteNumber}
                      </Link>
                    ),
                  },
                ]}
              />
            </Section>
            <Section title={can.share ? "The client's link" : "More"}>
              {can.share ? (
                <div className="mb-3 grid gap-2">
                  <p className="text-[12.5px] break-all text-ink-3 select-all">{link}</p>
                  <p className="text-[12.5px] text-ink-3">
                    Opening it yourself while you are signed in does not count as the client reading it.
                  </p>
                </div>
              ) : null}
              <div className="grid gap-2 *:justify-start">
                {can.share ? <CopyLinkButton url={link} /> : null}
                {can.send ? (
                  <ConfirmButton
                    action={markSent.bind(null, id)}
                    title={`Send ${quote.quoteNumber} yourself?`}
                    description={
                      <div className="grid gap-3">
                        <p>
                          The CRM will not email anybody. This marks the quote as sent and makes its link work, so you
                          can paste the link into an email of your own. After this it cannot be edited unless you
                          withdraw it.
                        </p>
                        {missingDetails ? <MissingDetails {...missingDetails} /> : null}
                      </div>
                    }
                    confirmLabel="Mark as sent"
                    tone="primary"
                    className="btn"
                    successMessage="Marked as sent. Now copy the link and send it to the client."
                  >
                    <SendHorizontal size={15} aria-hidden />I will send it myself
                  </ConfirmButton>
                ) : null}
                <ConfirmButton
                  action={duplicate.bind(null, id)}
                  title={`Duplicate ${quote.quoteNumber}?`}
                  description="This makes a separate new draft with the same lines, for the same deal. This quote does not change."
                  confirmLabel="Duplicate"
                  tone="primary"
                  className="btn"
                >
                  <Copy size={15} aria-hidden />
                  Duplicate
                </ConfirmButton>
                {can.withdraw && quote.status !== "expired" ? (
                  <ConfirmButton
                    action={withdraw.bind(null, id)}
                    title={`Withdraw ${quote.quoteNumber}?`}
                    description="The client's link stops working straight away, and the quote goes back to being a draft that you can change and send again. Nobody is emailed."
                    confirmLabel="Withdraw quote"
                    cancelLabel="Keep it open"
                    className="btn"
                    successMessage={`${quote.quoteNumber} is a draft again`}
                  >
                    <Undo2 size={15} aria-hidden />
                    Withdraw
                  </ConfirmButton>
                ) : null}
                {can.remove ? (
                  <ConfirmButton
                    action={remove.bind(null, id)}
                    title={`Delete ${quote.quoteNumber}?`}
                    description={
                      can.share
                        ? "The quote and its lines are deleted, and the client's link stops working. The deal's timeline keeps a note that it existed. This cannot be undone."
                        : "The quote and its lines are deleted. This cannot be undone."
                    }
                    confirmLabel="Delete quote"
                    className="btn"
                  >
                    <Trash2 size={15} aria-hidden />
                    Delete
                  </ConfirmButton>
                ) : (
                  <p className="text-[12.5px] text-ink-3">An accepted quote cannot be changed or deleted.</p>
                )}
              </div>
            </Section>
          </div>
        </div>
      </Page>
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg bg-warn-bg px-4 py-3 text-warn-text">{children}</p>;
}
