import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocumentSection } from "../DocumentSection";
import { DocumentBulkDialog } from "../DocumentBulkDialog";
import { ApiRequestError } from "@/lib/apiErrors";

const m = vi.hoisted(() => ({
  patch: vi.fn(),
  readDate: vi.fn(),
  readPayment: vi.fn(),
  addNote: vi.fn(),
  deleteNote: vi.fn(),
  bulk: vi.fn(),
  nextAsn: vi.fn(),
  doc: { current: null as unknown },
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

const LISTS = {
  types: [
    { id: 1, name: "Invoice", count: 3 },
    { id: 2, name: "Receipt", count: 1 },
  ],
  correspondents: [{ id: 5, name: "Example Power", count: 2 }],
  fields: [
    { id: 10, name: "Amount", kind: "monetary", options: [], currency: "EUR", count: 1 },
    { id: 11, name: "Paid", kind: "boolean", options: [], currency: "", count: 0 },
    { id: 12, name: "Status", kind: "select", options: ["Open", "Done"], currency: "", count: 0 },
  ],
};

const doc = (over: Record<string, unknown> = {}) => ({
  file_id: 7,
  date: "2026-03-14",
  date_auto: true,
  correspondent_id: 5,
  correspondent: "Example Power",
  type_id: 1,
  doc_type: "Invoice",
  asn: null,
  fields: [{ field_id: 10, value: "120.50", currency: "EUR" }],
  notes: [{ id: 3, body: "Paid by card", author: "alex@example.com", created_at: 1767225600 }],
  payment_auto: [],
  ...over,
});

vi.mock("@/hooks/useDocFields", () => ({
  useDocLists: () => ({ data: LISTS }),
  useFileDocument: () => ({ data: m.doc.current }),
  usePatchDocument: () => ({ mutate: m.patch, isPending: false }),
  useReadDocumentDate: () => ({ mutate: m.readDate, isPending: false }),
  useReadPaymentDetails: () => ({ mutate: m.readPayment, isPending: false }),
  useAddDocNote: () => ({ mutate: m.addNote, isPending: false }),
  useDeleteDocNote: () => ({ mutate: m.deleteNote, isPending: false }),
  useBulkDocument: () => ({ mutate: m.bulk, isPending: false }),
  fetchNextAsn: m.nextAsn,
}));

vi.mock("sonner", () => ({ toast: { success: m.toastSuccess, error: m.toastError, info: vi.fn() } }));

const section = () => screen.getByTestId("file-document");

describe("the Document section of a file's details", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.doc.current = doc();
  });

  it("shows the file's date, correspondent, type, fields and notes", () => {
    render(<DocumentSection fileId={7} />);
    expect((screen.getByLabelText("Date") as HTMLInputElement).value).toBe("2026-03-14");
    expect(screen.getByTestId("doc-date-hint").textContent).toBe("Read from the text.");
    expect((screen.getByLabelText("Correspondent") as HTMLInputElement).value).toBe("Example Power");
    expect((screen.getByLabelText("Document type") as HTMLSelectElement).value).toBe("1");
    expect((screen.getByLabelText("Amount") as HTMLInputElement).value).toBe("120.50");
    expect(within(section()).getByText("EUR")).toBeTruthy();
    expect(screen.getAllByTestId("doc-field")).toHaveLength(1);
    expect(screen.getByTestId("doc-note").textContent).toContain("Paid by card");
    expect(screen.getByTestId("doc-note").textContent).toContain("alex@example.com");
  });

  it("searches Files for the correspondent and the type, quoted when they have spaces", () => {
    const onFilter = vi.fn();
    m.doc.current = doc({ doc_type: "Utility bill" });
    render(<DocumentSection fileId={7} onFilter={onFilter} />);
    fireEvent.click(screen.getByRole("button", { name: "Show all files from Example Power" }));
    expect(onFilter).toHaveBeenLastCalledWith('correspondent:"Example Power"');
    fireEvent.click(screen.getByRole("button", { name: "Show all files of the type Utility bill" }));
    expect(onFilter).toHaveBeenLastCalledWith('doctype:"Utility bill"');
  });

  it("has no search buttons without a value, or without onFilter", () => {
    m.doc.current = doc({ correspondent: null, correspondent_id: null, type_id: null, doc_type: null });
    const { unmount } = render(<DocumentSection fileId={7} onFilter={vi.fn()} />);
    expect(screen.queryAllByTestId("doc-filter")).toHaveLength(0);
    unmount();
    m.doc.current = doc();
    render(<DocumentSection fileId={7} />);
    expect(screen.queryAllByTestId("doc-filter")).toHaveLength(0);
  });

  it("saves each change on its own", () => {
    render(<DocumentSection fileId={7} />);
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-04-01" } });
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { date: "2026-04-01" } });

    // The year as it is typed (a browser's date field passes each step): not saved.
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "0002-04-01" } });
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "0202-04-01" } });
    expect(m.patch).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "2" } });
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { type_id: 2 } });
    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "" } });
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { type_id: null } });

    // A text field saves when it is left, and only when it changed.
    const corr = screen.getByLabelText("Correspondent");
    fireEvent.blur(corr);
    expect(m.patch).toHaveBeenCalledTimes(3);
    fireEvent.change(corr, { target: { value: "  Example Water " } });
    fireEvent.keyDown(corr, { key: "Enter" });
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { correspondent: "Example Water" } });

    const amount = screen.getByLabelText("Amount");
    fireEvent.change(amount, { target: { value: "" } });
    fireEvent.blur(amount);
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { fields: [{ field_id: 10, value: null, currency: undefined }] } });
  });

  it("adds a field, sets it and removes another", () => {
    render(<DocumentSection fileId={7} />);
    fireEvent.change(screen.getByLabelText("Add field"), { target: { value: "12" } });
    const status = screen.getByLabelText("Status");
    fireEvent.change(status, { target: { value: "Done" } });
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { fields: [{ field_id: 12, value: "Done", currency: undefined }] } });

    fireEvent.click(screen.getByRole("button", { name: "Remove Amount" }));
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { fields: [{ field_id: 10, value: null }] } });
  });

  it("gives the next free ASN and reads the date again", async () => {
    m.nextAsn.mockResolvedValue(42);
    render(<DocumentSection fileId={7} />);
    fireEvent.click(screen.getByRole("button", { name: "Next free number" }));
    await vi.waitFor(() => expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { asn: 42 } }));

    fireEvent.click(screen.getByRole("button", { name: "Read the date from the text" }));
    expect(m.readDate).toHaveBeenCalledWith(7, expect.anything());
    const { onError } = m.readDate.mock.calls[0][1];
    onError(new ApiRequestError({ code: "DOC_NO_DATE", message: "No date" }, 422));
    expect(m.toastError).toHaveBeenCalledWith("No date found in the file's text.");
  });

  it("reads the payment details again, in the language shown, and marks the fields read from the file", () => {
    m.doc.current = doc({
      fields: [
        { field_id: 10, value: "120.50", currency: "EUR" },
        { field_id: 12, value: "Open", currency: "" },
      ],
      payment_auto: [10],
    });
    render(<DocumentSection fileId={7} />);
    const auto = screen.getAllByTestId("doc-field-auto");
    expect(auto).toHaveLength(1);
    expect(auto[0].getAttribute("title")).toBe("Read from the file");
    expect(screen.getAllByTestId("doc-field")[0].contains(auto[0])).toBe(true);

    fireEvent.click(screen.getByTestId("doc-read-payment"));
    expect(screen.getByTestId("doc-read-payment").textContent).toBe("Read payment details");
    expect(m.readPayment).toHaveBeenCalledWith({ id: 7, lang: "en" }, expect.anything());
    const { onSuccess, onError } = m.readPayment.mock.calls[0][1];
    onSuccess();
    expect(m.toastSuccess).toHaveBeenCalledWith("Payment details read");
    onError(new ApiRequestError({ code: "DOC_NO_PAYMENT", message: "None" }, 422));
    expect(m.toastError).toHaveBeenCalledWith("No payment details found in the file.");
  });

  it("hides the next-number button when the file has an ASN, and tells when there is no date", () => {
    m.doc.current = doc({ asn: 17, date: null, date_auto: false });
    render(<DocumentSection fileId={7} />);
    expect((screen.getByLabelText("ASN") as HTMLInputElement).value).toBe("17");
    // Not a whole number: refused here, not sent as null (which clears it).
    for (const bad of ["12a", "1.5", "0"]) {
      fireEvent.change(screen.getByLabelText("ASN"), { target: { value: bad } });
      fireEvent.blur(screen.getByLabelText("ASN"));
    }
    expect(m.patch).not.toHaveBeenCalled();
    expect(m.toastError).toHaveBeenLastCalledWith("The ASN is a whole number from 1.");
    fireEvent.change(screen.getByLabelText("ASN"), { target: { value: "" } });
    fireEvent.blur(screen.getByLabelText("ASN"));
    expect(m.patch).toHaveBeenLastCalledWith({ id: 7, change: { asn: null } });
    expect(screen.queryByRole("button", { name: "Next free number" })).toBeNull();
    expect(screen.getByTestId("doc-date-hint").textContent).toBe("Not set: lists show when it was added.");
  });

  it("adds and deletes notes", () => {
    render(<DocumentSection fileId={7} />);
    const box = screen.getByRole("textbox", { name: "Add note" });
    fireEvent.change(box, { target: { value: "Filed in the blue binder" } });
    fireEvent.click(screen.getByRole("button", { name: "Add note" }));
    expect(m.addNote).toHaveBeenCalledWith({ id: 7, body: "Filed in the blue binder" }, expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
    expect(m.deleteNote).toHaveBeenCalledWith({ id: 7, note: 3 });
  });
});

describe("setting document fields on several files", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends only what is changed", () => {
    const onClose = vi.fn();
    render(<DocumentBulkDialog ids={[1, 2, 3]} onClose={onClose} />);
    expect(screen.getByText("Document fields of 3 files")).toBeTruthy();
    const apply = screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Correspondent"), { target: { value: " Example Bank " } });
    fireEvent.click(apply);
    expect(m.bulk).toHaveBeenCalledWith({ ids: [1, 2, 3], type_id: 2, correspondent: "Example Bank" }, expect.anything());
    m.bulk.mock.calls[0][1].onSuccess({ updated: 3 });
    expect(m.toastSuccess).toHaveBeenCalledWith("3 files updated");
    expect(onClose).toHaveBeenCalled();
  });

  it("clears the type and correspondent and sets the date", () => {
    render(<DocumentBulkDialog ids={[4]} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Document type"), { target: { value: "clear" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Clear" }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-01-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(m.bulk).toHaveBeenCalledWith({ ids: [4], type_id: null, correspondent: null, date: "2026-01-31" }, expect.anything());
  });
});
