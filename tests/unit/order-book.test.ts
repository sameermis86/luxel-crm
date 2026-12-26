import { describe, it, expect } from "vitest";
import { bookingsByMonth, bookingsByYear, orderBookSyncSchema } from "@/lib/order-book";

const r = (eventDate: string, total: number, net: number | null = null, balance: number | null = null) => ({ eventDate, total, net, balance });

describe("order book totals", () => {
  const rows = [r("2027-09-03", 1000, 885, 700), r("2027-09-17", 500.5, 443, 0), r("2027-01-23", 200), r("2028-06-02", 300, 265, 300)];
  it("sums by event year, oldest first", () => {
    expect(bookingsByYear(rows)).toEqual([
      { year: 2027, totals: { events: 3, total: 1700.5, net: 1328, balance: 700 } },
      { year: 2028, totals: { events: 1, total: 300, net: 265, balance: 300 } },
    ]);
  });
  it("always returns twelve months for the chosen year", () => {
    const m = bookingsByMonth(rows, 2027);
    expect(m).toHaveLength(12);
    expect(m[8].totals).toEqual({ events: 2, total: 1500.5, net: 1328, balance: 700 });
    expect(m[0].totals.events).toBe(1);
    expect(m[5].totals.events).toBe(0);
  });
});

describe("order book sync payload", () => {
  const row = { row: 2, invoiceType: "Invoice", invoiceNumber: "747", bookedOn: "2025-12-03", venue: "Venue", eventDate: "2026-01-03", client: "Client", total: 5514.4, net: 4880, balance: 0, status: "Complete" };
  it("accepts the converter's output", () => {
    expect(orderBookSyncSchema.safeParse({ sourceFile: "NEW_Luxel Orders 2026.xlsx", skipped: 3, rows: [row] }).success).toBe(true);
  });
  it("rejects bad dates, empty lists and unknown fields", () => {
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [{ ...row, eventDate: "3/1/2026" }] }).success).toBe(false);
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [] }).success).toBe(false);
    expect(orderBookSyncSchema.safeParse({ sourceFile: "x", rows: [row], extra: 1 }).success).toBe(false);
  });
});
