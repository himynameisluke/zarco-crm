import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const transport = vi.hoisted(() => ({
  name: "mailbox" as const,
  defaultFrom: { email: "us@zarco.test", name: null },
  idempotent: false,
  send: vi.fn(),
}));
vi.mock("@/lib/email/transports/mailbox", () => ({ getMailboxTransport: async () => transport }));

import { db } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { one, testDatabase, testWorkspace, type TestWorkspace } from "@/lib/db/workspace.fixture";

import { decideQuote } from "./decide";
import { documentHash } from "./document";
import { loadQuoteDocument } from "./queries";
import { emailQuote } from "./send";

describe.skipIf(!testDatabase)("sending a revision, against a real database", () => {
  let ws: TestWorkspace;
  let deal: typeof t.deals.$inferSelect;
  let original: typeof t.quotes.$inferSelect;
  let revision: typeof t.quotes.$inferSelect;

  const quote = async (values: Partial<typeof t.quotes.$inferInsert>) => {
    const made = await one(
      db
        .insert(t.quotes)
        .values({
          workspaceId: ws.id, organizationId: deal.organizationId!, dealId: deal.id, quoteNumber: `Q-${randomUUID().slice(0, 8)}`,
          subtotalPence: 400_000, totalPence: 480_000, taxRate: "0.2000", ...values,
        })
        .returning(),
    );
    await db.insert(t.quoteLineItems).values({ workspaceId: ws.id, quoteId: made.id, description: "Work", quantity: "1", unitPricePence: made.subtotalPence, totalPence: made.subtotalPence });
    return made;
  };
  const now = async (q: { id: string }) => one(db.select().from(t.quotes).where(eq(t.quotes.id, q.id)));
  const accept = async (q: { id: string; publicToken: string }) =>
    decideQuote(
      q.publicToken,
      { decision: "accepted", name: "Jo Client", email: "jo@client.test", agreed: "yes" },
      { shownHash: documentHash((await loadQuoteDocument(q.id))!), ip: "", userAgent: "" },
    );
  const send = () =>
    emailQuote({ workspaceId: ws.id, userId: ws.userId, via: "web" }, revision.id, {
      toName: null, toEmail: "jo@client.test", contactId: null, subject: "Quote", message: "Hello",
    });

  beforeEach(async () => {
    transport.send.mockReset();
    ws = await testWorkspace();
    const company = await one(db.insert(t.organizations).values({ workspaceId: ws.id, name: "Acme" }).returning());
    deal = await one(
      db.insert(t.deals).values({ workspaceId: ws.id, name: "Acme", stage: "proposal", organizationId: company.id, valuePence: 500_000 }).returning(),
    );
    await db.insert(t.mailboxes).values({
      workspaceId: ws.id, userId: ws.userId, email: `${randomUUID()}@zarco.test`, tokensEnc: "x", tokenExpiresAt: new Date(), status: "active",
    });
    original = await quote({ status: "viewed", sentAt: new Date(), viewedAt: new Date(), createdBy: ws.userId });
    revision = await quote({ status: "draft", revisionOfId: original.id, subtotalPence: 450_000, totalPence: 540_000, createdBy: ws.userId });
  });

  it("closes the original before the mail goes, so that only one can be accepted", async () => {
    let during: Awaited<ReturnType<typeof accept>> | null = null;
    transport.send.mockImplementation(async () => {
      during = await accept(original);
      return { ok: true };
    });
    expect(await send()).toMatchObject({ quote: { status: "sent" } });
    expect(during).toMatchObject({ ok: false, changed: true });
    expect([(await now(original)).status, (await now(revision)).status]).toEqual(["expired", "sent"]);
  });

  it("opens the original again when the mail certainly did not go", async () => {
    transport.send.mockResolvedValue({ ok: false, error: "Mailbox full", retryable: false });
    expect(await send()).toMatchObject({ error: expect.stringContaining("still a draft") });
    expect([(await now(original)).status, (await now(revision)).status]).toEqual(["viewed", "draft"]);
    expect(await accept(original)).toEqual({ ok: true });
  });

  it("leaves the revision live when nobody knows whether the mail went", async () => {
    for (const unknown of [
      () => transport.send.mockRejectedValue(new Error("socket hang up")),
      () => transport.send.mockResolvedValue({ ok: false, error: "No answer", retryable: false, unsure: true }),
    ]) {
      await db.update(t.quotes).set({ status: "viewed" }).where(eq(t.quotes.id, original.id));
      await db.update(t.quotes).set({ status: "draft" }).where(eq(t.quotes.id, revision.id));
      unknown();
      expect(await send()).toMatchObject({ quote: { id: revision.id }, unsure: expect.stringContaining("Sent folder") });
      expect([(await now(original)).status, (await now(revision)).status]).toEqual(["expired", "sent"]);
    }
  });

  it("tells the owner when what was accepted is not what the deal says, and leaves the deal's value", async () => {
    await accept(original);
    const after = await one(db.select().from(t.deals).where(eq(t.deals.id, deal.id)));
    expect(after).toMatchObject({ stage: "won", valuePence: 500_000 });
    const [told] = await db
      .select({ body: t.notifications.body })
      .from(t.notifications)
      .where(and(eq(t.notifications.workspaceId, ws.id), eq(t.notifications.kind, "quote_decided")));
    expect(told.body).toContain("The deal still says £5,000.00, and what they accepted comes to £4,000.00 before VAT");
  });

  it("says nothing of the kind when they agree", async () => {
    await db.update(t.deals).set({ valuePence: null }).where(eq(t.deals.id, deal.id));
    await accept(original);
    const after = await one(db.select().from(t.deals).where(eq(t.deals.id, deal.id)));
    expect(after.valuePence).toBe(400_000);
    const [told] = await db.select({ body: t.notifications.body }).from(t.notifications).where(eq(t.notifications.workspaceId, ws.id));
    expect(told.body).not.toContain("still says");
  });
});
