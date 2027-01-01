import { describe, expect, it } from "vitest";

import { codeWords } from "@/lib/code-words";

import { describe as describeRow, recordAt, recordHref, type RecordRow } from "./records";
import { fold, RANK, rankText, sameText, searchTerms } from "./text";

describe("fold", () => {
  it.each([
    ["Zoë Müller", "zoe muller"],
    ["Zoe\u0308", "zoe"],
    ["q\u0308", "q"],
    ["O'Neill", "oneill"],
    ["O’NEILL", "oneill"],
    ["Łukasz Żak", "lukasz zak"],
    ["Q-0012", "q0012"],
    ["acme.co.uk", "acmecouk"],
    ["100% & more_", "100% & more_"],
  ])("%s becomes %s", (text, folded) => expect(fold(text)).toBe(folded));
});

describe("searchTerms", () => {
  /** The patterns are for Postgres, but these parts mean the same to both. */
  const finds = (typed: string, text: string) => searchTerms(typed)!.words.every((w) => new RegExp(w, "i").test(text));

  it.each([
    ["oneill", "Zoë O'Neill"],
    ["O’Neill zoe", "Zoë O'Neill"],
    ["ZOË", "Zoe Brown"],
    ["elodie", "ÉLODIE"],
    ["q0012", "Q-0012"],
    ["Q-12", "Q12"],
    ["jp morgan", "J.P. Morgan"],
    ["acme.co.uk", "sales@acme.co.uk"],
    ["a+b (c) [d] \\ $5 50% ^ | {x}", "a+b (c) [d] \\ $5 50% ^ | {x}"],
    ["東京", "株式会社東京"],
    ["zoe", "Zoe\u0308 written by a Mac"],
  ])("%s finds %s", (typed, text) => expect(finds(typed, text)).toBe(true));

  it.each([
    ["a.b", "axb"],
    [".*", "anything"],
    ["%", "anything"],
    ["oneil zoe", "Zoë Brown"],
  ])("%s does not find %s", (typed, text) => expect(searchTerms(typed) !== null && finds(typed, text)).toBe(false));

  it.each([null, undefined, "", "   ", "\u0000", "...", "-'-"])("finds nothing to search for in %j", (typed) =>
    expect(searchTerms(typed)).toBeNull(),
  );
  it("drops characters Postgres refuses and cuts what is far too long", () => {
    expect(searchTerms("7\u00008")?.words).toEqual(["7", "8"]);
    expect(searchTerms("7 ".repeat(50))?.words).toHaveLength(6);
    expect(searchTerms("x".repeat(5000))!.phrase.length).toBeLessThan(2000);
  });
  it.each([
    ["01708 555", "1708555"],
    ["+44 (0)1708", "1708"],
    ["+44 1708 555", "1708555"],
    ["0044 1708", "1708"],
    ["123", null],
    ["Q-0012", null],
    ["12 High Street", null],
  ])("reads %s as the phone number %s", (typed, phone) => expect(searchTerms(typed)?.phone ?? null).toBe(phone));
});

describe("sameText", () => {
  it("ignores what a search ignores, and nothing else", () => {
    expect(sameText("L'Oreal  UK", "L’Oréal UK ")).toBe(true);
    expect(sameText("Solent", "Solent Retail")).toBe(false);
  });
});

describe("rankText", () => {
  it.each([
    ["Sam", RANK.exact],
    ["SAM.", RANK.exact],
    ["Sam Okafor", RANK.firstWords],
    ["Samira Khan", RANK.start],
    ["Jo Samson", RANK.laterWord],
    ["Balsam Ltd", RANK.inside],
  ])("puts %s in its place for \"sam\"", (title, rank) => expect(rankText("sam", title)).toBe(rank));

  it("counts an address typed in full as the very thing, and words in any order", () => {
    expect(rankText("jo@acme.test", "Jo Smith", { also: "jo@acme.test", exact: ["jo@acme.test"] })).toBe(RANK.exact);
    expect(rankText("jo@acme.test", "Jo Smith", { also: "jo@acme.test.uk", exact: ["jo@acme.test.uk"] })).toBe(RANK.elsewhere);
    expect(rankText("smith jo", "Jo Smith")).toBe(RANK.everyWord);
    expect(rankText("jo acme", "Jo Smith", { also: "Acme Ltd" })).toBe(RANK.elsewhere);
  });

  it("does not match without every word, or with nothing typed", () => {
    expect([rankText("jo brown", "Jo Smith"), rankText("", "Jo"), rankText("...", "Jo")]).toEqual([null, null, null]);
  });
});

describe("records", () => {
  const id = "0b0c2c0e-1111-4222-8333-444455556666";
  const row: RecordRow = { kind: "deal", id, title: "Renewal", company: "Acme", extra: null, code: "closed_won", pence: "120050", currency: "GBP", day: null, about_type: null, about_id: null };
  it("describes each kind in words", () => {
    expect(describeRow(row)).toEqual({ kind: "deal", id, title: "Renewal", detail: "Acme · Closed won · £1,200.50", href: `/deals/${id}` });
    expect(describeRow({ ...row, kind: "thread", title: "  ", extra: "Jo", pence: null, day: "2026-07-01T23:30:00Z" })).toMatchObject({ title: "(no subject)", detail: "Jo · Acme · 2 Jul 2026", href: `/inbox/${id}` });
    expect(describeRow({ ...row, kind: "task", code: "todo", pence: null }).detail).toBe("To do");
    expect(describeRow({ ...row, kind: "licence", title: "Acme", code: "trial" }).detail).toBe("Trial");
  });
  it("opens a task at what it is about", () => {
    expect(recordHref({ kind: "task", id }, { type: "project", id: "p" })).toBe("/projects/p");
    expect(recordHref({ kind: "task", id }, { type: null, id: null })).toBe("/tasks?who=all");
  });
  it("knows which record a page shows", () => {
    expect(recordAt(`/organizations/${id}/edit`)).toEqual({ kind: "organization", id });
    expect(recordAt(`/inbox/${id}`)).toEqual({ kind: "thread", id });
    for (const path of ["/", "/contacts", "/contacts/new", `/settings/${id}`, `/contacts/${id}x`]) expect(recordAt(path)).toBeNull();
  });
  it("turns codes into words", () => {
    expect(["in_progress", "todo", "won", ""].map(codeWords)).toEqual(["In progress", "To do", "Won", ""]);
  });
});
