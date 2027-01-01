import { describe, expect, it } from "vitest";

import { buildQuoteDocument, decidedDocument, documentHash, evidenceWithTerms, termsOf } from "./document";

const parts = {
  quote: {
    quoteNumber: "Q-0007",
    // 00:30 on 2 July in the UK.
    sentAt: new Date("2027-07-01T23:30:00Z"),
    createdAt: new Date("2027-06-01T09:00:00Z"),
    validUntil: "2027-07-31",
    currency: "GBP",
    taxRate: "0.2000",
    notes: null,
    terms: "Payment in 30 days",
    recipientName: null,
  },
  lines: [
    { description: "Support", quantity: "1.50", unitPricePence: 35 },
    { description: "A penny", quantity: "1.00", unitPricePence: 1 },
  ],
  company: "Żółw & Co",
  contact: "李小龙",
  workspaceName: "Zarco",
  settings: { legalName: "", registeredAddress: " 1 High St\nLondon ", companyNumber: "", vatNumber: "", website: "" },
};

describe("buildQuoteDocument", () => {
  const document = buildQuoteDocument(parts);

  it("works out every figure from the lines", () => {
    expect(document.lines.map((l) => l.totalPence)).toEqual([53, 1]);
    expect(document).toMatchObject({ subtotalPence: 54, taxPence: 11, totalPence: 65 });
  });

  it("is dated the UK day it was sent, or written if it has not been", () => {
    expect(document.date).toBe("2027-07-02");
    expect(buildQuoteDocument({ ...parts, quote: { ...parts.quote, sentAt: null } }).date).toBe("2027-06-01");
  });

  it("uses the workspace's name until there is a legal one", () => {
    expect(document.issuer).toMatchObject({ name: "Zarco", address: "1 High St\nLondon" });
    const settings = { ...parts.settings, legalName: "Zarco Ltd" };
    expect(buildQuoteDocument({ ...parts, settings }).issuer.name).toBe("Zarco Ltd");
  });

  it("stays addressed to whoever it was sent to", () => {
    expect(document.customer.contact).toBe("李小龙");
    const sent = { ...parts.quote, recipientName: "Ada Lovelace" };
    expect(buildQuoteDocument({ ...parts, quote: sent }).customer.contact).toBe("Ada Lovelace");
  });
});

describe("documentHash", () => {
  const document = buildQuoteDocument(parts);

  it("is the same after a trip through the database", () => {
    const stored = decidedDocument({ document: JSON.stringify(document) });
    expect(stored && documentHash(stored)).toBe(documentHash(document));
    const reordered = Object.fromEntries(Object.entries(document).reverse()) as typeof document;
    expect(documentHash(reordered)).toBe(documentHash(document));
  });

  it("changes with anything the client would read", () => {
    const hash = documentHash(document);
    expect(documentHash({ ...document, terms: "Payment in 31 days" })).not.toBe(hash);
    expect(documentHash({ ...document, lines: [...document.lines].reverse() })).not.toBe(hash);
    expect(documentHash({ ...document, totalPence: 66 })).not.toBe(hash);
  });
});

describe("evidence", () => {
  it("keeps the terms", () => {
    expect(termsOf(evidenceWithTerms("30 days"))).toBe("30 days");
    expect(evidenceWithTerms(null)).toBeNull();
    expect(termsOf(null)).toBeNull();
    expect(decidedDocument(evidenceWithTerms("30 days"))).toBeNull();
  });
});
