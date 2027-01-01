import { describe, expect, it } from "vitest";

import { csvResponse, toCsv } from "./csv";

describe("toCsv", () => {
  it("quotes what needs quoting", () => {
    expect(toCsv(["a", "b"], [['say "hi"', "x,y"], [null, 3]])).toBe('a,b\r\n"say ""hi""","x,y"\r\n,3');
  });

  it("disarms formulas but leaves phone numbers and amounts alone", () => {
    expect(toCsv(["v"], [['=HYPERLINK("x")'], ["@SUM(1)"], ["-cmd"], ["+44 20 7946 0958"], ["-12.50"], [-5]])).toBe(
      'v\r\n"\'=HYPERLINK(""x"")"\r\n\'@SUM(1)\r\n\'-cmd\r\n+44 20 7946 0958\r\n-12.50\r\n-5',
    );
  });

  it("starts a download with a byte order mark", async () => {
    const bytes = new Uint8Array(await csvResponse("x.csv", ["é"], []).arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });
});
