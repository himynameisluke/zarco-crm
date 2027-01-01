"use client";

import { useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { createRenewalDeal, renewContract, setContractOverlap } from "@/app/(app)/renewals/actions";
import { PER_PERIOD, type ContractBillingPeriod } from "@/app/(app)/renewals/schema";
import { ConfirmButton } from "@/components/kit/confirm-button";
import { Field } from "@/components/kit/form";
import { FormDialog } from "@/components/licensing/form-dialog";
import { formatDateShort } from "@/lib/format";
import { cn } from "@/lib/utils";

const TOUCH = "pointer-coarse:h-10";
const pounds = (pence: number | null) => (pence == null ? "" : (pence / 100).toFixed(2));

/** Starts the next term. Suggests one as long as the last, at the same price. */
export function RenewButton({
  contract,
  next,
  className = "btn",
}: {
  contract: { id: string; name: string; version: string; valuePence: number | null; billingPeriod: ContractBillingPeriod };
  next: { start: string; end: string };
  className?: string;
}) {
  return (
    <FormDialog
      trigger="Renew"
      triggerClassName={cn(className, TOUCH)}
      title={`Renew ${contract.name}`}
      description={`The new term starts on ${formatDateShort(next.start)}. The one it replaces stays in the contract's history.`}
      submitLabel="Renew contract"
      action={renewContract.bind(null, contract.id, contract.version)}
      onDone={() => toast.success(`${contract.name} renewed`)}
    >
      {(errors) => (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ends on" htmlFor="renew-end" error={errors.endDate}>
            <input id="renew-end" name="endDate" type="date" className="input" defaultValue={next.end} required />
          </Field>
          <Field label={`Price, ${PER_PERIOD[contract.billingPeriod]} (£)`} htmlFor="renew-value" error={errors.valuePence}>
            <input
              id="renew-value"
              name="valuePence"
              className="input t-num"
              inputMode="decimal"
              autoComplete="off"
              defaultValue={pounds(contract.valuePence)}
            />
          </Field>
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
  contract: { id: string; name: string; valuePence: number | null };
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
          <Field label="Value over a year (£)" htmlFor="deal-value" error={errors.valuePence}>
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
