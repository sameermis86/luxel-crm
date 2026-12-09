import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb, type Ctx } from "@/db/client";
import { auditLog, waveAccounts, waveLedgerImports } from "@/db/schema";
import { addLedgerLines, finishLedgerImport, ledgerReport, ledgerYears, startLedgerImport } from "@/server/ledger";
import { saveMember } from "@/server/team";
import type { LedgerLine } from "@/lib/ledger";
import { freshOrg, addUser, rejectsWith } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;
let owner: Ctx;
const L = (day: string, account: string, debit: number, credit: number, description = "x"): LedgerLine => ({ day, account, debit, credit, description, txn: null, accountType: null });

async function upload(ctx: Ctx, from: string, to: string, lines: LedgerLine[], opts: { openings?: Record<string, number>; amountOnly?: boolean } = {}) {
  const id = await startLedgerImport(ctx, { filename: "gl.csv", format: "general_ledger", from, to, amountOnly: !!opts.amountOnly, openings: opts.openings ?? {} });
  await addLedgerLines(ctx, id, lines);
  return finishLedgerImport(ctx, id);
}

beforeAll(async () => {
  env = await freshOrg();
  owner = { orgId: env.orgId, userId: env.sameer.id, role: "owner", actorKind: "user" };
  const acct = (waveId: string, name: string, type: string, subtype: string) => ({ orgId: env.orgId, waveId, businessId: "b", name, type, subtype });
  await withCtx(env.sys, (tx) =>
    tx.insert(waveAccounts).values([
      acct("1", "Chequing", "ASSET", "CASH_AND_BANK"),
      acct("2", "Savings", "ASSET", "CASH_AND_BANK"),
      acct("3", "Decor Sales", "INCOME", "INCOME"),
      acct("4", "Flowers", "EXPENSE", "COST_OF_GOODS_SOLD"),
      acct("5", "Rent", "EXPENSE", "OPERATING_EXPENSE"),
    ]),
  );
});
afterAll(closeDb);

describe("Wave transactions upload → profit & cash", () => {
  it("builds the P&L, cash flow and month-end bank balance from a General Ledger upload", async () => {
    const r = await upload(owner, "2026-01-01", "2026-02-28", [
      L("2026-01-05", "Chequing", 4000, 0), L("2026-01-05", "Decor Sales", 0, 4000),
      L("2026-01-20", "Chequing", 0, 1200), L("2026-01-20", "Flowers", 1200, 0),
      L("2026-02-01", "Chequing", 0, 1500), L("2026-02-01", "Rent", 1500, 0),
      L("2026-02-02", "Chequing", 0, 2000), L("2026-02-02", "Savings", 2000, 0),
      L("2026-02-09", "Mystery account", 10, 0),
    ], { openings: { Chequing: 10000, Savings: 0 } });
    expect(r).toMatchObject({ lines: 9, replaced: 0, unmatched: 1 });
    const rep = await withCtx(owner, (tx) => ledgerReport(tx, 2026));
    expect(rep.totals.year).toEqual({ income: 4000, cogs: 1200, gross: 2800, expenses: 1500, net: 1300 });
    expect(rep.totals.net.slice(0, 2)).toEqual([2800, -1500]);
    expect([...rep.covered].sort()).toEqual([1, 2]);
    expect(rep.cash[0]).toMatchObject({ in: 4000, out: 1200, net: 2800, closing: 12800 });
    expect(rep.cash[1]).toMatchObject({ in: 0, out: 1500, closing: 11300 }); // the savings transfer cancels out
    expect(rep.unmatched).toEqual({ lines: 1, accounts: ["Mystery account"] });
    expect(await withCtx(owner, (tx) => ledgerYears(tx))).toEqual([2026]);
  });

  it("a new upload replaces older lines for the same dates only, and is audited", async () => {
    const r = await upload(owner, "2026-02-01", "2026-02-28", [L("2026-02-01", "Chequing", 0, 1600), L("2026-02-01", "Rent", 1600, 0)]);
    expect(r.replaced).toBe(5);
    const rep = await withCtx(owner, (tx) => ledgerReport(tx, 2026));
    expect(rep.totals.year).toMatchObject({ income: 4000, expenses: 1600, net: 1200 });
    const log = await withCtx(owner, (tx) => tx.select().from(auditLog));
    expect(log.filter((l) => l.action === "finance.wave_transactions_imported")).toHaveLength(2);
  });

  it("unfinished uploads are never counted", async () => {
    const id = await startLedgerImport(owner, { filename: null, format: "transactions", from: "2026-03-01", to: "2026-03-31", amountOnly: false, openings: {} });
    await addLedgerLines(owner, id, [L("2026-03-03", "Decor Sales", 0, 99999)]);
    const rep = await withCtx(owner, (tx) => ledgerReport(tx, 2026));
    expect(rep.totals.year.income).toBe(4000);
  });

  it("one signed amount column the other way round is flipped on finish", async () => {
    await upload(owner, "2025-05-01", "2025-05-31", [L("2025-05-01", "Decor Sales", 700, 0), L("2025-05-01", "Chequing", 0, 700)], { amountOnly: true });
    const rep = await withCtx(owner, (tx) => ledgerReport(tx, 2025));
    expect(rep.totals.year.income).toBe(700);
    expect(rep.cash[4]).toMatchObject({ in: 700, out: 0 });
  });

  it("needs Finance access: view can read, only manage can upload, none sees nothing", async () => {
    const mgr = await addUser(env.orgId, "Maya", "manager");
    await saveMember(owner, { id: mgr.id, name: "Maya", email: "maya@luxeldecor.com", role: "manager", active: true, acceptsLeads: false, access: { finance: "view" } });
    const mgrCtx: Ctx = { orgId: env.orgId, userId: mgr.id, role: "manager", actorKind: "user" };
    expect((await withCtx(mgrCtx, (tx) => ledgerReport(tx, 2026))).totals.year.income).toBe(4000);
    await rejectsWith(startLedgerImport(mgrCtx, { filename: null, format: "transactions", from: "2026-01-01", to: "2026-01-02", amountOnly: false, openings: {} }), /row-level security/);
    const staff = await addUser(env.orgId, "Sam", "staff");
    const staffCtx: Ctx = { orgId: env.orgId, userId: staff.id, role: "staff", actorKind: "user" };
    expect(await withCtx(staffCtx, (tx) => tx.select().from(waveLedgerImports))).toEqual([]);
    expect((await withCtx(staffCtx, (tx) => ledgerReport(tx, 2026))).totals.year.income).toBe(0);
  });
});
