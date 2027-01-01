// How connecting a mailbox ended, passed back to Settings in the address. Only
// these codes are understood, so a made-up link cannot put words on the page.

export const CONNECT_PROBLEMS = {
  no_app: "An admin has to set up Microsoft 365 first.",
  denied: "You did not finish signing in, so nothing was connected.",
  needs_admin:
    "Your Microsoft 365 administrator has to approve the app first. In Entra, open the app, choose API permissions, then Grant admin consent.",
  expired: "That took too long, or was started in another window. Try again.",
  refused: "Microsoft refused the sign-in. An admin can see why under Microsoft 365 below.",
  unavailable: "Microsoft did not answer. Try again in a minute.",
  no_mailbox: "That Microsoft account has no Exchange Online mailbox. Sign in with the one you use for work email.",
  taken: "A colleague has already connected that mailbox.",
  other_address: "You signed in with a different address from the mailbox you have connected. Disconnect that one first.",
} as const;

export type ConnectProblem = keyof typeof CONNECT_PROBLEMS;

export const connectProblem = (code: string | null): string | null =>
  code && Object.hasOwn(CONNECT_PROBLEMS, code) ? CONNECT_PROBLEMS[code as ConnectProblem] : null;
