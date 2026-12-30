import { describe, it, expect } from "vitest";
import { invoiceKey, missingTax, prepaymentsAsSales, type CheckInvoice } from "@/lib/wave-checks";

const item = (subtotal: number, account: { name: string; type: string } | null, tax = 0) => ({
  description: "Decor", quantity: 1, subtotal, account: account ? { ...account, subtype: null } : null, taxes: tax ? [{ name: "HST", amount: tax }] : [],
});
const SALES = { name: "Sales", type: "INCOME" };
const PREPAY = { name: "Customer Prepayments and Customer Credits", type: "LIABILITY" };
const inv = (o: Partial<CheckInvoice>): CheckInvoice => ({ id: "i", invoiceNumber: "747", status: "SENT", invoiceDate: "2026-11-01", customerName: "A", total: 1130, amountDue: 630, items: [], viewUrl: null, ...o });

describe("missing GST/HST", () => {
  it("flags lines with an amount and no tax; drafts and unread invoices aren't judged", () => {
    const r = missingTax([
      inv({ id: "ok", items: [item(1000, SALES, 130)] }),
      inv({ id: "bad", items: [item(1000, SALES, 130), item(200, SALES)] }),
      inv({ id: "zero", items: [item(0, SALES)] }),
      inv({ id: "draft", status: "DRAFT", items: [item(500, SALES)] }),
      inv({ id: "unread", items: null }),
    ]);
    expect(r.flagged.map((f) => [f.invoice.id, f.lines.map((l) => l.subtotal)])).toEqual([["bad", [200]]]);
    expect({ checked: r.checked, notRead: r.notRead }).toEqual({ checked: 3, notRead: 1 });
  });
});

describe("prepayments for future events booked as Sales", () => {
  const events: Record<string, string> = { a: "2027-06-12", b: "2028-05-01", c: "2026-12-31", d: "2027-01-09" };
  const ev = (i: CheckInvoice) => (events[i.id] ? { date: events[i.id], source: "order list" as const } : null);
  it("flags invoices for events after this year posted to an income account; liability postings are correct", () => {
    const r = prepaymentsAsSales([
      inv({ id: "a", items: [item(1000, SALES, 130)] }),
      inv({ id: "b", items: [item(2000, PREPAY, 260)] }),
      inv({ id: "c", items: [item(500, SALES, 65)] }), // event this year: Sales is right
      inv({ id: "d", items: [item(300, SALES, 39), item(700, PREPAY, 91)] }),
      inv({ id: "x", items: [item(100, SALES, 13)] }), // no event date known
    ], ev, "2026-12-30");
    expect(r.flagged.map((f) => [f.invoice.id, f.salesAmount, f.paid])).toEqual([["d", 300, 500], ["a", 1000, 500]]);
    expect({ future: r.future, correct: r.correct, noEventDate: r.noEventDate }).toEqual({ future: 3, correct: 1, noEventDate: 1 });
  });
  it("invoice numbers compare by digits", () => {
    expect(invoiceKey("#0747")).toBe("747");
    expect(invoiceKey("INV-747")).toBe("747");
    expect(invoiceKey(null)).toBeNull();
  });
});

import { ledgerMissingTax, ledgerPrepaymentsAsSales, type CheckLine } from "@/lib/wave-checks";
const L = (txn: string, day: string, account: string, type: string | null, credit: number, debit = 0, description = "E-transfer Rossi"): CheckLine => ({ txn, day, account, type, credit, debit, description });

describe("Wave transactions: sales without GST/HST", () => {
  it("flags a sales transaction with no tax line; a taxed one passes", () => {
    const r = ledgerMissingTax([
      L("t1", "2026-11-03", "Sales", "INCOME", 1000), L("t1", "2026-11-03", "HST Payable", "LIABILITY", 130), L("t1", "2026-11-03", "Chequing", "ASSET", 0, 1130),
      L("t2", "2026-11-05", "Sales", "INCOME", 500), L("t2", "2026-11-05", "Chequing", "ASSET", 0, 500),
    ]);
    expect(r.checked).toBe(2);
    expect(r.flagged.map((f) => [f.day, f.incomeCredit])).toEqual([["2026-11-05", 500]]);
  });
});

describe("Wave transactions: deposits for future events booked as Sales", () => {
  const bookings = [
    { id: "b27", client: "Sofia Rossi", eventDate: "2027-06-12", bookedOn: "2026-11-01", deposit: 1130, total: 9000 },
    { id: "b26", client: "Grace Kim", eventDate: "2026-12-20", bookedOn: "2026-11-01", deposit: 500, total: 4000 },
  ];
  it("matches the deposit (with its tax) inside the window; this year's events and out-of-window ones are left", () => {
    const r = ledgerPrepaymentsAsSales([
      L("t1", "2026-11-03", "Sales", "INCOME", 1000), L("t1", "2026-11-03", "HST Payable", "LIABILITY", 130),
      L("t2", "2026-11-05", "Sales", "INCOME", 500, 0, "Kim deposit"),
      L("t3", "2027-03-01", "Sales", "INCOME", 1130, 0, "Rossi"),
    ], bookings, "2026-12-30", [-14, 45]);
    expect(r.futureBookings).toBe(1);
    expect(r.flagged.map((f) => [f.day, f.booking.id, f.nameMatch])).toEqual([["2026-11-03", "b27", true]]);
  });
  it("two bookings with the same deposit and no name in the description: no guess", () => {
    const two = [...bookings, { id: "b27b", client: "Ana Ruiz", eventDate: "2027-08-08", bookedOn: "2026-11-02", deposit: 1130, total: 7000 }];
    const r = ledgerPrepaymentsAsSales([L("t1", "2026-11-03", "Sales", "INCOME", 1130, 0, "E-transfer")], two, "2026-12-30", [-14, 45]);
    expect(r.flagged).toEqual([]);
  });
});
