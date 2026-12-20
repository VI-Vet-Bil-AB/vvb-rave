// @vitest-environment node
/**
 * The service worker's page cache (public/sw.js): private token pages are
 * never kept, ordinary pages are still cached, and the old page cache is
 * dropped on activate.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const SCOPE = "https://mail.example.com/rave/";
const source = readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");

function worker() {
  const listeners: Record<string, (e: unknown) => void> = {};
  const pages = new Map<string, unknown>();
  const deleted: string[] = [];
  const pageCache = {
    // The worker keys pages by a URL string (pathname only) or a request.
    async match(req: string | { url: string }) {
      return pages.get(typeof req === "string" ? req : req.url);
    },
    async put(req: string | { url: string }, res: unknown) {
      pages.set(typeof req === "string" ? req : req.url, res);
    },
    async keys() {
      return [...pages.keys()].map((url) => ({ url }));
    },
  };
  const caches = {
    open: async () => pageCache,
    keys: async () => ["rave-static-v1", "rave-pages-v1", "rave-pages-v2", "rave-share-v1"],
    delete: async (name: string) => deleted.push(name),
  };
  const self = {
    registration: { scope: SCOPE },
    location: new URL(SCOPE),
    addEventListener: (type: string, fn: (e: unknown) => void) => (listeners[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const response = { ok: true, type: "basic", clone: () => response };
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  new Function("self", "caches", source)(self, caches);
  return { listeners, pages, deleted, fetchMock };
}

describe("the service worker's page cache", () => {
  it("never caches the onboarding page with its invitation token", async () => {
    const { listeners, pages, fetchMock } = worker();
    let responded: Promise<unknown> | undefined;
    listeners.fetch({
      request: { url: `${SCOPE}onboarding?token=secret`, method: "GET", mode: "navigate" },
      respondWith: (p: Promise<unknown>) => (responded = p),
    });
    expect(responded).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(pages.size).toBe(0);
  });

  it("still caches ordinary pages", async () => {
    const { listeners, pages } = worker();
    let responded: Promise<unknown> | undefined;
    listeners.fetch({
      request: { url: `${SCOPE}mail`, method: "GET", mode: "navigate" },
      respondWith: (p: Promise<unknown>) => (responded = p),
    });
    expect(responded).toBeDefined();
    await responded;
    expect([...pages.keys()]).toContain(`${SCOPE}mail`);
  });

  it("drops the old page cache on activate", async () => {
    const { listeners, deleted } = worker();
    let done: Promise<unknown> | undefined;
    listeners.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(deleted).toContain("rave-pages-v1");
    expect(deleted).not.toContain("rave-pages-v2");
  });
});
