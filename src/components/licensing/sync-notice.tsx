import Link from "next/link";

import { formatAgo } from "@/lib/format";
import { getIntegration } from "@/lib/integrations/store";

/** Later than this without a sync, and the figures may be wrong. The sync runs every 15 minutes. */
const STALE_MINUTES = 60;

/**
 * Says so when what is on the page is old, and why. Shows nothing when it is up
 * to date, or when the portal was never connected and there is nothing to be old.
 */
export async function SyncNotice({ workspaceId, hasData }: { workspaceId: string; hasData: boolean }) {
  const integration = await getIntegration(workspaceId, "licensing");
  if (!hasData) return null;
  const connected = Boolean(integration?.hasSecret);
  const last = integration?.lastSyncedAt ?? null;
  const stale = !last || isOlderThan(last, STALE_MINUTES);
  const failing = integration?.status === "error";
  if (connected && !stale && !failing) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-warn-bg px-4 py-3 text-warn-text">
      <p>
        {connected
          ? `These figures are from ${formatAgo(last)}. ${failing && integration?.lastError ? integration.lastError : "The last sync has not finished."}`
          : "The licensing portal is not connected, so these figures are not being updated."}
      </p>
      <Link href="/settings/integrations" className="btn btn-sm pointer-coarse:h-10">
        Check the connection
      </Link>
    </div>
  );
}

const isOlderThan = (at: Date, minutes: number) => Date.now() - at.getTime() > minutes * 60_000;
