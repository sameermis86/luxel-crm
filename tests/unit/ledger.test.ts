import { describe, it, expect } from "vitest";
import { accountMatcher, cashInOut, incomeLooksInverted, parseLedger, typeFromText } from "@/lib/ledger";

// shaped like Wave's Account Transactions (General Ledger) CSV: title rows, headings, then one section per account
const GL = [
  ["Account Transactions"],
  ["Luxel Test Co"],
  ["Date Range: 2026-01-01 to 2026-03-31"],
  ["Report Type: Accrual (Paid & Unpaid)"],
  [],
  ["ACCOUNT NUMBER", "DATE", "DESCRIPTION", "DEBIT (In Business Currency)", "CREDIT (In Business Currency)", "BALANCE (In Business Currency)"],
  ["Chequing"],
  ["Starting Balance", "", "", "", "", "10,000.00"],
  ["", "2026-01-05", "Deposit - wedding", "4,000.00", "", "14,000.00"],
  ["", "2026-01-20", "Flowers wholesaler", "", "1,200.00", "12,800.00"],
  ["", "2026-02-02", "Transfer to savings", "", "2,000.00", "10,800.00"],
  ["Totals and Ending Balance", "", "", "4,000.00", "3,200.00", "10,800.00"],
  ["Balance Change", "", "", "800.00", "", ""],
  [],
  ["Savings"],
  ["Starting Balance", "", "", "", "", "0.00"],
  ["", "2026-02-02", "Transfer from chequing", "2,000.00", "", "2,000.00"],
  ["Decor Sales"],
  ["Starting Balance", "", "", "", "", "0.00"],
  ["", "2026-01-05", "Deposit - wedding", "", "4,000.00", "-4,000.00"],
  ["Flowers (COGS)"],
  ["", "2026-01-20", "Flowers wholesaler", "1,200.00", "", "1,200.00"],
];

describe("parseLedger", () => {
  it("reads Wave's General Ledger report: sections, starting balances, the stated date range, skipping totals", () => {
    const p = parseLedger(GL.map((r) => r.map(String)));
    if ("error" in p) throw new Error(p.error);
    expect(p.format).toBe("general_ledger");
    expect(p).toMatchObject({ from: "2026-01-01", to: "2026-03-31", amountOnly: false });
    expect(p.openings).toEqual({ Chequing: 10000, Savings: 0, "Decor Sales": 0 });
    expect(p.lines).toHaveLength(6);
    expect(p.lines[0]).toMatchObject({ day: "2026-01-05", account: "Chequing", debit: 4000, credit: 0, description: "Deposit - wedding" });
    expect(p.lines.find((l) => l.account === "Flowers (COGS)")).toMatchObject({ debit: 1200, credit: 0 });
    const dr = p.lines.reduce((s, l) => s + l.debit, 0), cr = p.lines.reduce((s, l) => s + l.credit, 0);
    expect(dr).toBe(cr);
  });

  it("reads a flat transactions export with debit/credit columns and account types", () => {
    const rows = [
      ["Transaction ID", "Transaction Date", "Account Name", "Transaction Description", "Transaction Line Description", "Amount (One column)", "", "Debit Amount (Two Column Approach)", "Credit Amount (Two Column Approach)", "Account Group", "Account Type"],
      ["t1", "2026-04-01", "Chequing", "Deposit", "", "500", "", "500", "", "Assets", "Cash and Bank"],
      ["t1", "2026-04-01", "Decor Sales", "Deposit", "Centrepieces", "-500", "", "", "500", "Income", "Income"],
    ];
    const p = parseLedger(rows);
    if ("error" in p) throw new Error(p.error);
    expect(p.format).toBe("transactions");
    expect(p.amountOnly).toBe(false);
    expect(p.lines[1]).toMatchObject({ account: "Decor Sales", credit: 500, debit: 0, txn: "t1", description: "Deposit · Centrepieces", accountType: "Income / Income" });
    expect(p).toMatchObject({ from: "2026-04-01", to: "2026-04-01" });
  });

  it("a single signed amount column: provisional positive = debit, flagged for checking", () => {
    const p = parseLedger([["Date", "Account", "Description", "Amount"], ["04/02/2026", "Decor Sales", "x", "300.00"], ["04/02/2026", "Chequing", "x", "(300.00)"]]);
    if ("error" in p) throw new Error(p.error);
    expect(p.amountOnly).toBe(true);
    expect(p.lines[0]).toMatchObject({ day: "2026-04-02", debit: 300 });
    expect(incomeLooksInverted([{ type: "INCOME", debit: 300, credit: 0 }])).toBe(true);
    expect(incomeLooksInverted([{ type: "INCOME", debit: 0, credit: 300 }])).toBe(false);
  });

  it("says so when the file isn't a Wave export", () => {
    expect(parseLedger([["Name", "Email"], ["a", "b"]])).toHaveProperty("error");
  });
});

describe("accounts", () => {
  const match = accountMatcher([
    { waveId: "1", name: "Chequing", displayId: "1010", type: "ASSET", subtype: "CASH_AND_BANK" },
    { waveId: "2", name: "Decor Sales", displayId: null, type: "INCOME", subtype: "INCOME" },
  ]);
  it("matches by name, with or without the account number, case-insensitively", () => {
    expect(match("chequing").waveId).toBe("1");
    expect(match("1010 · Chequing").waveId).toBe("1");
    expect(match("Decor Sales (4000)").type).toBe("INCOME");
  });
  it("falls back to the file's own account type, else unknown", () => {
    expect(match("Fuel", "Expense / Operating Expense")).toEqual({ waveId: null, type: "EXPENSE", subtype: "OPERATING_EXPENSE" });
    expect(match("Mystery")).toEqual({ waveId: null, type: null, subtype: null });
    expect(typeFromText("Cost of Goods Sold").subtype).toBe("COST_OF_GOODS_SOLD");
    expect(typeFromText("Sales Tax on Sales and Purchases").type).toBe("LIABILITY");
  });
});

describe("cashInOut", () => {
  it("counts money in/out by month and leaves out moves between our own bank accounts", () => {
    const m = cashInOut([
      { day: "2026-01-05", account: "Chequing", debit: 4000, credit: 0 },
      { day: "2026-01-20", account: "Chequing", debit: 0, credit: 1200 },
      { day: "2026-02-02", account: "Chequing", debit: 0, credit: 2000 },
      { day: "2026-02-02", account: "Savings", debit: 2000, credit: 0 },
      { day: "2026-02-03", account: "Chequing", debit: 0, credit: 50 },
    ]);
    expect(m.get("2026-01")).toEqual({ in: 4000, out: 1200 });
    expect(m.get("2026-02")).toEqual({ in: 0, out: 50 });
  });
});
