import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api", () => ({ apiGet: api.get, apiPost: api.post, apiPut: api.put, apiDelete: api.del }));

import { CHECK_CHUNK, useSearchableCheck } from "../useSearchable";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

// The server answers for at most 1000 files a check: a longer list is
// asked about in chunks, so files after the first 1000 get their menu entries too.
describe("Make searchable's check on a long list", () => {
  beforeEach(() => {
    api.post.mockReset().mockImplementation((_path: string, body: { ids: number[] }) =>
      Promise.resolve({ candidates: body.ids.filter((id) => id % 500 === 0), unknown: [], status: {}, rereadable: body.ids.filter((id) => id === 2400) }),
    );
  });

  it("asks in chunks of 1000 and merges the answers", async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => 2500 - i);
    const { result } = renderHook(() => useSearchableCheck(ids), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.candidates.size).toBe(5));
    expect([...result.current.candidates].sort((a, b) => a - b)).toEqual([500, 1000, 1500, 2000, 2500]);
    expect(result.current.rereadable.has(2400)).toBe(true);
    const sizes = api.post.mock.calls.map(([, body]) => (body as { ids: number[] }).ids.length);
    expect(sizes).toEqual([CHECK_CHUNK, CHECK_CHUNK, 500]);
    expect((api.post.mock.calls[0][1] as { ids: number[] }).ids[0]).toBe(1);
  });

  it("asks nothing for no files", async () => {
    renderHook(() => useSearchableCheck([]), { wrapper: wrapper() });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.post).not.toHaveBeenCalled();
  });
});
