import type { Metadata } from "next";

import { Page } from "@/components/kit/page";
import { Topbar } from "@/components/nav/topbar";
import { QuoteForm } from "@/components/quotes/quote-form";
import { oneParam } from "@/lib/ids";
import { lookUpDeal } from "@/lib/quotes/links";
import { ratePercent } from "@/lib/quotes/totals";
import { quoteDefaults } from "@/lib/quotes/writes";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

import { saveNewQuote } from "../actions";

export const metadata: Metadata = { title: "New quote" };

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const workspace = await requireCurrentWorkspace();
  const dealId = oneParam((await searchParams).dealId);
  const [defaults, from] = await Promise.all([quoteDefaults(workspace.id), dealId ? lookUpDeal(dealId) : null]);
  const percent = ratePercent(defaults.taxRate);

  return (
    <>
      <Topbar crumbs={[{ label: "Quotes", href: "/quotes" }, { label: "New quote" }]} />
      <Page width="narrow" className="max-w-4xl">
        <QuoteForm
          action={saveNewQuote}
          submitLabel="Save draft"
          cancelHref={from ? `/deals/${from.deal.id}` : "/quotes"}
          defaultVatPercent={String(percent || 20)}
          initial={{
            company: from?.company ?? null,
            deal: from ? { ...from.deal, companyId: from.company?.id } : null,
            contact: from?.contact ?? null,
            currency: from?.currency ?? "GBP",
            vatPercent: percent > 0 ? String(percent) : null,
            validUntil: defaults.validUntil,
            notes: null,
            terms: defaults.terms,
            lines: [],
          }}
        />
      </Page>
    </>
  );
}
