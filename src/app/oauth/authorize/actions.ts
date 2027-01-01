"use server";

import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import type { FormState } from "@/lib/forms";
import { checkAuthorizeRequest, withParams, type AuthorizeParams } from "@/lib/oauth/authorize-request";
import { createCode } from "@/lib/oauth/grants";
import { redirectTarget } from "@/lib/oauth/redirect-uri";
import { rateLimit } from "@/lib/rate-limit";
import { requireCurrentWorkspace } from "@/lib/workspace/current";

/**
 * The answer to "let this assistant in?". The request is checked again from the
 * start, because it came back by way of the browser. The workspace is the one
 * the person is in now, which the page names, and is never taken from the form.
 */
export async function decide(params: AuthorizeParams, _: FormState, formData: FormData): Promise<FormState> {
  const workspace = await requireCurrentWorkspace();
  const limit = await rateLimit(`oauth-authorize:${workspace.userId}`, { limit: 20, windowSeconds: 10 * 60 });
  if (!limit.ok) return { error: "Too many attempts. Try again in a few minutes." };

  const check = await checkAuthorizeRequest(params);
  if (check.kind === "refused") return { error: check.reason };
  if (check.kind === "sendBack") redirect(check.to);

  const { client, redirectUri, codeChallenge, scope, state, resource } = check.request;
  if (formData.get("decision") !== "allow") {
    redirect(withParams(redirectUri, { error: "access_denied", error_description: "The user denied the request", state }));
  }

  const code = await createCode({
    clientId: client.id,
    userId: workspace.userId,
    workspaceId: workspace.id,
    redirectUri,
    codeChallenge,
    scope,
    resource,
  });
  await audit({
    workspaceId: workspace.id,
    actorId: workspace.userId,
    via: "web",
    clientName: client.clientName,
    action: "assistant.allowed",
    entityType: "assistant",
    entityId: client.id,
    summary: `Let in an assistant calling itself “${client.clientName}” (${redirectTarget(redirectUri).host})`,
  });
  redirect(withParams(redirectUri, { code, state }));
}
