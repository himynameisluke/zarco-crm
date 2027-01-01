import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { QuoteForm } from "@/components/quotes/quote-form";
import { contactName } from "@/lib/crm/names";
import { formVersion } from "@/lib/forms";
import { idParam } from "@/lib/ids";
import { getQuote, loadLines } from "@/lib/quotes/queries";
import { formatQuantity, ratePercent } from "@/lib/quotes/totals";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { saveQuote } from "../../actions";

export const metadata: Metadata = { title: "Edit quote" };

export default async function EditQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const workspace = await requireCurrentWorkspace();
  const id = idParam((await params).id);
  const found = await getQuote(workspace.id, id);
  if (!found) notFound();
  const { quote, company, deal, contact } = found;
  // The client may have read it already, so its page says what can be done instead.
  if (quote.status !== "draft") redirect(`/quotes/${id}`);
  const lines = await loadLines(id);
  const percent = ratePercent(quote.taxRate);

  return (
    <>
      <Topbar
        crumbs={[
          { label: "Quotes", href: "/quotes" },
          { label: quote.quoteNumber, href: `/quotes/${id}` },
          { label: "Edit" },
        ]}
      />
      <Page width="narrow" className="max-w-4xl">
        <QuoteForm
          action={saveQuote.bind(null, id)}
          submitLabel="Save draft"
          cancelHref={`/quotes/${id}`}
          defaultVatPercent="20"
          initial={{
            company: { id: quote.organizationId, label: company },
            deal: { id: deal.id, label: deal.name, companyId: deal.organizationId },
            contact: contact?.id
              ? { id: contact.id, label: contactName(contact), companyId: contact.organizationId }
              : null,
            currency: quote.currency,
            vatPercent: percent > 0 ? String(percent) : null,
            validUntil: quote.validUntil,
            notes: quote.notes,
            terms: quote.terms,
            lines: lines.map((line) => ({
              description: line.description,
              quantity: formatQuantity(line.quantity).replaceAll(",", ""),
              unitPrice: (line.unitPricePence / 100).toFixed(2),
            })),
            version: formVersion(quote.updatedAt),
          }}
        />
      </Page>
    </>
  );
}
