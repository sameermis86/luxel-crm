import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { withCtx, closeDb, type Ctx } from "@/db/client";
import { waveInvoices, financeContracts } from "@/db/schema";
import { createLead, updateLead } from "@/server/leads/service";
import { importContracts, financeHealth, financeReceivables, financeYearOverYear, signedNotInvoiced } from "@/server/finance";
import { freshOrg } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let owner: Ctx;
const TODAY = "2026-12-26";
const row = (project: string, total: number, balance: number | null, eventDate: string | null, client = "Client " + project) => ({ project, total, paid: balance == null ? null : total - balance, balance, client, name: null, eventDate, status: "Signed" });

beforeAll(async () => {
  env = await freshOrg();
  owner = { orgId: env.orgId, userId: env.sameer.id, role: "owner", actorKind: "user" };
  const lead = (await withCtx(env.sys, (tx) => createLead(tx, env.sys, { firstName: "Ana", lastName: "Lima", email: "ana@example.com", eventType: "wedding" }))).id;
  await withCtx(env.sys, (tx) => updateLead(tx, env.sys, lead, { goodshuffleProject: "P-UP" }));
  await importContracts(owner, {
    rows: [
      row("P-UP", 8000, 2500, "2027-01-10", "Ana Lima"), // upcoming, balance due
      row("P-FAR", 6000, 6000, "2027-06-01"), // later than 30 days
      row("P-PAST", 4000, 1000, "2026-11-01"), // past event, still owes
      row("P-PAID", 3000, 0, "2027-01-05"), // paid up
      row("P-LY", 5000, 0, "2025-12-20"), // last year, before today's date
      row("P-LY2", 7000, 0, "2025-12-30"), // last year, after today's month/day
      row("P-NODATE", 1000, 500, null),
    ],
    skipped: 0,
    filename: "gs.csv",
    mapping: { project: "P", total: "T" },
  });
  const [past] = await withCtx(owner, (tx) => tx.select().from(financeContracts).where(eq(financeContracts.project, "P-PAST")));
  const inv = (waveId: string, status: string, dueDate: string, total: number, amountDue: number, contractId: string | null = null) =>
    ({ orgId: env.orgId, waveId, businessId: "b1", invoiceNumber: waveId, status, dueDate, invoiceDate: "2026-10-01", total, amountDue, customerName: "Cust " + waveId, contractId });
  await withCtx(env.sys, (tx) =>
    tx.insert(waveInvoices).values([
      inv("101", "OVERDUE", "2026-11-20", 4000, 1000, past.id), // 36 days late, matched to P-PAST
      inv("102", "UNPAID", "2027-01-15", 900, 900), // not yet due, unmatched
      inv("103", "PAID", "2026-09-01", 500, 0), // paid: not owed
      inv("104", "DRAFT", "2026-12-01", 700, 700), // draft: not an invoice
    ]),
  );
});
afterAll(closeDb);

describe("receivables", () => {
  it("ages Wave invoices by due date and skips paid and draft invoices", async () => {
    const r = await withCtx(owner, (tx) => financeReceivables(tx, TODAY, { dueDaysBefore: 0, dueSoonDays: 30 }));
    expect(r.wave.items.map((w) => w.invoiceNumber).sort()).toEqual(["101", "102"]);
    expect(r.wave.total).toBe(1900);
    expect(r.wave.aging.current).toEqual({ amount: 900, count: 1 });
    expect(r.wave.aging["31-60"]).toEqual({ amount: 1000, count: 1 });
    expect(r.wave.overdue.map((w) => [w.invoiceNumber, w.daysLate])).toEqual([["101", 36]]);
  });

  it("Goodshuffle balances: due on the event date by default, upcoming events in the window, client email for the draft", async () => {
    const r = await withCtx(owner, (tx) => financeReceivables(tx, TODAY, { dueDaysBefore: 0, dueSoonDays: 30 }));
    // P-PAST also has unpaid Wave invoice 101: counted once, on the Wave side
    expect(r.goodshuffle.items.map((g) => g.project).sort()).toEqual(["P-FAR", "P-NODATE", "P-UP"]);
    expect(r.goodshuffle.total).toBe(9000);
    expect(r.dueSoon.map((g) => g.project)).toEqual(["P-UP"]);
    expect(r.dueSoon[0]).toMatchObject({ balance: 2500, email: "ana@example.com", emailOptOut: false, daysLate: 0 });
    expect(r.goodshuffle.overdue).toEqual([]);
    // with balances due 21 days before the event, P-UP (Jan 10) was due Dec 20
    const early = await withCtx(owner, (tx) => financeReceivables(tx, TODAY, { dueDaysBefore: 21, dueSoonDays: 30 }));
    expect(early.dueSoon[0]).toMatchObject({ project: "P-UP", due: "2026-12-20", daysLate: 6 });
  });

  it("lists signed contracts without a Wave invoice, from 30 days back, soonest first", async () => {
    const rows = await withCtx(owner, (tx) => signedNotInvoiced(tx, TODAY));
    expect(rows.map((r) => r.project)).toEqual(["P-PAID", "P-UP", "P-FAR"]); // P-PAST has invoice 101; older and undated ones are left out
  });

  it("compares this year with last year by event month and so far by today's date", async () => {
    const y = await withCtx(owner, (tx) => financeYearOverYear(tx, 2026, TODAY));
    expect(y.months[11]).toMatchObject({ month: 12, prevTotal: 12000 });
    expect(y.months[10]).toMatchObject({ month: 11, total: 4000 });
    expect(y.total).toBe(4000);
    expect(y.prevTotal).toBe(12000);
    expect(y.soFar).toEqual({ total: 4000, prevTotal: 5000, through: TODAY });
    const next = await withCtx(owner, (tx) => financeYearOverYear(tx, 2027, TODAY));
    expect(next.soFar).toBeNull();
    expect(next.total).toBe(17000);
  });

  it("reports data health: last import, unmatched invoices, undated and unlinked contracts", async () => {
    const h = await withCtx(owner, (tx) => financeHealth(tx));
    expect(h.lastImportFile).toBe("gs.csv");
    expect(h.ledgerThrough).toBeNull();
    expect(h).toMatchObject({ waveInvoices: 3, unmatchedInvoices: 2, contracts: 7, undatedContracts: 1, unlinkedContracts: 6 });
  });
});
