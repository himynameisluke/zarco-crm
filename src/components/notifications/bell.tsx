"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";

import { mayLeave } from "@/components/kit/unsaved";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatAgo } from "@/lib/format";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notifications/actions";
import type { NotificationItem } from "@/lib/notifications/queries";

export function NotificationBell({ items, unread }: { items: NotificationItem[]; unread: number }) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  function open(item: NotificationItem) {
    if (item.href && !mayLeave()) return;
    if (!item.readAt) startTransition(() => markNotificationRead(item.id));
    if (item.href) router.push(item.href);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="btn btn-ghost btn-icon relative"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell size={18} />
        {unread > 0 ? (
          <span className="t-num absolute top-0.5 right-0 grid h-4 min-w-4 place-items-center rounded-full bg-petal px-1 text-[10.5px] font-bold text-ink">
            {unread > 9 ? "9+" : unread}
          </span>
        ) : null}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={6} className="w-88 max-w-[calc(100vw-1rem)]">
        {items.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13.5px] text-ink-3">
            Nothing yet. Replies, overdue invoices, licence alerts and work assigned to you show up
            here.
          </p>
        ) : (
          <>
            <DropdownMenuGroup className="max-h-[60vh] overflow-y-auto">
              {items.map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  onClick={() => open(item)}
                  className="items-start gap-2.5 py-2"
                >
                  <span
                    className="dot mt-1.5"
                    style={{ background: item.readAt ? "transparent" : "var(--blue)" }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className={item.readAt ? "flex-1" : "flex-1 font-semibold"}>
                        {item.title}
                      </span>
                      <span className="shrink-0 text-[12px] text-ink-4">{formatAgo(item.createdAt)}</span>
                    </span>
                    {item.body ? (
                      <span className="line-clamp-2 text-[12.5px] text-ink-3">{item.body}</span>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            {unread > 0 ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="justify-center font-medium text-link"
                  onClick={() => startTransition(() => markAllNotificationsRead())}
                >
                  Mark all as read
                </DropdownMenuItem>
              </>
            ) : null}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
