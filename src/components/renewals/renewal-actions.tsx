"use client";

import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createRenewalDeal, renewContract, setContractOverlap } from "@/app/(app)/renewals/actions";
import { DEAL_STAGE_LABELS, type DealStage } from "@/app/(app)/deals/schema";
import { currencySign, PER_PERIOD, pricePence, yearlyPence, type ContractBillingPeriod } from "@/app/(app)/renewals/schema";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field } from "@/components/kit/form";
import { FormDialog } from "@/components/licensing/form-dialog";
import { businessDateString } from "@/lib/dates/business";
import { isClosed } from "@/lib/deals/transition";
import { formatDateShort, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const TOUCH = "pointer-coarse:h-10";
const amount = (pence: number | null) => (pence == null ? "" : (pence / 100).toFixed(2));

export type RenewalDeal = { id: string; name: string; stage: DealStage; valuePence: number | null; currency: string };

/**
 * Starts the next term. Suggests one as long as the last, at the price on the
 * renewal deal if that has changed, or else the same price.
 */
export function RenewButton({
  contract,
  next,
  deal,
  startOpen = false,
  className = "btn",
}: {
  contract: {
    id: string;
    name: string;
    version: string;
    valuePence: number | null;
    currency: string;
    billingPeriod: ContractBillingPeriod;
  };
  next: { start: string; end: string };
  /** The deal for this renewal, if there is one. */
  deal: RenewalDeal | null;
  /** Open when the page does: `?renew=1`, from a renewal deal that has been won. */
  startOpen?: boolean;
  className?: string;
}) {
  // Or a reload after renewing would offer to renew it once more.
  useEffect(() => {
    if (startOpen) window.history.replaceState(null, "", window.location.pathname);
  }, [startOpen]);

  const period = contract.billingPeriod;
  const agreed =
    deal?.valuePence &&
    deal.stage !== "lost" &&
    period !== "one_off" &&
    deal.currency === contract.currency &&
    deal.valuePence !== yearlyPence(contract.valuePence, period)
      ? deal.valuePence
      : null;
  const openDeal = deal && !isClosed(deal.stage) ? deal : null;

  return (
    <FormDialog
      trigger="Renew"
      triggerClassName={cn(className, TOUCH)}
      startOpen={startOpen}
      title={`Renew ${contract.name}`}
      description={`The new term starts on ${formatDateShort(next.start)}. ${
        next.start > businessDateString() ? "Until then the current one goes on counting, and it" : "The one it replaces"
      } stays in the contract's history.`}
      submitLabel="Renew contract"
      action={renewContract.bind(null, contract.id, contract.version)}
      onDone={() => toast.success(`${contract.name} renewed`)}
    >
      {(errors) => (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field label="Ends on" htmlFor="renew-end" error={errors.endDate}>
            <input id="renew-end" name="endDate" type="date" className="input" defaultValue={next.end} required />
          </Field>
          <Field
            label={`Price, ${PER_PERIOD[period]} (${currencySign(contract.currency)})`}
            htmlFor="renew-value"
            error={errors.valuePence}
            hint={agreed ? `From the renewal deal, which is for ${formatMoney(agreed, contract.currency)} a year.` : undefined}
          >
            <input
              id="renew-value"
              name="valuePence"
              className="input t-num"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={amount(agreed && period !== "one_off" ? pricePence(agreed, period) : contract.valuePence)}
            />
          </Field>
          {openDeal ? (
            <label className="flex items-start gap-2.5 sm:col-span-2">
              <input type="checkbox" name="winDealFrom" value={openDeal.stage} defaultChecked className="mt-1 size-4 accent-link" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                Mark its renewal deal as won too
                <span className="block text-[13px] text-ink-3">
                  {openDeal.name} is still open, at {DEAL_STAGE_LABELS[openDeal.stage]}
                  {openDeal.valuePence ? ` and worth ${formatMoney(openDeal.valuePence, openDeal.currency)}` : ""}.
                </span>
              </span>
            </label>
          ) : null}
        </div>
      )}
    </FormDialog>
  );
}

/** Opens the deal for a renewal, making it first if there is none. Asks for the value only when the contract has none. */
export function RenewalDealButton({
  contract,
  className = "btn",
}: {
  contract: { id: string; name: string; valuePence: number | null; currency: string };
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const made = useRef<string>(undefined);

  if (!contract.valuePence) {
    return (
      <FormDialog
        trigger="New renewal deal"
        triggerClassName={cn(className, TOUCH)}
        title="What is the renewal worth?"
        description={`${contract.name} has no price, so the deal needs one.`}
        submitLabel="Add deal"
        action={async (state, data) => {
          const result = await createRenewalDeal(contract.id, state, data);
          made.current = result.href;
          return result.error ? result : null;
        }}
        onDone={() => made.current && router.push(made.current)}
      >
        {(errors) => (
          <Field label={`Value over a year (${currencySign(contract.currency)})`} htmlFor="deal-value" error={errors.valuePence}>
            <input id="deal-value" name="valuePence" className="input t-num" inputMode="decimal" autoComplete="off" />
          </Field>
        )}
      </FormDialog>
    );
  }
  return (
    <button
      type="button"
      className={cn(className, TOUCH)}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await createRenewalDeal(contract.id, null, new FormData());
          if (result.href) router.push(result.href);
          else toast.error(result.error);
        })
      }
    >
      New renewal deal
    </button>
  );
}

/** Says whether a contract and a licence are the same money, when the CRM has guessed wrong. */
export function OverlapButton({
  contractId,
  answer,
  children,
}: {
  contractId: string;
  answer: "same" | "separate" | null;
  children: string;
}) {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      className={cn("btn btn-sm", TOUCH)}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await setContractOverlap(contractId, answer);
          if (result?.error) toast.error(result.error);
        })
      }
    >
      {children}
    </button>
  );
}

/** Ends a contract that will not be renewed. */
export function LapseButton({
  action,
  name,
  className = "btn",
}: {
  action: () => Promise<{ error?: string } | void>;
  name: string;
  className?: string;
}) {
  return (
    <ConfirmButton
      action={action}
      title={`Mark ${name} as lapsed?`}
      description="It stops counting as recurring revenue and moves to Ended. You can renew it or bring it back later."
      confirmLabel="Mark as lapsed"
      cancelLabel="Keep contract"
      successMessage={`${name} marked as lapsed`}
      className={cn(className, TOUCH)}
    >
      Let it lapse
    </ConfirmButton>
  );
}
