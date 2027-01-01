import { describe, expect, it } from "vitest";

import {
  customKey,
  customText,
  mergeCustom,
  parseCustomFields,
  parseOptions,
  type CustomField,
} from "./custom-fields-values";

const field = (key: string, type: CustomField["type"], options: string[] = []): CustomField => ({
  id: key,
  key,
  label: key,
  type,
  options,
});
const FIELDS = [
  field("colour", "select", ["Red", "Blue"]),
  field("seats", "number"),
  field("since", "date"),
  field("vip", "checkbox"),
  field("about", "text"),
];

function form(entries: Array<[string, string]>) {
  const data = new FormData();
  for (const [key, value] of entries) data.append(`custom.${key}`, value);
  return data;
}

describe("parseCustomFields", () => {
  it("reads each kind of field", () => {
    const { values, fieldErrors } = parseCustomFields(
      FIELDS,
      form([["colour", "Blue"], ["seats", "1,200"], ["since", "2027-02-28"], ["vip", "false"], ["vip", "true"], ["about", " <b>O'Neil</b> "]]),
    );
    expect(fieldErrors).toBeNull();
    expect(values).toEqual({ colour: "Blue", seats: 1200, since: "2027-02-28", vip: true, about: "<b>O'Neil</b>" });
  });

  it("reads numbers as spreadsheets write them, and refuses ones that could mean two things", () => {
    const seats = (typed: string) => {
      const { values, fieldErrors } = parseCustomFields(FIELDS, form([["seats", typed]]));
      return fieldErrors ? fieldErrors["custom.seats"] : values.seats;
    };
    expect(["12.5", "-3", "£1,250.50", "-£40", "£-40", "1.5E+06"].map(seats)).toEqual([12.5, -3, 1250.5, -40, -40, 1_500_000]);
    for (const typed of ["12,5", "1234,50", "1e"]) expect(seats(typed)).toBe("Enter a number, such as 1250 or 12.5");
  });

  it("leaves out a field that was not on the form, and empties one that was cleared", () => {
    const { values } = parseCustomFields(FIELDS, form([["seats", ""], ["vip", "false"]]));
    expect(values).toEqual({ seats: null, vip: false });
  });

  it("reports errors under the name of the control", () => {
    const { fieldErrors } = parseCustomFields(FIELDS, form([["colour", "Green"], ["seats", "lots"], ["since", "2027-02-30"]]));
    expect(Object.keys(fieldErrors ?? {})).toEqual(["custom.colour", "custom.seats", "custom.since"]);
  });

  it("lets a record keep a choice that is no longer on the list", () => {
    const data = form([["colour", "Mauve"]]);
    expect(parseCustomFields(FIELDS, data, { colour: "Mauve" }).fieldErrors).toBeNull();
    expect(parseCustomFields(FIELDS, data, { colour: "Red" }).fieldErrors).not.toBeNull();
  });
});

describe("mergeCustom", () => {
  it("keeps what the form did not have and drops what was emptied", () => {
    expect(mergeCustom({ a: 1, b: "x", old: "kept" }, { a: null, b: "y", c: false })).toEqual({ b: "y", old: "kept", c: false });
    expect(mergeCustom(null, { a: 0 })).toEqual({ a: 0 });
  });
});

describe("showing and naming", () => {
  it("writes values as people read them", () => {
    expect(customText(FIELDS[3], false)).toBe("No");
    expect(customText(FIELDS[1], 0)).toBe("0");
    expect(customText(FIELDS[2], "2027-07-01")).toBe("1 Jul 2027");
    expect(customText(FIELDS[4], undefined)).toBeNull();
  });

  it("makes a key that is new and safe", () => {
    expect(customKey("Café size (m²)", [])).toBe("cafe_size_m2");
    expect(customKey("Seats", ["seats", "seats_2"])).toBe("seats_3");
    expect(customKey("🎉", [])).toBe("field");
  });

  it("reads choices one to a line", () => {
    expect(parseOptions(" Red \n\nblue\nRED\r\nGreen")).toEqual(["Red", "blue", "Green"]);
  });
});
