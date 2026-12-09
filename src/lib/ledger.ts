/**
 * Wave transaction exports (CSV) → ledger lines. Pure: no database. Wave's API can't list transactions, so
 * Finance reads them from one of two exports:
 *  - "general_ledger": Reports → Account Transactions (General Ledger) → Export CSV. Grouped by account: an
 *    account-name row, a "Starting Balance" row, dated lines, then totals.
 *  - "transactions": a flat file with an account column on every row (e.g. Settings → Data Export).
 * Each line is one side of a journal entry: a debit or a credit on one account.
 */
import { parseDate, parseMoney } from "./finance";

export interface LedgerLine {
  day: string;
  account: string;
  description: string | null;
  debit: number;
  credit: number;
  txn: string | null;
  /** the file's own account type/group text, when it has one (used if the name doesn't match a Wave account) */
  accountType: string | null;
}

export interface ParsedLedger {
  format: "general_ledger" | "transactions";
  lines: LedgerLine[];
  from: string;
  to: string;
  /** starting balance per account (general ledger report), debit-positive */
  openings: Record<string, number>;
  /** the file has one signed amount column (no debit/credit): which sign is a debit is checked on import */
  amountOnly: boolean;
  skipped: number;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const COLS = {
  date: [/^(transaction )?date$/, /^date\b/],
  account: [/^account( name)?$/, /^account$/],
  description: [/^(transaction )?description$/, /^description/, /^memo$/],
  lineDescription: [/^transaction line description$/, /^line description$/],
  debit: [/^debit/, /debit amount/],
  credit: [/^credit/, /credit amount/],
  amount: [/^amount( \(one column\))?$/, /^amount\b(?!.*(before|tax))/],
  balance: [/^balance/],
  txn: [/^transaction id$/, /^(transaction|entry|journal) (id|#|number|no\.?)$/],
  accountType: [/^account type$/],
  accountGroup: [/^account group$/],
} as const;
type Col = keyof typeof COLS;

function findCols(header: string[]): Partial<Record<Col, number>> {
  const h = header.map((x) => norm(x ?? ""));
  const out: Partial<Record<Col, number>> = {};
  const used = new Set<number>();
  // more specific columns first, so "transaction line description" isn't taken as the description
  for (const c of ["txn", "lineDescription", "accountType", "accountGroup", "date", "account", "description", "debit", "credit", "amount", "balance"] as Col[]) {
    for (const re of COLS[c]) {
      const i = h.findIndex((x, j) => !used.has(j) && x && re.test(x));
      if (i >= 0) { out[c] = i; used.add(i); break; }
    }
  }
  return out;
}

const DATE_RANGE = /(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{4})\s*(?:to|through|-|–)\s*(\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{4})/i;
const STARTING = /^(starting|opening|beginning) balance/i;
const TOTALS = /^(total|totals|ending balance|closing balance|balance change|net (change|movement))/i;

/** rows: the CSV as arrays (Papa.parse with header: false). Returns an error string when it isn't a Wave export we can read. */
export function parseLedger(rows: string[][]): ParsedLedger | { error: string } {
  const clean = rows.map((r) => r.map((c) => (c ?? "").toString().trim()));
  let headerAt = -1;
  let cols: Partial<Record<Col, number>> = {};
  for (let i = 0; i < Math.min(clean.length, 40); i++) {
    const c = findCols(clean[i]);
    if (c.date != null && ((c.debit != null && c.credit != null) || c.amount != null)) { headerAt = i; cols = c; break; }
  }
  if (headerAt < 0) return { error: "Couldn't find the column headings (Date, Debit/Credit or Amount). Export Account Transactions from Wave as CSV." };

  let range: { from: string; to: string } | null = null;
  for (const r of clean.slice(0, headerAt)) {
    const m = r.join(" ").match(DATE_RANGE);
    const from = m && parseDate(m[1]);
    const to = m && parseDate(m[2]);
    if (from && to) { range = { from, to }; break; }
  }

  const format: ParsedLedger["format"] = cols.account != null ? "transactions" : "general_ledger";
  const amountOnly = cols.debit == null || cols.credit == null;
  const lines: LedgerLine[] = [];
  const openings: Record<string, number> = {};
  let current: string | null = null;
  let skipped = 0;
  const cell = (r: string[], c: Col) => (cols[c] != null ? r[cols[c]!] ?? "" : "");
  const isNumeric = (s: string) => s !== "" && parseMoney(s) != null;

  for (const r of clean.slice(headerAt + 1)) {
    if (r.every((c) => c === "")) continue;
    const first = r.find((c) => c !== "") ?? "";
    const day = parseDate(cell(r, "date"));
    if (!day) {
      if (STARTING.test(first) || r.some((c) => STARTING.test(c))) {
        if (format === "general_ledger" && current) {
          const bal = parseMoney(cell(r, "balance"));
          const d = parseMoney(cell(r, "debit")) ?? 0;
          const cr = parseMoney(cell(r, "credit")) ?? 0;
          openings[current] = Math.round((bal ?? d - cr) * 100) / 100;
        }
        continue;
      }
      if (TOTALS.test(first)) continue;
      // general ledger: a row with a name and no amounts starts the next account's section
      if (format === "general_ledger" && !["debit", "credit", "amount"].some((c) => isNumeric(cell(r, c as Col)))) {
        current = first.replace(/^(account:\s*)/i, "").trim() || current;
        continue;
      }
      skipped++;
      continue;
    }
    const account = format === "transactions" ? cell(r, "account") : current;
    if (!account) { skipped++; continue; }
    let debit = 0, credit = 0;
    if (!amountOnly) {
      debit = Math.abs(parseMoney(cell(r, "debit")) ?? 0);
      credit = Math.abs(parseMoney(cell(r, "credit")) ?? 0);
    } else {
      const a = parseMoney(cell(r, "amount")) ?? 0;
      if (a >= 0) debit = a;
      else credit = -a; // provisional: positive = debit; orientSigns() flips the file if income comes out as debits
    }
    if (debit === 0 && credit === 0) { skipped++; continue; }
    const desc = [cell(r, "description"), cell(r, "lineDescription")].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ");
    lines.push({
      day,
      account,
      description: desc ? desc.slice(0, 200) : null,
      debit,
      credit,
      txn: cell(r, "txn") || null,
      accountType: [cell(r, "accountGroup"), cell(r, "accountType")].filter(Boolean).join(" / ") || null,
    });
  }
  if (!lines.length) return { error: "No dated transactions found in that file." };
  const days = lines.map((l) => l.day).sort();
  return { format, lines, from: range?.from ?? days[0], to: range?.to ?? days[days.length - 1], openings, amountOnly, skipped };
}

/* ----------------------------- accounts ----------------------------- */

export interface AccountRef { waveId: string; name: string; displayId: string | null; type: string; subtype: string | null }
export type AccountClass = { waveId: string | null; type: string | null; subtype: string | null };

const key = (s: string) => norm(s).replace(/[’']/g, "'");

/** Match a file's account name to a Wave account: exact name, or "1000 · Name" / "Name (1000)" with the account number. */
export function accountMatcher(accounts: AccountRef[]) {
  const byName = new Map<string, AccountRef>();
  const byNumber = new Map<string, AccountRef>();
  for (const a of accounts) {
    byName.set(key(a.name), a);
    if (a.displayId) byNumber.set(key(a.displayId), a);
  }
  return (name: string, fileType?: string | null): AccountClass => {
    const k = key(name);
    let a = byName.get(k);
    if (!a) {
      const m = k.match(/^(\S+)\s*[-·:–]\s*(.+)$/) ?? null;
      if (m) a = byName.get(m[2]) ?? byNumber.get(m[1]);
    }
    if (!a) {
      const m = k.match(/^(.+?)\s*\((\S+)\)$/);
      if (m) a = byName.get(m[1]) ?? byNumber.get(m[2]);
    }
    if (a) return { waveId: a.waveId, type: a.type, subtype: a.subtype };
    return { waveId: null, ...typeFromText(fileType ?? null) };
  };
}

/** The file's own "Account Group / Account Type" text → Wave type and subtype (best effort). */
export function typeFromText(t: string | null): { type: string | null; subtype: string | null } {
  if (!t) return { type: null, subtype: null };
  const s = norm(t);
  const sub = (re: RegExp, v: string) => (re.test(s) ? v : null);
  if (/cost of goods|cogs|cost of sales/.test(s)) return { type: "EXPENSE", subtype: "COST_OF_GOODS_SOLD" };
  if (/payroll expense/.test(s)) return { type: "EXPENSE", subtype: "PAYROLL_EXPENSES" };
  if (/expense/.test(s)) return { type: "EXPENSE", subtype: sub(/payment processing/, "PAYMENT_PROCESSING_FEES") ?? "OPERATING_EXPENSE" };
  if (/income|revenue|sales/.test(s) && !/tax/.test(s)) return { type: "INCOME", subtype: sub(/other/, "OTHER_INCOME") ?? "INCOME" };
  if (/cash|bank/.test(s)) return { type: "ASSET", subtype: "CASH_AND_BANK" };
  if (/credit card/.test(s)) return { type: "LIABILITY", subtype: "CREDIT_CARD" };
  if (/equity|owner|retained/.test(s)) return { type: "EQUITY", subtype: null };
  if (/liabilit|loan|payable|sales tax/.test(s)) return { type: "LIABILITY", subtype: null };
  if (/asset|receivable|inventory|equipment/.test(s)) return { type: "ASSET", subtype: null };
  return { type: null, subtype: null };
}

/**
 * One-amount-column files: which sign is a debit isn't stated. Income accounts are overwhelmingly credits,
 * so if income comes out as net debits, every line is flipped. Returns true when it flipped.
 */
export function incomeLooksInverted(lines: { type: string | null; debit: number; credit: number }[]): boolean {
  let net = 0;
  for (const l of lines) if (l.type === "INCOME") net += l.debit - l.credit;
  return net > 0;
}

/* ----------------------------- reports (pure helpers) ----------------------------- */

export const CASH_SUBTYPES = ["CASH_AND_BANK"] as const;

/**
 * Money in / out of the bank accounts by month. Transfers between two of our own cash accounts (same day,
 * same amount, out of one and into another) cancel out, so they don't inflate either side.
 */
export function cashInOut(lines: { day: string; account: string; debit: number; credit: number }[]) {
  const byDay = new Map<string, { account: string; debit: number; credit: number; used?: boolean }[]>();
  for (const l of lines) {
    const arr = byDay.get(l.day) ?? [];
    arr.push({ ...l });
    byDay.set(l.day, arr);
  }
  const months = new Map<string, { in: number; out: number }>();
  for (const [day, arr] of byDay) {
    for (const d of arr) {
      if (d.used || d.debit <= 0) continue;
      const c = arr.find((x) => !x.used && x !== d && x.credit > 0 && x.account !== d.account && Math.abs(x.credit - d.debit) < 0.005);
      if (c) { d.used = true; c.used = true; }
    }
    const m = months.get(day.slice(0, 7)) ?? { in: 0, out: 0 };
    for (const x of arr) if (!x.used) { m.in += x.debit; m.out += x.credit; }
    months.set(day.slice(0, 7), m);
  }
  for (const m of months.values()) { m.in = Math.round(m.in * 100) / 100; m.out = Math.round(m.out * 100) / 100; }
  return months;
}
