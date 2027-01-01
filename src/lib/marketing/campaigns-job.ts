import "server-only";

import { deliverSend } from "@/lib/email/outbound";
import type { EmailTransport } from "@/lib/email/transport";
import { getMailboxTransport } from "@/lib/email/transports/mailbox";
import { getResendTransport } from "@/lib/email/transports/resend";
import { clearIntegrationError, setIntegrationStatus } from "@/lib/integrations/store";
import type { Job } from "@/lib/jobs/types";
import { notify } from "@/lib/notifications/notify";

import {
  campaignSenderName,
  changeStatus,
  checkAndLaunch,
  dueCampaigns,
  finishIfDone,
  nextSendId,
  previewTextFor,
  sendingCampaigns,
  type Campaign,
} from "./campaigns";
import { RESEND_GAP_MS, mailboxWait, sleep } from "./pacing";

/** Leaves time in the same request for the other jobs. The next run carries on. */
const RUN_MS = 120_000;
/** This many refusals one after another mean the campaign is at fault, not the people. */
const REFUSALS_BEFORE_PAUSE = 5;
/** And this many failures to get an answer mean that Resend, or Microsoft, is down. */
const TROUBLES_BEFORE_STOP = 3;

export const campaignsJob: Job = {
  name: "campaigns",
  description: "Starts scheduled campaigns and sends the emails that are waiting",
  everyMinutes: 5,
  async run({ deadline }) {
    const stopAt = Math.min(deadline, Date.now() + RUN_MS);
    const launched = await launchDue();
    const done = new Set<string>();
    let sent = 0;
    // Looked up afresh each time round, to find one that started meanwhile.
    for (;;) {
      const campaign = (await sendingCampaigns()).find((c) => !done.has(c.id));
      if (!campaign || Date.now() >= stopAt) break;
      done.add(campaign.id);
      sent += await deliverCampaign(campaign, stopAt);
      await finishIfDone(campaign.id);
    }
    return { launched, campaigns: done.size, sent };
  },
};

async function launchDue(): Promise<number> {
  let launched = 0;
  for (const campaign of await dueCampaigns()) {
    const result = await checkAndLaunch({ campaign, actorId: null });
    if (!("error" in result)) {
      launched += 1;
      continue;
    }
    // Back to a draft, and say so: silence would look like it had gone.
    if (await changeStatus(campaign.workspaceId, campaign.id, ["scheduled"], "draft", { scheduledAt: null })) {
      await notify({
        workspaceId: campaign.workspaceId,
        userIds: [campaign.createdBy],
        kind: "sync_problem",
        title: `"${campaign.name}" was not sent`,
        body: result.error,
        href: `/campaigns/${campaign.id}`,
      });
    }
  }
  return launched;
}

/** Sends what is waiting until it is done, out of time, or stopped. Returns how many went. */
async function deliverCampaign(campaign: Campaign, stopAt: number): Promise<number> {
  const { workspaceId, mailboxId } = campaign;
  const viaMailbox = campaign.transport === "mailbox";
  let transport: EmailTransport | null = null;
  if (!viaMailbox) transport = await getResendTransport(workspaceId);
  else if (mailboxId) transport = await getMailboxTransport(workspaceId, mailboxId);
  if (!transport) {
    await pauseForProblem(campaign, viaMailbox ? "The mailbox it goes from is not connected." : "Resend is not connected.");
    return 0;
  }

  const senderName = await campaignSenderName(campaign);
  let sent = 0;
  let refusals = 0;
  let troubles = 0;
  while (Date.now() < stopAt) {
    if (viaMailbox && mailboxId) {
      const wait = await mailboxWait(mailboxId);
      if (wait === null || Date.now() + wait >= stopAt) break;
      await sleep(wait);
    }
    // After any wait, so that Pause takes effect at the next email.
    const sendId = await nextSendId(campaign.id);
    if (!sendId) break;

    const startedAt = Date.now();
    const outcome = await deliverSend(sendId, transport, {
      from: viaMailbox
        ? { ...transport.defaultFrom, name: campaign.fromName ?? transport.defaultFrom.name }
        : { email: campaign.fromEmail, name: campaign.fromName },
      replyTo: campaign.replyTo,
      previewText: await previewTextFor(campaign, senderName, sendId),
    });

    if (outcome.status === "sent") {
      sent += 1;
      if (!viaMailbox && sent === 1) await clearIntegrationError(workspaceId, "resend");
      refusals = 0;
      troubles = 0;
    } else if (outcome.status === "failed" && outcome.unsure) {
      // No answer is not a refusal. But to ask on while nobody answers would leave everyone in doubt.
      if (++troubles >= TROUBLES_BEFORE_STOP) {
        await pauseForProblem(campaign, `${viaMailbox ? "Microsoft" : "Resend"} did not say whether the last ${troubles} emails went. Look in ${viaMailbox ? "Sent Items" : "Resend"} before you resume.`);
        break;
      }
    } else if (outcome.status === "failed" && !outcome.refused) {
      refusals += 1;
      if (refusals >= REFUSALS_BEFORE_PAUSE) {
        await pauseForProblem(campaign, `${refusals} emails in a row were turned away. The last answer was: ${outcome.error}`);
        break;
      }
    } else if (outcome.status === "retry") {
      if (outcome.blocked === "account") {
        if (!viaMailbox) await setIntegrationStatus(workspaceId, "resend", "error", outcome.error);
        await pauseForProblem(campaign, outcome.error);
        break;
      }
      if (outcome.blocked === "limit") {
        const wait = outcome.retryAfterMs ?? 1000;
        if (Date.now() + wait >= stopAt) break;
        await sleep(wait);
      } else if (++troubles >= TROUBLES_BEFORE_STOP) break;
    }
    if (!viaMailbox) await sleep(RESEND_GAP_MS - (Date.now() - startedAt));
  }
  return sent;
}

async function pauseForProblem(campaign: Campaign, problem: string) {
  if (!(await changeStatus(campaign.workspaceId, campaign.id, ["sending"], "paused"))) return;
  await notify({
    workspaceId: campaign.workspaceId,
    userIds: [campaign.createdBy],
    kind: "sync_problem",
    title: `"${campaign.name}" is paused`,
    body: problem,
    href: `/campaigns/${campaign.id}`,
  });
}
