import { CircleAlert, Eye, MousePointerClick, Reply, type LucideIcon } from "lucide-react";

import type { SendSummary } from "@/lib/email/inbox";
import { isUnconfirmed, OPEN_IS_AN_ESTIMATE } from "@/lib/email/outcome";
import { formatAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "www.acme.co.uk/pricing" for a link, short enough for a line. */
function shortLink(url: string): string {
  try {
    const { hostname, pathname, search } = new URL(url);
    const text = hostname.replace(/^www\./, "") + (pathname === "/" ? "" : pathname) + search;
    return text.length > 48 ? `${text.slice(0, 47)}…` : text;
  } catch {
    return url.slice(0, 48);
  }
}

/** What became of an email the CRM sent. Only what people did counts: mail systems open and click everything. */
export function SendResults({ send, className }: { send: SendSummary; className?: string }) {
  const lines: { icon: LucideIcon; text: React.ReactNode; tone?: string }[] = [];
  if (send.status === "failed") {
    lines.push({ icon: CircleAlert, tone: "text-crit-text", text: `Not sent. ${send.failureReason ?? ""}` });
  } else if (isUnconfirmed(send)) {
    lines.push({ icon: CircleAlert, tone: "text-warn-text", text: send.failureReason });
  } else if (send.bouncedAt) {
    lines.push({ icon: CircleAlert, tone: "text-crit-text", text: `Bounced ${formatAgo(send.bouncedAt)}. ${send.failureReason ?? ""}` });
  } else {
    if (send.repliedAt) lines.push({ icon: Reply, tone: "text-ok-text", text: `Replied ${formatAgo(send.repliedAt)}` });
    if (send.openCount > 0) {
      const times = send.openCount === 1 ? "once" : send.openCount === 2 ? "twice" : `${send.openCount} times`;
      const last = send.openCount === 1 ? "" : "last ";
      lines.push({
        icon: Eye,
        text: (
          <span title={OPEN_IS_AN_ESTIMATE}>
            Opened {times}, {last}
            {formatAgo(send.lastOpenedAt)} (estimate)
          </span>
        ),
      });
    } else if (send.trackOpens && !send.repliedAt && send.clickCount === 0) {
      lines.push({ icon: Eye, text: "Not opened yet" });
    }
    for (const link of send.links) {
      lines.push({
        icon: MousePointerClick,
        text: (
          <span title={link.url}>
            Clicked {shortLink(link.url)}
            {link.count > 1 ? ` ${link.count} times` : ""}, {formatAgo(link.last)}
          </span>
        ),
      });
    }
    if (!send.trackOpens && !send.trackClicks && !send.repliedAt) lines.push({ icon: Eye, text: "Sent without tracking" });
  }
  return (
    <ul className={cn("grid gap-x-4 gap-y-1 text-[13px] text-ink-3", className)}>
      {lines.map(({ icon: Icon, text, tone }, i) => (
        <li key={i} className={cn("flex min-w-0 items-start gap-1.5 [overflow-wrap:anywhere]", tone)}>
          <Icon size={14} className="mt-[3px] shrink-0" aria-hidden />
          <span className="min-w-0">{text}</span>
        </li>
      ))}
    </ul>
  );
}
