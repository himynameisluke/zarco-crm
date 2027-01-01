import { describe, expect, it } from "vitest";

import { readBody } from "./body-limit";

const post = (body: BodyInit | null, headers?: HeadersInit) =>
  new Request("http://localhost/", { method: "POST", body, headers, duplex: "half" } as RequestInit);

describe("readBody", () => {
  it("returns what was sent, whole characters and all", async () => {
    expect(await readBody(post("£5 and ✓"), 100)).toBe("£5 and ✓");
    expect(await readBody(post(null), 100)).toBe("");
  });

  it("counts bytes, and allows exactly the limit", async () => {
    expect(await readBody(post("££"), 4)).toBe("££");
    expect(await readBody(post("£££"), 4)).toBeNull();
  });

  it("stops reading a stream that never said how long it was", async () => {
    let sent = 0;
    const endless = new ReadableStream({
      pull(controller) {
        sent++;
        controller.enqueue(new Uint8Array(1000));
      },
    });
    expect(await readBody(post(endless), 5000)).toBeNull();
    expect(sent).toBeLessThan(20);
  });
});
