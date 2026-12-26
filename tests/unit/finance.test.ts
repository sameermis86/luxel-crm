import { describe, it, expect } from "vitest";
import { guessMapping, parseMoney, parseDate, mapFinanceRow } from "@/lib/finance";

describe("finance import parsing", () => {
  it("reads money the way Goodshuffle exports it", () => {
    expect(parseMoney("$12,345.67")).toBe(12345.67);
    expect(parseMoney("CA$ 1,200")).toBe(1200);
    expect(parseMoney("(250.00)")).toBe(-250);
    expect(parseMoney("-80")).toBe(-80);
    expect(parseMoney("")).toBeNull();
    expect(parseMoney("n/a")).toBeNull();
  });
  it("reads common date formats, month first for slashes", () => {
    expect(parseDate("2027-06-12")).toBe("2027-06-12");
    expect(parseDate("6/12/2027")).toBe("2027-06-12");
    expect(parseDate("Jun 12, 2027 4:00 PM")).toBe("2027-06-12");
    expect(parseDate("Saturday, June 12, 2027")).toBe("2027-06-12");
    expect(parseDate("12 June 2027")).toBe("2027-06-12");
    expect(parseDate("13/45/2027")).toBeNull();
    expect(parseDate("")).toBeNull();
  });
  it("guesses columns and maps a row; balance falls back to total minus paid", () => {
    const headers = ["Project #", "Project Name", "Client", "Event Date", "Status", "Grand Total", "Amount Paid", "Notes"];
    const m = guessMapping(headers);
    expect(m).toMatchObject({ project: "Project #", name: "Project Name", client: "Client", eventDate: "Event Date", status: "Status", total: "Grand Total", paid: "Amount Paid" });
    const r = mapFinanceRow({ "Project #": "#1048207", "Grand Total": "$9,040.00", "Amount Paid": "$2,712.00", "Event Date": "6/12/2027", Client: "Sofia Rossi" }, m);
    expect(r).toEqual({ ok: true, row: { project: "1048207", total: 9040, paid: 2712, balance: 6328, client: "Sofia Rossi", name: null, eventDate: "2027-06-12", status: null } });
    expect(mapFinanceRow({ "Project #": "", "Grand Total": "1" }, m)).toEqual({ ok: false, error: "No project number" });
  });
});

describe("Goodshuffle project list export", () => {
  const headers = ["Project ID", "Status", "Project Name", "Client Name", "Internal Contract Notes", "Quote Total", "Event Start Date", "Event Start Time", "Venue", "Contract Total", "Amount Due"];
  const m = guessMapping(headers);
  it("maps its columns (contract total, not quote total; amount due as balance)", () => {
    expect(m).toMatchObject({ project: "Project ID", status: "Status", name: "Project Name", client: "Client Name", eventDate: "Event Start Date", total: "Contract Total", balance: "Amount Due" });
    expect(m.paid).toBeUndefined();
  });
  it("keeps signed contracts (paid = total - amount due) and leaves out quotes and lost projects", () => {
    const row = (status: string, contract: string, due: string) => ({ "Project ID": "123456789", Status: status, "Contract Total": contract, "Amount Due": due, "Quote Total": "$9,999.00 CAD ", "Event Start Date": "06/12/2027" });
    expect(mapFinanceRow(row("Contract Signed", "$9,040.00 CAD ", "$1,000.00 CAD "), m)).toMatchObject({ ok: true, row: { total: 9040, paid: 8040, balance: 1000, eventDate: "2027-06-12" } });
    expect(mapFinanceRow(row("Unsigned Changes", "$500.00 CAD", "$0.00 CAD"), m).ok).toBe(true);
    expect(mapFinanceRow(row("Lost", "$316.50 CAD", "$0.00 CAD"), m)).toMatchObject({ ok: false, notContract: true });
    expect(mapFinanceRow(row("Quote Sent", "$0.00 CAD", "$0.00 CAD"), m)).toMatchObject({ ok: false, notContract: true });
  });
});

import { agingBucket, agingTotals, daysBetween, paymentReminderDraft } from "@/lib/finance";

describe("receivables", () => {
  it("buckets by days past the due date", () => {
    expect(daysBetween("2026-12-01", "2026-12-26")).toBe(25);
    expect(agingBucket(null, "2026-12-26")).toBe("current");
    expect(agingBucket("2026-12-26", "2026-12-26")).toBe("current");
    expect(agingBucket("2026-12-25", "2026-12-26")).toBe("1-30");
    expect(agingBucket("2026-11-26", "2026-12-26")).toBe("1-30");
    expect(agingBucket("2026-11-25", "2026-12-26")).toBe("31-60");
    expect(agingBucket("2026-09-27", "2026-12-26")).toBe("61-90");
    expect(agingBucket("2026-09-26", "2026-12-26")).toBe("90+");
  });
  it("totals amounts per bucket and skips zero or negative amounts", () => {
    const t = agingTotals([{ due: "2027-01-10", amount: 100 }, { due: "2026-12-01", amount: 50.1 }, { due: "2026-12-10", amount: 49.9 }, { due: "2026-01-01", amount: 0 }], "2026-12-26");
    expect(t.current).toEqual({ amount: 100, count: 1 });
    expect(t["1-30"]).toEqual({ amount: 100, count: 2 });
    expect(t["90+"]).toEqual({ amount: 0, count: 0 });
  });
  it("drafts a reminder that names the sender and the invoice, for a person to send", () => {
    const d = paymentReminderDraft({ client: "Sofia Rossi", amountDue: 1250, invoiceNumber: "1042", dueDate: "2026-12-01", senderName: "Sameer" });
    expect(d.subject).toBe("Reminder: invoice #1042 from Luxel Decor & Flowers");
    expect(d.body).toContain("Hi Sofia,");
    expect(d.body).toContain("$1,250.00 for invoice #1042 was due on December 1, 2026");
    expect(d.body).toMatch(/Sameer\nLuxel Decor & Flowers$/);
    const e = paymentReminderDraft({ client: null, amountDue: 500, eventDate: "2027-06-12", dueDate: "2027-05-29", senderName: "Mansi" });
    expect(e.body).toContain("Hi there,");
    expect(e.body).toContain("for your event on June 12, 2027 is due by May 29, 2027");
  });
});
