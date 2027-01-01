import http from "node:http";
import type { AddressInfo } from "node:net";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isPublicAddress } from "./public-address";
import { askPublicAddress, createSafeFetch, safeFetch, FetchProblem, USER_AGENT } from "./safe-fetch";

// A server on this machine stands in for the internet. Every name below
// resolves through `names`, and only 127.0.0.1 is let through as well.

const html = { accept: ["text/html"] };
const names: Record<string, string[] | Error> = {};
let handler: http.RequestListener;
let seen: http.IncomingMessage[] = [];
let server: http.Server;
let port: number;
let asked: string[] = [];

const resolve = async (host: string) => {
  asked.push(host);
  const answer = names[host];
  if (answer instanceof Error) throw answer;
  if (!answer) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return answer;
};
const isAllowed = (ip: string) => ip === "127.0.0.1" || isPublicAddress(ip);
const fetchLocally = (url: string, options = html, timeoutMs = 4000) =>
  createSafeFetch({ resolve, isAllowed, portFor: () => port, timeoutMs })(url, options);
/** The real checks, with only the DNS answers made up. */
const fetchStrictly = (url: string) => createSafeFetch({ resolve, timeoutMs: 4000 })(url, html);

const kind = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (e) => e);
  expect(error).toBeInstanceOf(FetchProblem);
  return (error as FetchProblem).kind;
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push(req);
    handler(req, res);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  seen = [];
  asked = [];
  for (const name of Object.keys(names)) delete names[name];
  names["site.test"] = ["127.0.0.1"];
  handler = (_, res) => res.setHeader("content-type", "text/html").end("<title>Hello</title>");
});

describe("safeFetch", () => {
  it("returns a page and says honestly who is asking", async () => {
    const page = await fetchLocally("http://site.test/about?x=1");
    expect(page.text()).toBe("<title>Hello</title>");
    expect(seen[0].url).toBe("/about?x=1");
    expect(seen[0].headers.host).toBe("site.test");
    expect(seen[0].headers["user-agent"]).toBe(USER_AGENT);
    expect(USER_AGENT).not.toMatch(/@/);
  });

  it.each([
    "http://127.0.0.1/", "http://2130706433/", "http://0x7f000001/", "http://0x7f.1/", "http://0177.0.0.1/",
    "http://127.1/", "http://0/", "http://10.0.0.5/", "http://192.168.0.1/", "http://169.254.169.254/latest/meta-data/",
    "http://100.100.100.200/", "http://[::1]/", "http://[::]/", "http://[::ffff:127.0.0.1]/", "http://[::ffff:7f00:1]/",
    "http://[fd00:ec2::254]/", "http://[fe80::1]/", "http://[64:ff9b::7f00:1]/", "http://①②⑦.⓪.⓪.①/",
  ])("refuses %s", async (url) => {
    expect(await kind(safeFetch(url, html))).toBe("address");
  });

  it.each(["localhost", "localhost.", "metadata.google.internal", "intranet.acme.test"])(
    "refuses the name %s when it leads inside",
    async (host) => {
      names[host] = [host.startsWith("localhost") ? "127.0.0.1" : "169.254.169.254"];
      expect(await kind(fetchStrictly(`http://${host}/`))).toBe("address");
    },
  );

  it("refuses a name whose answers mix public and private", async () => {
    names["mixed.test"] = ["93.184.216.34", "10.0.0.1"];
    expect(await kind(fetchStrictly("http://mixed.test/"))).toBe("address");
    names["mixed6.test"] = ["93.184.216.34", "::1"];
    expect(await kind(fetchStrictly("https://mixed6.test/"))).toBe("address");
  });

  it("asks for the name once, so the answer cannot change after the check", async () => {
    let answers = 0;
    const rebinding = async () => (answers++ === 0 ? ["127.0.0.1"] : ["10.0.0.1"]);
    const page = await createSafeFetch({ resolve: rebinding, isAllowed, portFor: () => port })("http://rebind.test/", html);
    expect(page.text()).toContain("Hello");
    expect(answers).toBe(1);
  });

  it.each(["ftp://site.test/", "file:///etc/passwd", "javascript:alert(1)", "gopher://site.test/", "not a url", "http://", "http://user:pw@site.test/"])(
    "refuses %s",
    async (url) => expect(await kind(fetchLocally(url))).toBe("address"),
  );

  it.each(["http://site.test:22/", "http://site.test:8080/", "https://site.test:6379/"])("refuses the port in %s", async (url) => {
    names["site.test"] = ["93.184.216.34"];
    expect(await kind(fetchStrictly(url))).toBe("address");
  });

  it.each([
    "http://169.254.169.254/latest/meta-data/", "http://127.0.0.1:5432/", "http://[::ffff:10.0.0.1]/", "//10.0.0.1/", "http://inside.test/",
  ])("refuses a redirect to %s", async (location) => {
    names["inside.test"] = ["10.1.2.3"];
    const strictAfterFirst = createSafeFetch({
      resolve,
      // Only the first server is let through: everything after it gets the real rules.
      isAllowed: (ip) => (ip === "127.0.0.1" && seen.length === 0) || isPublicAddress(ip),
      portFor: () => port,
    });
    handler = (_, res) => res.writeHead(302, { location }).end();
    expect(await kind(strictAfterFirst("http://site.test/", html))).toBe("address");
    expect(seen).toHaveLength(1);
  });

  it("refuses a redirect to another kind of address", async () => {
    handler = (_, res) => res.writeHead(302, { location: "file:///etc/passwd" }).end();
    expect(await kind(fetchLocally("http://site.test/"))).toBe("address");
  });

  it("follows three redirects, checking each name, and no more", async () => {
    names["next.test"] = ["127.0.0.1"];
    handler = (req, res) => {
      const n = Number(new URL(req.url!, "http://x").searchParams.get("n") ?? 0);
      if (n < 3) res.writeHead(301, { location: `http://next.test/?n=${n + 1}` }).end();
      else res.setHeader("content-type", "text/html").end("done");
    };
    const page = await fetchLocally("http://site.test/");
    expect(page.text()).toBe("done");
    expect(page.url.href).toBe("http://next.test/?n=3");
    expect(asked).toEqual(["site.test", "next.test", "next.test", "next.test"]);

    handler = (_, res) => res.writeHead(302, { location: "/again" }).end();
    seen = [];
    expect(await kind(fetchLocally("http://site.test/"))).toBe("redirects");
    expect(seen).toHaveLength(4);
  });

  it("keeps the first megabyte of a huge page", async () => {
    handler = (_, res) => res.setHeader("content-type", "text/html").end(Buffer.alloc(5 * 1024 * 1024, "a"));
    const page = await fetchLocally("http://site.test/");
    expect(page.truncated).toBe(true);
    expect(page.body.length).toBe(1024 * 1024);
  });

  it("does not let a small compressed page unpack into a huge one", async () => {
    handler = (_, res) =>
      res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(50 * 1024 * 1024)));
    const page = await fetchLocally("http://site.test/");
    expect(page.truncated).toBe(true);
    expect(page.body.length).toBe(1024 * 1024);
  });

  it("reads compressed pages, and says so when one is damaged", async () => {
    handler = (_, res) => res.writeHead(200, { "content-type": "text/html", "content-encoding": "br" }).end(brotliCompressSync("bonjour"));
    expect((await fetchLocally("http://site.test/")).text()).toBe("bonjour");
    handler = (_, res) => res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" }).end("not gzip");
    expect(await kind(fetchLocally("http://site.test/"))).toBe("unreadable");
  });

  it("gives up on a slow site, a slow page and slow DNS", async () => {
    handler = () => {};
    expect(await kind(fetchLocally("http://site.test/", html, 300))).toBe("timeout");
    handler = (_, res) => void res.writeHead(200, { "content-type": "text/html" }).write("<title>");
    expect(await kind(fetchLocally("http://site.test/", html, 300))).toBe("timeout");
    const stuck = createSafeFetch({ resolve: () => new Promise(() => {}), timeoutMs: 50 });
    expect(await kind(stuck("http://site.test/", html))).toBe("timeout");
  });

  it("takes only the kinds of file the caller can use", async () => {
    handler = (_, res) => res.setHeader("content-type", "application/pdf").end("%PDF");
    expect(await kind(fetchLocally("http://site.test/"))).toBe("type");
    handler = (_, res) => res.setHeader("content-type", "image/png").end("png");
    expect((await fetchLocally("http://site.test/", { accept: ["image/"] })).contentType).toBe("image/png");
  });

  it("explains a missing site, a missing page and a refused connection", async () => {
    expect(await kind(fetchLocally("http://nowhere.test/"))).toBe("dns");
    handler = (_, res) => res.writeHead(404).end();
    await expect(fetchLocally("http://site.test/")).rejects.toMatchObject({ kind: "status", status: 404 });
    handler = (req) => req.socket.destroy();
    expect(await kind(fetchLocally("http://site.test/"))).toBe("connection");
  });
});

describe("askPublicAddress", () => {
  const options = (timeoutMs = 4000) => ({
    accept: ["application/json"],
    headers: { authorization: "Bearer a-key" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const askLocally = (url: string, timeoutMs?: number) =>
    askPublicAddress(url, options(timeoutMs), { resolve, isAllowed, portFor: () => port });

  it("sends the headers it is given and hands back the answer, whatever its status", async () => {
    handler = (_, res) => res.writeHead(404, { "content-type": "application/json", "content-encoding": "gzip" }).end(gzipSync("{}"));
    const response = await askLocally("http://site.test/overview");
    expect([response.status, await response.text()]).toEqual([404, "{}"]);
    expect(seen[0].headers).toMatchObject({ authorization: "Bearer a-key", host: "site.test", accept: "application/json" });
  });

  it("hands back a redirect instead of following it", async () => {
    handler = (_, res) => res.writeHead(302, { location: "http://other.test/" }).end();
    const response = await askLocally("http://site.test/");
    expect([response.status, response.headers.get("location")]).toEqual([302, "http://other.test/"]);
    expect(seen).toHaveLength(1);
  });

  it("copes with an answer that has no body", async () => {
    handler = (_, res) => res.writeHead(204).end();
    expect((await askLocally("http://site.test/")).status).toBe(204);
  });

  it("gives up on an answer that stalls", async () => {
    handler = (_, res) => void res.writeHead(200).write("{");
    const response = await askLocally("http://site.test/", 100);
    await expect(response.text()).rejects.toThrow();
  });

  it.each([["10.0.0.5"], ["127.0.0.1"], ["169.254.169.254"], ["93.184.215.14", "192.168.1.1"]])(
    "does not ask a name that leads to %s",
    async (...addresses) => {
      names["inside.test"] = addresses;
      expect(await kind(askPublicAddress("https://inside.test/", options(), { resolve }))).toBe("address");
      expect(seen).toHaveLength(0);
    },
  );
});
