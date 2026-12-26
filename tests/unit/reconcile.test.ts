import { describe, it, expect } from "vitest";
import { matchPayments, orderMathIssues, recordedPayments, reconcile, type OrderForRecon } from "@/lib/reconcile";

const o = (id: string, client: string, bookedOn: string, eventDate: string, total: number, deposit: number, finalPayment: number, balance = 0, paymentMethod: string | null = null): OrderForRecon => ({ id, client, bookedOn, eventDate, total, deposit, finalPayment, balance, paymentMethod });

describe("reconcile master list with bank deposits", () => {
  const orders = [
    o("a", "Sevan", "2025-12-03", "2026-01-03", 5514.4, 2000, 3514.4),
    o("b", "Rebecca Smith", "2025-12-05", "2026-01-10", 3000, 1000, 2000),
    o("c", "Cash Client", "2025-12-10", "2026-01-17", 900, 300, 600, 0, "Cash"),
    o("d", "Odd Numbers", "2025-12-10", "2026-02-01", 1000, 200, 300, 0), // adds to 500, not 1000
  ];
  const bank = [
    { id: "1", day: "2025-12-04", amount: 2000, description: "E-TRANSFER SEVAN K" },
    { id: "2", day: "2025-12-06", amount: 1000, description: "INTERAC e-Transfer" },
    { id: "3", day: "2025-12-29", amount: 3514.4, description: "E-TRANSFER" },
    { id: "4", day: "2025-12-20", amount: 2000, description: "Rebecca Smith e-transfer" },
    { id: "5", day: "2025-12-15", amount: 777, description: "Mystery deposit" },
  ];

  it("builds deposit and final-payment windows; cash is flagged, not matched", () => {
    const ps = recordedPayments(orders);
    expect(ps.filter((p) => p.orderId === "a").map((p) => [p.kind, p.from, p.to])).toEqual([["deposit", "2025-11-19", "2026-01-17"], ["final", "2025-10-20", "2026-01-24"]]);
    expect(ps.filter((p) => p.cash)).toHaveLength(2);
  });

  it("matches by amount and window, prefers a name in the description, uses each deposit once", () => {
    const r = matchPayments(recordedPayments(orders), bank);
    const by = (order: string, kind: string) => r.matches.find((m) => m.payment.orderId === order && m.payment.kind === kind)?.deposit.id;
    expect(by("a", "deposit")).toBe("1"); // the named $2,000, not Rebecca's
    expect(by("b", "final")).toBe("4");
    expect(by("b", "deposit")).toBe("2");
    expect(by("a", "final")).toBe("3");
    expect(r.unmatchedDeposits.map((d) => d.id)).toEqual(["5"]);
    expect(r.unmatchedPayments.map((p) => `${p.orderId}:${p.kind}`)).toEqual(["d:deposit", "d:final"]);
  });

  it("flags orders whose numbers don't add up, and only judges payments inside the bank period", () => {
    expect(orderMathIssues(orders).map((x) => [x.order.id, x.diff])).toEqual([["d", -500]]);
    const r = reconcile(orders, bank, { from: "2025-12-01", to: "2025-12-31" });
    expect(r.matched.count).toBe(4);
    expect(r.cash).toEqual({ count: 2, amount: 900 });
    expect(r.unexplained.amount).toBe(777);
    expect(reconcile(orders, [], null).inScope.count).toBe(0);
  });
});
