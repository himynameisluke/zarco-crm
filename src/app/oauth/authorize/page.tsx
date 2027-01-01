import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireUser } from "@/lib/auth";
import { oneParam } from "@/lib/ids";
import { AUTHORIZE_PARAMS, checkAuthorizeRequest, type AuthorizeParams } from "@/lib/oauth/authorize-request";
import { redirectTarget } from "@/lib/oauth/redirect-uri";
import { requireCurrentWorkspace } from "@/lib/workspace/current";
import { getWorkspaceSettings } from "@/lib/workspace/settings";

import { ConsentForm } from "./consent-form";

export const metadata: Metadata = { title: "Connect an assistant" };

/**
 * Where an assistant sends somebody to be let in. Signing in comes first, so
 * that nobody can use this address to bounce a stranger to another site.
 */
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const workspace = await requireCurrentWorkspace();

  const query = await searchParams;
  const params: AuthorizeParams = {};
  for (const name of AUTHORIZE_PARAMS) {
    const value = oneParam(query[name]);
    if (value !== undefined) params[name] = value;
  }
  const check = await checkAuthorizeRequest(params);
  if (check.kind === "sendBack") redirect(check.to);
  if (check.kind === "refused") {
    return (
      <>
        <h1 className="text-lg font-semibold">This request cannot be trusted</h1>
        <p className="mt-0.5 text-ink-3">{check.reason} Nothing has been shared.</p>
      </>
    );
  }

  const { client, redirectUri } = check.request;
  const target = redirectTarget(redirectUri);
  const { assistantMaySend } = await getWorkspaceSettings(workspace.id);

  return (
    <div className="grid gap-4">
      <h1 className="text-lg font-semibold">Let an assistant into the CRM?</h1>
      <div className="rounded-lg bg-sky-soft p-3">
        <p className="text-[13px] text-ink-3">Access goes to</p>
        <p className="text-[19px] font-semibold [overflow-wrap:anywhere]">
          {target.isThisComputer ? "A program on this computer" : target.host}
        </p>
        {target.isThisComputer ? <p className="t-code text-ink-3">{target.host}</p> : null}
        <p className="mt-2 text-[13px] text-ink-3 [overflow-wrap:anywhere]">
          It calls itself &ldquo;{client.clientName}&rdquo;. Nobody has checked that name, so go by the address above.
        </p>
      </div>
      <p className="text-[13.5px]">
        {target.isThisComputer
          ? "Only allow this if you have just started connecting a program here yourself."
          : "Only allow this if you have just started connecting an assistant yourself."}
      </p>
      <div>
        <p className="text-[13.5px] font-semibold">In {workspace.name}, as you ({user.email}), it can:</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[13.5px]">
          <li>read every company, contact, deal, project, licence and invoice, and the email kept in the CRM</li>
          <li>add and change records</li>
          <li>delete records. History keeps a copy of each one</li>
          {assistantMaySend ? <li>send email and quotes to customers from your mailbox</li> : null}
        </ul>
        {assistantMaySend ? null : (
          <p className="mt-2 text-[13.5px]">It cannot send email or quotes. An admin has not allowed that.</p>
        )}
        <p className="mt-2 text-[13px] text-ink-3">
          An assistant may check with you first, but the CRM cannot make it. Disconnect it at any time in Settings, AI
          access.
        </p>
      </div>
      <ConsentForm params={params} workspaceId={workspace.id} />
    </div>
  );
}
