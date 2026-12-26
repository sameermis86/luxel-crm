import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withCtx, closeDb } from "@/db/client";
import { bankDepositsFromWave } from "@/server/order-book";
import { freshOrg, ownerSql } from "../helpers";

let env: Awaited<ReturnType<typeof freshOrg>>;

beforeAll(async () => {
  env = await freshOrg();
  const sql = ownerSql();
  const [imp] = await sql`insert into wave_ledger_imports (org_id, format, date_from, date_to, status) values (${env.orgId}, 'transactions', '2025-12-01', '2025-12-31', 'done') returning id`;
  const [staging] = await sql`insert into wave_ledger_imports (org_id, format, date_from, date_to, status) values (${env.orgId}, 'transactions', '2026-01-01', '2026-01-31', 'staging') returning id`;
  const line = (importId: string, day: string, account: string, type: string, subtype: string | null, debit: number, credit: number, txn: string | null, description: string) =>
    sql`insert into wave_ledger_lines (org_id, import_id, day, account, type, subtype, debit, credit, txn, description) values (${env.orgId}, ${importId}, ${day}, ${account}, ${type}, ${subtype}, ${debit}, ${credit}, ${txn}, ${description})`;
  await line(imp.id, "2025-12-04", "RBC Chequing", "ASSET", "CASH_AND_BANK", 2000, 0, "t1", "E-TRANSFER SEVAN");
  await line(imp.id, "2025-12-04", "Sales", "INCOME", null, 0, 2000, "t1", "E-TRANSFER SEVAN");
  await line(imp.id, "2025-12-10", "RBC Chequing", "ASSET", "CASH_AND_BANK", 5000, 0, "t2", "Transfer from savings");
  await line(imp.id, "2025-12-10", "RBC Savings", "ASSET", "CASH_AND_BANK", 0, 5000, "t2", "Transfer to chequing");
  await line(imp.id, "2025-12-12", "Old Bank Account", "ASSET", null, 300, 0, "t3", "Deposit");
  await line(imp.id, "2025-12-13", "Accounts Receivable", "ASSET", "RECEIVABLE", 999, 0, "t4", "Invoice");
  await line(staging.id, "2026-01-05", "RBC Chequing", "ASSET", "CASH_AND_BANK", 700, 0, "t5", "staging only");
  await sql.end();
});
afterAll(closeDb);

describe("bank deposits from Wave (database)", () => {
  it("keeps money into bank accounts, drops own-account transfers, receivables and staging uploads", async () => {
    const r = await withCtx(env.as(env.sameer), (tx) => bankDepositsFromWave(tx));
    expect(r.deposits.map((d) => [d.day, d.amount, d.description])).toEqual([["2025-12-04", 2000, "E-TRANSFER SEVAN"], ["2025-12-12", 300, "Deposit"]]);
    expect(r.coverage).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
});
