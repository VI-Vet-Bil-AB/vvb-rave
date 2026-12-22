import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const caps = vi.hoisted(() => ({ on: new Set<string>(["pgp"]) }));
const apiGet = vi.hoisted(() =>
  vi.fn(async (path: string) => {
    if (path === "/mfa/status") return { totp_enabled: false, passkey_count: 0, passkey_only: false, second_factor_count: 0 };
    if (path === "/mfa/passkeys") return { passkeys: [] };
    if (path === "/mfa/second-factor/keys") return { keys: [] };
    throw new Error(`unexpected ${path}`);
  }),
);
vi.mock("@/lib/api", () => ({ apiGet, apiPost: vi.fn(), apiDelete: vi.fn(), apiPut: vi.fn() }));
vi.mock("@/hooks/usePgp", () => ({
  useServerCapability: (cap: string) => caps.on.has(cap),
  usePgpKeys: () => ({
    data: [{ id: "k1", fingerprint: "ABCD1234ABCD1234", public_key: "pub", created_at: 1_764_000_000, identity_id: null }],
    isLoading: false,
  }),
  useStorePgpKey: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeletePgpKey: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/lib/pgp/client", () => ({ generateKey: vi.fn() }));
vi.mock("../SessionsSettings", () => ({ SessionsSettings: () => null }));
vi.mock("../SignedInHere", () => ({ SignedInHere: () => null }));

import { SecuritySettings } from "../SecuritySettings";

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}

afterEach(() => {
  caps.on = new Set(["pgp"]);
});

describe("Settings → Security: PGP keys", () => {
  it("has the PGP keys section (once a tab under My account), where search and old links land", async () => {
    render(<SecuritySettings />, { wrapper });
    expect(await screen.findByRole("heading", { name: "PGP keys" })).toBeTruthy();
    expect(document.getElementById("setting-pgp-keys")).not.toBeNull();
    expect(screen.getByText("Your keys")).toBeTruthy();
  });

  it("leaves it out where the server has no PGP", async () => {
    caps.on = new Set();
    render(<SecuritySettings />, { wrapper });
    expect(await screen.findByText("Sign-in")).toBeTruthy();
    expect(document.getElementById("setting-pgp-keys")).toBeNull();
  });
});
