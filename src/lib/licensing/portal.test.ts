import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { fetchOverview, PortalError, portalOrigin } from "./portal";

// A stand-in for the portal on this computer, which answers however a test wants
// and remembers every request it was sent.
let server: Server;
let url: string;
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let requests: { method?: string; path?: string; key?: string }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    requests.push({ method: req.method, path: req.url, key: req.headers.authorization });
    answer(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  requests = [];
});

const read = (key = "a-key") => fetchOverview({ url, key });
const reply = (status: number, body: string, headers: Record<string, string> = {}) => {
  answer = (_req, res) => void res.writeHead(status, headers).end(body);
};
async function problemWith(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PortalError);
  return error as PortalError;
}

describe("the portal's address", () => {
  it("is cut down to its origin, and https is assumed", () => {
    expect(portalOrigin(" https://Control.Example.co.uk/admin?x=1#y ")).toBe("https://control.example.co.uk");
    expect(portalOrigin("control.example.co.uk")).toBe("https://control.example.co.uk");
    expect(portalOrigin("http://localhost:3100/")).toBe("http://localhost:3100");
    expect(portalOrigin("http://127.0.0.1:3100")).toBe("http://127.0.0.1:3100");
  });

  it.each(["http://control.example.co.uk", "http://localhost.example.com", "ftp://example.com", "https://jo:secret@example.com", "https://portal", "not an address", "", "javascript:alert(1)"])(
    "refuses %s",
    (bad) => expect(() => portalOrigin(bad)).toThrow(PortalError),
  );
});

describe("on the live site", () => {
  beforeEach(() => void vi.stubEnv("NODE_ENV", "production"));
  afterEach(() => void vi.unstubAllEnvs());

  it.each(["http://localhost:3100", "http://127.0.0.1:3100", "https://localhost", "http://[::1]:3100"])(
    "does not take %s, which is this computer",
    (bad) => expect(() => portalOrigin(bad)).toThrow(PortalError),
  );

  it.each(["https://127.0.0.1", "https://10.0.0.5:8443", "https://169.254.169.254", "https://[::1]"])(
    "does not send the key to %s",
    async (inside) => {
      const error = await problemWith(fetchOverview({ url: inside, key: "a-key" }));
      expect(error.problem).toBe("address");
      expect(error.message).not.toContain("a-key");
    },
  );
});

describe("reading from the portal", () => {
  it("sends one GET with the key, whatever the address had on the end", async () => {
    reply(200, `{"accounts":[]}`);
    await expect(fetchOverview({ url: `${url}/api/admin/accounts/1?x=y`, key: "a-key" })).resolves.toEqual({ accounts: [] });
    expect(requests).toEqual([{ method: "GET", path: "/api/admin/overview", key: "Bearer a-key" }]);
  });

  it("does not follow a redirect, so the key goes nowhere else", async () => {
    reply(307, "", { location: `${url}/elsewhere` });
    expect((await problemWith(read())).message).toContain("sends visitors on to");
    reply(302, "", { location: "https://example.com/login" });
    expect((await problemWith(read())).message).toContain("https://example.com");
    expect(requests.map((r) => r.path)).toEqual(["/api/admin/overview", "/api/admin/overview"]);
  });

  it.each([
    [401, "key"],
    [403, "key"],
    [404, "address"],
    [500, "down"],
    [503, "down"],
  ])("explains a %i", async (status, problem) => {
    reply(status, "<h1>no</h1>");
    expect((await problemWith(read())).problem).toBe(problem);
  });

  it("explains a page that is not JSON, and an answer that was cut short", async () => {
    reply(200, "<!doctype html><title>Hello</title>");
    expect((await problemWith(read())).problem).toBe("answer");
    reply(200, `{"accounts":[{"id":"1","na`);
    expect((await problemWith(read())).problem).toBe("answer");
  });

  it("explains a connection dropped half way", async () => {
    answer = (_req, res) => {
      res.writeHead(200, { "content-length": "1000" }).write("{");
      setTimeout(() => res.destroy(), 20);
    };
    expect((await problemWith(read())).problem).toBe("down");
  });

  it("gives up on a slow answer, including one that starts and then stalls", async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(80));
    answer = () => {};
    expect((await problemWith(read())).message).toContain("took more than");
    answer = (_req, res) => void res.writeHead(200).write("{");
    expect((await problemWith(read())).message).toContain("took more than");
    spy.mockRestore();
  });

  it("stops reading an answer that is far too big", async () => {
    reply(200, "{}", { "content-length": String(1024 ** 3) });
    expect((await problemWith(read())).message).toContain("far more than expected");
    answer = (_req, res) => {
      const chunk = Buffer.alloc(1024 * 1024, 32);
      const more = () => {
        while (!res.destroyed && res.write(chunk));
        if (!res.destroyed) res.once("drain", more);
      };
      more();
    };
    expect((await problemWith(read())).message).toContain("far more than expected");
  });

  it("does not send a key that cannot be one, and never repeats it in an error", async () => {
    const error = await problemWith(read("two words\n"));
    expect(error.message).not.toContain("two words");
    expect(requests).toEqual([]);
  });

  it("says when there is nobody there", async () => {
    const error = await problemWith(fetchOverview({ url: "http://127.0.0.1:1", key: "a-key" }));
    expect(error.problem).toBe("down");
    expect(error.message).not.toContain("a-key");
  });
});
