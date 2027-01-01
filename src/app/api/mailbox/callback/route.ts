import { after, NextResponse, type NextRequest } from "next/server";

import { appUrl } from "@/lib/app-url";
import { decryptSecret, safeEqual } from "@/lib/crypto/secrets";
import { connectMailbox } from "@/lib/email/mailboxes";
import { syncMailbox } from "@/lib/email/sync";
import { setIntegrationStatus } from "@/lib/integrations/store";
import { getMicrosoftApp } from "@/lib/microsoft/config";
import type { ConnectProblem } from "@/lib/microsoft/connect-result";
import { GraphError } from "@/lib/microsoft/graph";
import { CONNECT_COOKIE, exchangeCode, readState, TokenError } from "@/lib/microsoft/oauth";
import { readProfile } from "@/lib/microsoft/profile";
import { getCurrentWorkspace } from "@/lib/workspace/current";

export const maxDuration = 60;

/** Where Microsoft sends people back to after they have signed in. */
export async function GET(request: NextRequest) {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.redirect(appUrl("/login?next=/settings/integrations"));
  const outcome = await finish(request, workspace);
  const response = NextResponse.redirect(
    appUrl(
      "mailboxId" in outcome
        ? "/settings/integrations?mailbox=connected"
        : `/settings/integrations?mailbox_problem=${outcome.problem}`,
    ),
  );
  response.cookies.set(CONNECT_COOKIE, "", { path: "/api/mailbox", maxAge: 0 });
  // The first look at a mailbox takes a while. Settings shows how it is getting on.
  if ("mailboxId" in outcome) after(() => syncMailbox(outcome.mailboxId, Date.now() + 45_000));
  return response;
}

async function finish(
  request: NextRequest,
  workspace: { id: string; userId: string },
): Promise<{ mailboxId: string } | { problem: ConnectProblem }> {
  const query = request.nextUrl.searchParams;
  const state = readState(query.get("state") ?? "");
  const saved = readCookie(request.cookies.get(CONNECT_COOKIE)?.value);
  if (
    !state ||
    !saved ||
    !safeEqual(saved.nonce, state.nonce) ||
    state.userId !== workspace.userId ||
    state.workspaceId !== workspace.id
  ) {
    return { problem: "expired" };
  }
  const refusal = query.get("error");
  if (refusal) return { problem: refusedBecause(refusal, query.get("error_description") ?? "") };

  const app = await getMicrosoftApp(workspace.id);
  if (!app) return { problem: "no_app" };
  try {
    const tokens = await exchangeCode(app, query.get("code") ?? "", saved.verifier);
    const profile = await readProfile(tokens.accessToken);
    await setIntegrationStatus(workspace.id, "microsoft", "connected");
    const result = await connectMailbox({ workspaceId: workspace.id, userId: workspace.userId }, profile, tokens);
    return "error" in result ? { problem: result.error } : result;
  } catch (error) {
    if (error instanceof TokenError) {
      if (error.appIsWrong) await setIntegrationStatus(workspace.id, "microsoft", "error", error.message);
      return { problem: error.code === "unavailable" ? "unavailable" : error.appIsWrong ? "refused" : "expired" };
    }
    if (error instanceof GraphError) return { problem: error.isTemporary ? "unavailable" : "no_mailbox" };
    throw error;
  }
}

function readCookie(value: string | undefined): { nonce: string; verifier: string } | null {
  if (!value) return null;
  try {
    return JSON.parse(decryptSecret(value));
  } catch {
    return null;
  }
}

function refusedBecause(error: string, description: string): ConnectProblem {
  // 65001 and 90094: this tenant only lets an administrator approve apps.
  if (/AADSTS(65001|90094|900941)\b/.test(description) || error === "consent_required") return "needs_admin";
  return error === "access_denied" ? "denied" : "refused";
}
