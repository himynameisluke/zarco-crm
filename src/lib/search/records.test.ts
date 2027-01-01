import { describe, expect, it } from "vitest";

import { describe as describeRow, KIND_LABELS, RECORD_KINDS, recordAt, recordHref, type RecordRow } from "./records";

const id = "0b0c2c0e-1111-4222-8333-444455556666";
const row: RecordRow = {
  kind: "contract",
  id,
  title: "Acme support",
  company: "Acme",
  extra: null,
  code: "active",
  pence: null,
  currency: null,
  day: "2027-07-01T00:00:00Z",
  about_type: null,
  about_id: null,
};

describe("the kinds search finds", () => {
  it("describes contracts and marketing records in the words their pages use", () => {
    const detail = (change: Partial<RecordRow>) => describeRow({ ...row, company: null, day: null, ...change }).detail;
    expect(describeRow(row)).toMatchObject({ detail: "Acme · Active · ends 1 Jul 2027", href: `/renewals/${id}` });
    expect(detail({ kind: "campaign", code: "sent", day: "2027-07-01T09:00:00Z" })).toBe("Sent · 1 Jul 2027");
    expect(detail({ kind: "sequence", code: "active", extra: "After a demo" })).toBe("Running · After a demo");
    expect(detail({ kind: "list", code: "dynamic" })).toBe("Live list");
    expect(detail({ kind: "template", code: null, extra: "Good to meet you" })).toBe("Good to meet you");
  });

  it("says a quote has run out, as its own page does", () => {
    const quote = (code: string, extra: string | null) => describeRow({ ...row, kind: "quote", company: null, day: null, code, extra }).detail;
    expect(quote("sent", "2020-01-31")).toBe("Expired");
    expect(quote("viewed", "2999-01-31")).toBe("Opened");
    expect(quote("sent", null)).toBe("Sent");
    expect(quote("accepted", "2020-01-31")).toBe("Accepted");
  });

  it("knows the page of each kind, there and back", () => {
    for (const kind of RECORD_KINDS) {
      expect(KIND_LABELS[kind].many).toBeTruthy();
      if (kind === "task") continue;
      expect(recordAt(recordHref({ kind, id }))).toEqual({ kind, id });
    }
    expect(recordAt(`/campaigns/templates/${id}/edit`)).toEqual({ kind: "template", id });
    expect(recordAt(`/settings/projects/${id}`)).toBeNull();
  });
});
