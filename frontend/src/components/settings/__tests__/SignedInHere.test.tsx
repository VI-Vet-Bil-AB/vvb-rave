import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/stores/useAuthStore";
import { SignedInHere } from "../SignedInHere";

const h = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock("@/hooks/useSignOut", () => ({ useSignOut: () => ({ signOut: h.signOut, signingOut: false }) }));
vi.mock("@/components/accounts/AddAccountModal", () => ({
  AddAccountModal: ({ open }: { open: boolean }) => (open ? <div data-testid="add-account-modal" /> : null),
}));

describe("Security → Signed in here", () => {
  beforeEach(() => {
    h.signOut.mockReset();
    useAuthStore.setState({
      accounts: [
        { id: "a", email: "alice@example.com", imapHost: "mail.example.com" },
        { id: "b", email: "bob@example.com", imapHost: "mail.example.com" },
      ] as never,
      activeAccountId: "a",
    });
  });

  it("lists the Rave accounts signed in here, signs in to another and signs out", () => {
    render(<SignedInHere />);
    const section = document.getElementById("setting-accounts")!;
    expect(within(section).getByRole("heading", { name: "Signed in here" })).toBeTruthy();
    const rows = screen.getAllByTestId("signed-in-account");
    expect(rows.map((r) => r.textContent)).toEqual(["Aalice@example.commail.example.comActive", "Bbob@example.commail.example.com"]);
    // Named so it is not mistaken for + Add on Accounts.
    fireEvent.click(screen.getByRole("button", { name: "Sign in to another Rave account" }));
    expect(screen.getByTestId("add-account-modal")).toBeTruthy();
    const out = document.getElementById("setting-sign-out")!;
    fireEvent.click(within(out).getByRole("button", { name: "Sign out all accounts" }));
    expect(h.signOut).toHaveBeenCalled();
  });
});
