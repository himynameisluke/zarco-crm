import Link from "next/link";

import { Pill } from "@/components/kit/pill";
import { ACCOUNT_STATUSES } from "@/lib/licensing/labels";
import type { LicenceAccount } from "@/lib/licensing/queries";

/** Where an account stands with the portal, or that it has gone from it. */
export function AccountStatus({ account }: { account: Pick<LicenceAccount, "status" | "statusReason" | "removedAt"> }) {
  if (account.removedAt) return <Pill>Gone from the portal</Pill>;
  const status = ACCOUNT_STATUSES.find((s) => s.value === account.status)!;
  return (
    <Pill tone={status.tone} title={account.statusReason ?? undefined}>
      {status.label}
    </Pill>
  );
}

/** What somebody is signed up to, in one line. */
export function planNames(account: Pick<LicenceAccount, "subscriptions">): string {
  const names = account.subscriptions.filter((s) => s.status !== "canceled").map((s) => s.plan);
  return [...new Set(names)].join(", ");
}

export function CompanyLink({ company }: { company: { id: string; name: string } }) {
  return (
    <Link href={`/organizations/${company.id}`} className="link [overflow-wrap:anywhere]">
      {company.name}
    </Link>
  );
}
