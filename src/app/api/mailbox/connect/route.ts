import { NextResponse } from "next/server";

import { appUrl } from "@/lib/app-url";
import { encryptSecret } from "@/lib/crypto/secrets";
import { getMyMailbox } from "@/lib/email/transports/mailbox";
import { getMicrosoftApp } from "@/lib/microsoft/config";
import { authorizeUrl, CONNECT_COOKIE, createState, createVerifier, STATE_MINUTES } from "@/lib/microsoft/oauth";
import { getCurrentWorkspace } from "@/lib/workspace/current";

/** Sends somebody to Microsoft to sign in to their own mailbox. */
export async function GET() {
  const workspace = await getCurrentWorkspace();
  if (!workspace) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  // Null in a demo workspace too, which has no mailboxes.
  const app = await getMicrosoftApp(workspace.id);
  if (!app) return NextResponse.redirect(appUrl("/settings/integrations?mailbox_problem=no_app"));

  const mailbox = await getMyMailbox(workspace.id, workspace.userId);
  const { state, nonce } = createState(workspace.userId, workspace.id);
  const verifier = createVerifier();
  const response = NextResponse.redirect(authorizeUrl(app, { state, verifier, loginHint: mailbox?.email }));
  // Ties the answer to this browser: a state that was sent to somebody else is no use to them.
  response.cookies.set(CONNECT_COOKIE, encryptSecret(JSON.stringify({ nonce, verifier })), {
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl("/").startsWith("https://"),
    path: "/api/mailbox",
    maxAge: STATE_MINUTES * 60,
  });
  response.headers.set("cache-control", "no-store");
  return response;
}
