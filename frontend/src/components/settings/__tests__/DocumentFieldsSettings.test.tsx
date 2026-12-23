import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentFieldsSettings } from "../DocumentFieldsSettings";
import { answerConfirm } from "@/test/confirm";
import { ApiRequestError } from "@/lib/apiErrors";

const m = vi.hoisted(() => ({
  addNamed: vi.fn(),
  renameNamed: vi.fn(),
  deleteNamed: vi.fn(),
  addField: vi.fn(),
  updateField: vi.fn(),
  deleteField: vi.fn(),
  saveRule: vi.fn(),
  deleteRule: vi.fn(),
  reorder: vi.fn(),
  fileDetail: vi.fn<(id: number | null) => { data: undefined }>(() => ({ data: undefined })),
  rules: null as unknown[] | null,
  prefs: { files_review_tag: "" } as { files_review_tag?: string },
  updatePrefs: vi.fn(),
}));

const LISTS = {
  types: [
    { id: 1, name: "Invoice", count: 3 },
    { id: 2, name: "Contract", count: 0 },
  ],
  correspondents: [{ id: 5, name: "Example Power", count: 2 }],
  fields: [{ id: 12, name: "Status", kind: "select", options: ["Open", "Done"], currency: "", count: 4 }],
};

const RULES = [
  { id: 1, name: "Power bills", enabled: true, match_all: true, stop: false, conditions: [{ kind: "text", value: "example power" }], actions: [{ kind: "type", id: 1 }] },
  { id: 2, name: "Receipts", enabled: false, match_all: true, stop: false, conditions: [{ kind: "name", value: "receipt" }], actions: [{ kind: "type", id: 2 }] },
];

vi.mock("@/hooks/useDocFields", () => ({
  useDocLists: () => ({ data: LISTS }),
  useDocRules: () => ({ data: { rules: m.rules ?? RULES } }),
  useAddNamed: () => ({ mutate: m.addNamed, isPending: false }),
  useRenameNamed: () => ({ mutate: m.renameNamed, isPending: false }),
  useDeleteNamed: () => ({ mutate: m.deleteNamed, isPending: false }),
  useAddDocField: () => ({ mutate: m.addField, isPending: false }),
  useUpdateDocField: () => ({ mutate: m.updateField, isPending: false }),
  useDeleteDocField: () => ({ mutate: m.deleteField, isPending: false }),
  useSaveDocRule: () => ({ mutate: m.saveRule, isPending: false }),
  useDeleteDocRule: () => ({ mutate: m.deleteRule, isPending: false }),
  useReorderDocRules: () => ({ mutate: m.reorder, isPending: false }),
}));

vi.mock("@/hooks/useDisplayPreferences", () => ({
  useDisplayPreferences: () => ({ data: m.prefs }),
  useUpdateDisplayPreferences: () => ({ mutate: m.updatePrefs, isPending: false }),
}));

vi.mock("@/hooks/useTags", () => ({
  useTags: () => ({ data: { tags: [{ id: "t1", name: "Bills" }, { id: "t2", name: "To review" }] } }),
}));

vi.mock("@/hooks/useFiles", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useFiles")>()),
  useFileDetail: (id: number | null) => m.fileDetail(id),
}));

describe("Settings → Files → Document fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.rules = null;
    m.prefs = { files_review_tag: "" };
  });

  it("chooses the review tag, none by default, and a deleted one shows as none", () => {
    const { unmount } = render(<DocumentFieldsSettings />);
    const select = screen.getByLabelText("Review tag") as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["None", "Bills", "To review"]);
    fireEvent.change(select, { target: { value: "t2" } });
    expect(m.updatePrefs).toHaveBeenLastCalledWith({ files_review_tag: "t2" });
    fireEvent.change(select, { target: { value: "" } });
    expect(m.updatePrefs).toHaveBeenLastCalledWith({ files_review_tag: "" });
    unmount();
    m.prefs = { files_review_tag: "t2" };
    const again = render(<DocumentFieldsSettings />);
    expect((screen.getByLabelText("Review tag") as HTMLSelectElement).value).toBe("t2");
    again.unmount();
    m.prefs = { files_review_tag: "t-gone" };
    render(<DocumentFieldsSettings />);
    expect((screen.getByLabelText("Review tag") as HTMLSelectElement).value).toBe("");
  });

  it("shows a rule that moves to the top of My files without asking for a file 0", () => {
    m.rules = [{ id: 3, name: "To the top", enabled: true, match_all: true, stop: false, conditions: [{ kind: "name", value: "scan" }], actions: [{ kind: "move", id: 0 }] }];
    render(<DocumentFieldsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "To the top" }));
    expect(within(screen.getByTestId("doc-rule-dialog")).getByTestId("doc-rule-folder").textContent).toBe("My files");
    expect(m.fileDetail).toHaveBeenCalled();
    expect(m.fileDetail).not.toHaveBeenCalledWith(0);
  });

  it("adds, renames and deletes document types", async () => {
    render(<DocumentFieldsSettings />);
    const types = screen.getByTestId("doc-list-types");
    expect(within(types).getAllByTestId("doc-list-item").map((r) => r.textContent)).toEqual(["Invoice3 files", "Contract0 files"]);

    fireEvent.change(within(types).getByLabelText("New document type"), { target: { value: " Payslip " } });
    fireEvent.click(within(types).getByRole("button", { name: "Add" }));
    expect(m.addNamed).toHaveBeenCalledWith({ list: "types", name: "Payslip" }, expect.anything());

    fireEvent.click(within(types).getByRole("button", { name: "Rename Invoice" }));
    const name = within(types).getByLabelText("New name");
    fireEvent.change(name, { target: { value: "Bill" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(m.renameNamed).toHaveBeenCalledWith({ list: "types", id: 1, name: "Bill" }, expect.anything());

    // An unused one goes at once; one in use is asked about first.
    fireEvent.click(within(types).getByRole("button", { name: "Delete Contract" }));
    await vi.waitFor(() => expect(m.deleteNamed).toHaveBeenCalledWith({ list: "types", id: 2 }));
    fireEvent.click(within(types).getByRole("button", { name: "Delete Invoice" }));
    expect(await answerConfirm("Delete")).toContain("3 files keep their other fields");
    expect(m.deleteNamed).toHaveBeenLastCalledWith({ list: "types", id: 1 });
  });

  it("adds correspondents", () => {
    render(<DocumentFieldsSettings />);
    const list = screen.getByTestId("doc-list-correspondents");
    const input = within(list).getByLabelText("New correspondent");
    fireEvent.change(input, { target: { value: "Example Bank" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(m.addNamed).toHaveBeenCalledWith({ list: "correspondents", name: "Example Bank" }, expect.anything());
  });

  it("adds custom fields of each kind and edits a select's options", async () => {
    render(<DocumentFieldsSettings />);
    const fields = screen.getByTestId("doc-fields");
    expect(within(fields).getByTestId("doc-field-def").textContent).toContain("Choice");

    fireEvent.change(within(fields).getByLabelText("New field"), { target: { value: "Total" } });
    fireEvent.change(within(fields).getByLabelText("Kind"), { target: { value: "monetary" } });
    fireEvent.change(within(fields).getByLabelText("Currency"), { target: { value: "sek" } });
    fireEvent.click(within(fields).getByRole("button", { name: "Add" }));
    expect(m.addField).toHaveBeenCalledWith({ name: "Total", kind: "monetary", options: [], currency: "SEK" }, expect.anything());

    // A select needs its options before it can be added.
    fireEvent.change(within(fields).getByLabelText("Kind"), { target: { value: "select" } });
    const add = within(fields).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(within(fields).getByLabelText("Options, one per line"), { target: { value: "Low\n\n High \n" } });
    fireEvent.click(add);
    expect(m.addField).toHaveBeenLastCalledWith({ name: "Total", kind: "select", options: ["Low", "High"], currency: "" }, expect.anything());

    const opts = within(fields).getByLabelText("Options of Status, one per line");
    fireEvent.change(opts, { target: { value: "Open\nDone\nLate" } });
    fireEvent.blur(opts);
    expect(m.updateField).toHaveBeenCalledWith({ id: 12, patch: { options: ["Open", "Done", "Late"] } });

    fireEvent.click(within(fields).getByRole("button", { name: "Delete Status" }));
    expect(await answerConfirm("Delete")).toContain("on 4 files");
    expect(m.deleteField).toHaveBeenCalledWith(12);
  });

  it("marks a rule that names something deleted, and switches it off with its parts as they are", () => {
    const gone = { id: 4, name: "Old bills", enabled: true, match_all: true, stop: false, missing: true, conditions: [{ kind: "text", value: "bill" }], actions: [{ kind: "type", id: 99 }] };
    m.rules = [gone, { ...RULES[0], missing: false }];
    render(<DocumentFieldsSettings />);
    const rows = within(screen.getByTestId("doc-rules")).getAllByTestId("doc-rule");
    expect(within(rows[0]).getByTestId("doc-rule-missing").textContent).toBe("Points to something that no longer exists");
    expect(within(rows[1]).queryByTestId("doc-rule-missing")).toBeNull();
    fireEvent.click(within(rows[0]).getByRole("checkbox", { name: "Old bills on" }));
    expect(m.saveRule).toHaveBeenCalledWith({
      id: 4,
      body: { name: "Old bills", enabled: false, match_all: true, stop: false, conditions: gone.conditions, actions: gone.actions },
    });
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Old bills" }));
    expect(within(screen.getByTestId("doc-rule-dialog")).getByTestId("doc-rule-missing-note").textContent).toContain("no longer exists");
  });

  it("lists rules, turns one on, orders them and makes a new one", () => {
    render(<DocumentFieldsSettings />);
    const rules = screen.getByTestId("doc-rules");
    expect(within(rules).getAllByTestId("doc-rule").map((r) => r.textContent)).toEqual(["Power bills", "Receipts"]);

    fireEvent.click(within(rules).getByRole("checkbox", { name: "Receipts on" }));
    expect(m.saveRule).toHaveBeenCalledWith({ id: 2, body: expect.objectContaining({ name: "Receipts", enabled: true }) });

    fireEvent.click(within(rules).getAllByRole("button", { name: "Move down" })[0]);
    expect(m.reorder).toHaveBeenCalledWith([2, 1]);

    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    const dialog = screen.getByTestId("doc-rule-dialog");
    const save = within(dialog).getByRole("button", { name: "Save rule" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Example Power" } });
    fireEvent.change(within(dialog).getAllByLabelText("Value")[0], { target: { value: "Example Power AB" } });
    // The first action sets a document type; pick it.
    fireEvent.change(within(dialog).getAllByLabelText("Value")[1], { target: { value: "1" } });
    fireEvent.click(save);
    expect(m.saveRule).toHaveBeenLastCalledWith(
      {
        id: undefined,
        body: {
          name: "Example Power",
          enabled: true,
          match_all: true,
          stop: false,
          conditions: [{ kind: "text", value: "Example Power AB" }],
          actions: [{ kind: "type", id: 1 }],
        },
      },
      expect.anything(),
    );
  });

  it("makes a rule that reads the payment details and sets a field from the text, and shows why one cannot be saved", () => {
    render(<DocumentFieldsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    const dialog = screen.getByTestId("doc-rule-dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Bills" } });
    fireEvent.change(within(dialog).getAllByLabelText("Value")[0], { target: { value: "faktura" } });
    // The first action: read the payment details (nothing to choose).
    fireEvent.change(within(dialog).getByLabelText("Action"), { target: { value: "payment" } });
    expect(within(dialog).getByTestId("doc-rule-action").textContent).toContain("QR codes");
    // A second: a field from the text.
    fireEvent.click(within(dialog).getByRole("button", { name: "Add action" }));
    fireEvent.change(within(dialog).getAllByLabelText("Action")[1], { target: { value: "field_text" } });
    const actions = within(dialog).getAllByTestId("doc-rule-action");
    fireEvent.change(within(actions[1]).getByLabelText("Value"), { target: { value: "12" } });
    fireEvent.change(within(actions[1]).getByTestId("doc-rule-field-regex"), { target: { value: "Kundnummer:?\\s*(\\d+)" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save rule" }));
    expect(m.saveRule).toHaveBeenLastCalledWith(
      {
        id: undefined,
        body: expect.objectContaining({
          actions: [{ kind: "payment" }, { kind: "field_text", id: 12, value: "Kundnummer:?\\s*(\\d+)" }],
        }),
      },
      expect.anything(),
    );
    // The server's refusal, in the dialog.
    const { onError } = m.saveRule.mock.calls.at(-1)![1];
    act(() => onError(new ApiRequestError({ code: "DOC_REGEX_GROUP", message: "needs a group" }, 400)));
    expect(within(dialog).getByTestId("doc-rule-error").textContent).toBe("The regular expression needs a capture group, ( ), around the value.");
  });
});
