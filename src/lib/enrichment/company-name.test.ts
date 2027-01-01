import { describe, expect, it } from "vitest";

import { coreWords, nameMatch, tidyCase, tidyPerson } from "./company-name";

describe("company names", () => {
  it("finds the words that matter", () => {
    expect(coreWords("The Ridley & Vane Architects Ltd.")).toEqual(["ridley", "and", "vane", "architects"]);
    expect(coreWords("Café Zoë Limited")).toEqual(["cafe", "zoe"]);
    expect(coreWords("Smith & Co")).toEqual(["smith", "and", "co"]);
    expect(coreWords("Limited")).toEqual(["limited"]);
    expect(coreWords("  ")).toEqual([]);
  });
  it("compares them", () => {
    expect(nameMatch("Meridian Legal", "MERIDIAN LEGAL LLP")).toBe(2);
    expect(nameMatch("Harbour FinTech Ltd", "HARBOUR FIN TECH LIMITED")).toBe(2);
    expect(nameMatch("Kestrel", "KESTREL LOGISTICS GROUP LIMITED")).toBe(1);
    expect(nameMatch("Kestrel Foods", "KESTREL LOGISTICS GROUP LIMITED")).toBe(0);
    expect(nameMatch("", "ACME LTD")).toBe(0);
  });
  it("stops shouting", () => {
    expect(tidyCase("MERIDIAN LEGAL (UK) LLP")).toBe("Meridian Legal (UK) LLP");
    expect(tidyCase("JCB SALES LTD")).toBe("JCB Sales Ltd");
    expect(tidyCase("THE BANK OF THE NORTH PLC")).toBe("The Bank of the North PLC");
    expect(tidyCase("O'NEILL'S BARS LIMITED")).toBe("O'Neill's Bars Limited");
    expect(tidyCase("easyJet plc")).toBe("easyJet plc");
  });
  it("puts people's names the right way round", () => {
    expect(tidyPerson("SMITH-JONES, Jane Anne")).toBe("Jane Anne Smith-Jones");
    expect(tidyPerson("MCDONALD, Ian")).toBe("Ian McDonald");
    expect(tidyPerson("O'NEILL, Sam")).toBe("Sam O'Neill");
    expect(tidyPerson("ACME NOMINEES LIMITED")).toBe("Acme Nominees Limited");
  });
});
