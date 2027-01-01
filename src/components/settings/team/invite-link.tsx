import { Mail } from "lucide-react";

import { CopyButton } from "@/components/settings/copy-button";

/** The link for an invite, which can only be shown while it is fresh: we do not keep it. */
export function InviteLink({ link, email, workspaceName }: { link: string; email: string; workspaceName: string }) {
  const message = new URLSearchParams({
    subject: `Join ${workspaceName} on the CRM`,
    body: `Hello,\n\nHere is your link to join ${workspaceName} on the CRM. It works for 7 days, and only for this email address.\n\n${link}\n`,
  });
  // Mail apps show a plus sign as it is, rather than as a space.
  const mailto = `mailto:${encodeURIComponent(email)}?${message.toString().replaceAll("+", "%20")}`;
  return (
    <div className="grid gap-2 rounded-lg bg-ok-bg p-3" role="status">
      <p className="text-[13.5px] [overflow-wrap:anywhere]">
        <strong>Send this link to {email}.</strong> It works once, for 7 days, and only for them. It is not shown
        again, but you can always make a new one.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          readOnly
          aria-label="Invite link"
          value={link}
          onFocus={(e) => e.currentTarget.select()}
          className="input t-code min-w-0 flex-1 basis-64"
        />
        <CopyButton text={link} label="Copy link" />
        <a href={mailto} className="btn btn-sm shrink-0">
          <Mail size={14} aria-hidden />
          Write the email
        </a>
      </div>
    </div>
  );
}
