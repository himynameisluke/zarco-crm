"use client";

import { useTransition } from "react";
import { toast } from "sonner";

import { takeAcceptedValue } from "@/app/(app)/deals/actions";
import { formatMoneyExact } from "@/lib/format";

type Amount = { pence: number; currency: string };

/** Puts what the client accepted on the deal, in place of what somebody typed. */
export function AcceptedValueButton({
  dealId,
  was,
  accepted,
}: {
  dealId: string;
  was: { valuePence: number | null; currency: string };
  accepted: Amount;
}) {
  const [pending, startTransition] = useTransition();
  const amount = formatMoneyExact(accepted.pence, accepted.currency);
  return (
    <button
      type="button"
      className="btn btn-sm pointer-coarse:h-10"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await takeAcceptedValue(dealId, was, accepted).catch(() => ({
            error: "The value was not changed. Check your connection and try again.",
          }));
          if (result.error) toast.error(result.error);
          else toast.success(`The deal is now worth ${amount}`);
        })
      }
    >
      Use {amount}
    </button>
  );
}
