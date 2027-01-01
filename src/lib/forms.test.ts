import { describe, expect, it } from "vitest";
import { z } from "zod";

import { dateField, formErrors, formValues, idField, moneyField, requiredText, textField, urlField } from "./forms";

describe("form fields", () => {
  it("accepts a form with a field missing", () => {
    const data = new FormData();
    data.set("name", " Acme ");
    const schema = z.object({ name: requiredText("Name it"), lostReason: textField() });
    expect(schema.parse(formValues(data))).toEqual({ name: "Acme" });
  });

  it("turns empty into null", () => {
    expect(textField().parse("  ")).toBeNull();
    expect(idField.parse("none")).toBeNull();
    expect(moneyField.parse("")).toBeNull();
    expect(dateField.parse("")).toBeNull();
    expect(textField().parse(undefined)).toBeUndefined();
  });

  it("takes web addresses as people type them, and only web addresses", () => {
    expect(urlField.parse("www.acme.co.uk")).toBe("https://www.acme.co.uk");
    expect(urlField.parse("http://acme.co.uk/x")).toBe("http://acme.co.uk/x");
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "acme", "mailto:a@b.c"]) {
      expect(urlField.safeParse(bad).success).toBe(false);
    }
  });

  it("reads money into pence without rounding errors", () => {
    expect(moneyField.parse("£1,234.50")).toBe(123450);
    expect(moneyField.parse("1.15")).toBe(115);
    expect(moneyField.parse("0")).toBe(0);
    for (const bad of ["-5", "1.234", "abc", "1e9", "12345678901"]) expect(moneyField.safeParse(bad).success).toBe(false);
  });

  it("asks rather than guess when a comma stands where the full stop goes", () => {
    for (const [typed, pence] of [["1,250", 125000], ["1,250.50", 125050], ["1250.5", 125050]]) expect(moneyField.parse(typed)).toBe(pence);
    for (const typed of ["12,50", "1234,50", "12,5"]) {
      expect(moneyField.safeParse(typed).error?.issues[0].message).toBe("Enter an amount, such as 12500 or 12,500.50");
    }
  });

  it("refuses dates that do not exist", () => {
    expect(dateField.parse("2027-02-28")).toBe("2027-02-28");
    for (const bad of ["2027-02-30", "20270-01-01", "0001-01-01", "28/02/2027"]) {
      expect(dateField.safeParse(bad).success).toBe(false);
    }
  });

  it("names the fields that are wrong", () => {
    const schema = z.object({ name: requiredText("Name it"), value: moneyField });
    const result = schema.safeParse({ name: "", value: "x" });
    expect(formErrors(result.error as z.ZodError)).toEqual({
      error: "Put right what is marked in red, then try again.",
      fieldErrors: { name: "Name it", value: "Enter an amount, such as 12500 or 12,500.50" },
    });
  });
});
