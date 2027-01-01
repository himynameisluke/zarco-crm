import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { lookUpDns } from "./dns";
import { emailSafety, readDmarc, readDns, readSpf, type DnsAnswers } from "./dns-read";

const answers = (over: Partial<DnsAnswers> = {}): DnsAnswers => ({ domain: "acme.example", mx: [], txt: [], dmarc: [], ...over });
const mx = (...hosts: string[]) => hosts.map((exchange, i) => ({ exchange, priority: (i + 1) * 10 }));

describe("who runs their email", () => {
  it.each([
    ["acme-example.mail.protection.outlook.com", "Microsoft 365"],
    ["acme-example.o-v1.mx.microsoft", "Microsoft 365"],
    ["ASPMX.L.GOOGLE.COM.", "Google Workspace"],
    ["smtp.google.com", "Google Workspace"],
    ["mx.zoho.eu", "Zoho Mail"],
    ["mail.acme.example", "Their own server"],
    ["mx1.obscure-host.net", "mx1.obscure-host.net"],
  ])("%s is %s", (host, name) => expect(readDns(answers({ mx: mx(host) })).emailHost).toBe(name));

  it("sees through a filter to what is behind it", () => {
    const facts = readDns(
      answers({ mx: mx("eu-smtp-inbound-1.mimecast.com"), txt: ["v=spf1 include:eu._netblocks.mimecast.com include:spf.protection.outlook.com ~all"] }),
    );
    expect(facts).toMatchObject({ emailHost: "Microsoft 365", emailFilter: "Mimecast", acceptsEmail: true, spf: "soft", tools: [] });
    expect(readDns(answers({ mx: mx("mx1-eu1.ppe-hosted.com") }))).toMatchObject({ emailHost: null, emailFilter: "Proofpoint" });
  });

  it("knows a domain that takes no mail", () => {
    expect(readDns(answers({ mx: [{ exchange: "", priority: 0 }] }))).toMatchObject({ acceptsEmail: false, emailHost: null });
    expect(readDns(answers())).toMatchObject({ acceptsEmail: false, spf: "missing", dmarc: "missing", tools: [] });
  });

  it("lists the tools that leave a record, security first and each once", () => {
    const facts = readDns(
      answers({
        txt: ["docusign=abc", "MS=ms123", "knowbe4-site-verification=x", "google-site-verification=y", "v=spf1 include:_spf.salesforce.com include:servers.mcsv.net -all", "hubspot-developer-verification=z"],
        dmarc: ["v=DMARC1; p=none; rua=mailto:abc@rua.easydmarc.com"],
      }),
    );
    expect(facts.tools.map((t) => t.name)).toEqual(["KnowBe4", "EasyDMARC", "DocuSign", "HubSpot", "Salesforce", "Mailchimp"]);
  });
});

describe("SPF and DMARC", () => {
  it.each([
    [["v=spf1 include:x -all"], "strict"],
    [["V=SPF1 include:x ~ALL"], "soft"],
    [["v=spf1 ?all"], "neutral"],
    [["v=spf1 include:x"], "neutral"],
    [["v=spf1 +all"], "open"],
    [["v=spf1 all"], "open"],
    [["v=spf1 -all", "v=spf1 ~all"], "broken"],
    [["spf1 -all", "v=spf10 -all"], "missing"],
    [["v=spf1 include:firewall.example"], "neutral"],
  ] as const)("%j is %s", (txt, policy) => expect(readSpf([...txt])).toBe(policy));

  it.each([
    ["v=DMARC1; p=reject; rua=mailto:a@b.c", "reject", null],
    ["v=DMARC1;p=quarantine;pct=25", "quarantine", 25],
    ["v=DMARC1; P=None ;", "none", null],
    ["v=DMARC1; p=rejct", "broken", null],
    ["v=DMARC1", "broken", null],
    ["dmarc please", "missing", null],
  ])("%s", (record, policy, percent) => expect(readDmarc([record])).toMatchObject({ policy, percent }));

  it("treats two DMARC records as a mistake", () => {
    expect(readDmarc(["v=DMARC1; p=reject", "v=DMARC1; p=none"]).policy).toBe("broken");
  });

  it("puts it in words", () => {
    const say = (spf: string, dmarc: string[]) => emailSafety(readDns(answers({ mx: mx("mail.acme.example"), txt: [spf], dmarc })));
    expect(say("v=spf1 -all", ["v=DMARC1; p=reject"])).toEqual({ tone: "ok", line: "Other mail systems are told to refuse fake email in their name." });
    expect(say("v=spf1 -all", ["v=DMARC1; p=reject; pct=10"])).toMatchObject({ tone: "warn", line: expect.stringContaining("only for 10%") });
    expect(say("v=spf1 ~all", ["v=DMARC1; p=none"]).tone).toBe("warn");
    expect(say("v=spf1 +all", ["v=DMARC1; p=none"])).toMatchObject({ tone: "crit", line: expect.stringContaining("anybody") });
    expect(say("", [])).toMatchObject({ tone: "crit", line: expect.stringContaining("no SPF record either") });
  });
});

describe("lookUpDns", () => {
  const none = () => Promise.reject(Object.assign(new Error(), { code: "ENODATA" }));
  const records: Record<string, string[][]> = {
    "shop.acme.co.uk": [["v=spf1 redirect=", "_spf.acme.co.uk"]],
    "_spf.acme.co.uk": [["v=spf1 include:spf.protection.outlook.com -all"]],
    "_dmarc.acme.co.uk": [["v=DMARC1; p=reject"]],
  };
  it("joins split records, follows an SPF redirect and falls back to the parent's DMARC", async () => {
    const asked: string[] = [];
    const facts = await lookUpDns("shop.acme.co.uk", {
      mx: none,
      txt: (name) => (asked.push(name), records[name] ? Promise.resolve(records[name]) : none()),
    });
    expect(facts).toMatchObject({ spf: "strict", dmarc: "reject", acceptsEmail: false });
    expect(asked).not.toContain("_dmarc.co.uk");
  });
  it("does not call a domain that does not exist unprotected", async () => {
    const gone = () => Promise.reject(Object.assign(new Error(), { code: "ENOTFOUND" }));
    await expect(lookUpDns("acme.example", { mx: gone, txt: gone })).rejects.toThrow("There is no domain called acme.example");
  });
  it("says so when DNS does not answer, which is not the same as no record", async () => {
    const broken = () => Promise.reject(Object.assign(new Error(), { code: "ETIMEOUT" }));
    await expect(lookUpDns("acme.example", { mx: broken, txt: none })).rejects.toThrow("Their DNS did not answer");
  });
});
