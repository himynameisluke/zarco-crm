import { describe, expect, it } from "vitest";

import { formErrors } from "@/lib/forms";

import { contactSchema } from "./contacts-form";
import { companySchema } from "./organizations-form";

const errorsOf = (result: { success: boolean; error?: unknown }) =>
  result.success ? {} : formErrors(result.error as Parameters<typeof formErrors>[0]).fieldErrors;

describe("the contact form", () => {
  it("needs something to call them by, and nothing else", () => {
    expect(contactSchema.safeParse({ email: "Jo@Acme.test " }).data).toMatchObject({ email: "jo@acme.test" });
    expect(errorsOf(contactSchema.safeParse({ firstName: "  ", lastName: "", email: "" }))).toEqual({
      firstName: "Give a name or an email address",
    });
  });

  it("tells an emptied field from one that was not there", () => {
    const { data } = contactSchema.safeParse({ firstName: "Jo", phone: "", organizationId: "", leadSource: "", tags: "" });
    expect(data).toMatchObject({ phone: null, organizationId: null, leadSource: null, tags: [] });
    expect(data).not.toHaveProperty("notes");
  });

  it("mends addresses and refuses ones that are not links", () => {
    expect(contactSchema.safeParse({ firstName: "Jo", linkedinUrl: "linkedin.com/in/zoe" }).data?.linkedinUrl).toBe(
      "https://linkedin.com/in/zoe",
    );
    expect(errorsOf(contactSchema.safeParse({ firstName: "Jo", linkedinUrl: "javascript:alert(1)", email: "nope" }))).toEqual({
      linkedinUrl: "That is not a web address",
      email: "That is not an email address",
    });
  });

  it("takes names as people write them, up to 200 characters", () => {
    for (const firstName of ['O"Neil', "Zoë 🎉", "<b>Bold</b>", "x".repeat(200)]) {
      expect(contactSchema.safeParse({ firstName }).data?.firstName).toBe(firstName);
    }
    expect(contactSchema.safeParse({ firstName: "x".repeat(201) }).success).toBe(false);
  });
});

describe("the company form", () => {
  it("counts employees in whole numbers, and does not guess at a comma", () => {
    expect(companySchema.safeParse({ name: "Acme", employeeCount: "1,250" }).data?.employeeCount).toBe(1250);
    expect(companySchema.safeParse({ name: "Acme", employeeCount: " " }).data?.employeeCount).toBeNull();
    for (const employeeCount of ["12,5", "1,25", "12.5"]) {
      expect(errorsOf(companySchema.safeParse({ name: "Acme", employeeCount }))).toEqual({ employeeCount: "Enter a whole number, such as 250" });
    }
  });

  it("finds the domain in a web address", () => {
    expect(companySchema.safeParse({ name: "Acme", domain: "https://www.acme.co.uk/contact" }).data?.domain).toBe("acme.co.uk");
    expect(companySchema.safeParse({ name: "Acme", domain: "" }).data?.domain).toBeNull();
    expect(errorsOf(companySchema.safeParse({ name: " ", domain: "acme" }))).toEqual({
      name: "Give the company a name",
      domain: "That is not a domain. It looks like acme.co.uk",
    });
  });

  it("reads numbers and money as they are typed", () => {
    const { data } = companySchema.safeParse({ name: "Acme", employeeCount: "1,250", annualRevenuePence: "£1,500,000" });
    expect(data).toMatchObject({ employeeCount: 1250, annualRevenuePence: 150_000_000 });
    expect(errorsOf(companySchema.safeParse({ name: "Acme", employeeCount: "lots" }))).toHaveProperty("employeeCount");
  });
});
