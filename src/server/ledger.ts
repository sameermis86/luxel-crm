import { and, asc, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { withCtx, type Ctx, type Tx } from "@/db/client";
import { waveAccounts, waveBalanceSnapshots, waveLedgerImports, waveLedgerLines } from "@/db/schema";
import { accountMatcher, cashInOut, CASH_SUBTYPES, incomeLooksInverted, type LedgerLine } from "@/lib/ledger";
import { addDaysToDate } from "@/lib/dates";
import { audit } from "./audit";

/**
 * Wave transactions uploaded as CSV, in three steps so a big file fits the request limits:
 * start (an import in "staging") → add lines in chunks → finish (one transaction: older lines for the same
 * dates are replaced and the import goes live). Reports only read lines of finished imports.
 */
export async function startLedgerImport(
  ctx: Ctx,
  input: { filename: string | null; format: "general_ledger" | "transactions"; from: string; to: string; amountOnly: boolean; openings: Record<string, number> },
  now = new Date(),
) {
  return withCtx(ctx, async (tx) => {
    // uploads that never finished (closed tab) are dropped after a day
    await tx.delete(waveLedgerImports).where(and(eq(waveLedgerImports.status, "staging"), lt(waveLedgerImports.createdAt, new Date(now.getTime() - 86_400_000))));
    const [imp] = await tx
      .insert(waveLedgerImports)
      .values({ orgId: ctx.orgId, filename: input.filename, format: input.format, dateFrom: input.from, dateTo: input.to, amountOnly: input.amountOnly, openings: input.openings, importedBy: ctx.userId, createdAt: now })
      .returning({ id: waveLedgerImports.id });
    return imp.id;
  });
}

async function matcher(tx: Tx) {
  const accounts = await tx.select({ waveId: waveAccounts.waveId, name: waveAccounts.name, displayId: waveAccounts.displayId, type: waveAccounts.type, subtype: waveAccounts.subtype }).from(waveAccounts);
  return accountMatcher(accounts);
}

export async function addLedgerLines(ctx: Ctx, importId: string, lines: LedgerLine[]) {
  return withCtx(ctx, async (tx) => {
    const [imp] = await tx.select({ status: waveLedgerImports.status }).from(waveLedgerImports).where(eq(waveLedgerImports.id, importId));
    if (!imp || imp.status !== "staging") throw new Error("That upload isn't open any more; start again");
    const match = await matcher(tx);
    const rows = lines.map((l) => {
      const c = match(l.account, l.accountType);
      return { orgId: ctx.orgId, importId, day: l.day, account: l.account, waveId: c.waveId, type: c.type, subtype: c.subtype, description: l.description, txn: l.txn, debit: l.debit, credit: l.credit };
    });
    for (let i = 0; i < rows.length; i += 1000) await tx.insert(waveLedgerLines).values(rows.slice(i, i + 1000));
    return rows.length;
  });
}

export async function finishLedgerImport(ctx: Ctx, importId: string, now = new Date()) {
  return withCtx(ctx, async (tx) => {
    const [imp] = await tx.select().from(waveLedgerImports).where(eq(waveLedgerImports.id, importId));
    if (!imp || imp.status !== "staging") throw new Error("That upload isn't open any more; start again");
    let flipped = false;
    if (imp.amountOnly) {
      const sample = await tx.select({ type: waveLedgerLines.type, debit: waveLedgerLines.debit, credit: waveLedgerLines.credit }).from(waveLedgerLines).where(and(eq(waveLedgerLines.importId, importId), eq(waveLedgerLines.type, "INCOME")));
      if (incomeLooksInverted(sample)) {
        flipped = true;
        await tx.update(waveLedgerLines).set({ debit: sql`${waveLedgerLines.credit}`, credit: sql`${waveLedgerLines.debit}` }).where(eq(waveLedgerLines.importId, importId));
      }
    }
    // this upload replaces anything uploaded before for the same dates
    const replaced = (
      await tx
        .delete(waveLedgerLines)
        .where(and(ne(waveLedgerLines.importId, importId), gte(waveLedgerLines.day, imp.dateFrom), lte(waveLedgerLines.day, imp.dateTo)))
        .returning({ id: waveLedgerLines.id })
    ).length;
    const [s] = await tx
      .select({
        lines: sql<number>`count(*)::int`,
        unmatched: sql<number>`count(*) filter (where ${waveLedgerLines.type} is null)::int`,
        debits: sql<number>`coalesce(sum(${waveLedgerLines.debit}), 0)::float`,
        credits: sql<number>`coalesce(sum(${waveLedgerLines.credit}), 0)::float`,
      })
      .from(waveLedgerLines)
      .where(eq(waveLedgerLines.importId, importId));
    if (!s.lines) throw new Error("No lines were uploaded");
    const summary = { replaced, unmatched: s.unmatched, debits: s.debits, credits: s.credits, flipped };
    await tx.update(waveLedgerImports).set({ status: "done", lines: s.lines, summary, finishedAt: now }).where(eq(waveLedgerImports.id, importId));
    await audit(tx, ctx, "finance.wave_transactions_imported", null, { filename: imp.filename, from: imp.dateFrom, to: imp.dateTo, lines: s.lines, replaced, unmatched: s.unmatched });
    return { lines: s.lines, replaced, unmatched: s.unmatched, from: imp.dateFrom, to: imp.dateTo };
  });
}

/* ----------------------------- reports ----------------------------- */

const live = sql`${waveLedgerLines.importId} in (select id from wave_ledger_imports where status = 'done')`;

/** Years with uploaded transactions, ascending. */
export async function ledgerYears(tx: Tx): Promise<number[]> {
  const rows = await tx.select({ y: sql<number>`extract(year from ${waveLedgerLines.day})::int` }).from(waveLedgerLines).where(live).groupBy(sql`1`).orderBy(sql`1`);
  return rows.map((r) => r.y);
}

export interface PnlRow { account: string; type: string; subtype: string | null; months: number[]; total: number }

/**
 * Profit & loss by month for a year (income: credits − debits; expenses: debits − credits), by account;
 * money in/out of the bank by month; and the bank balance at each month end when we can anchor it
 * (a starting balance in an uploaded General Ledger report, or a daily Wave snapshot on the upload's last day).
 */
export async function ledgerReport(tx: Tx, year: number) {
  const from = `${year}-01-01`, to = `${year + 1}-01-01`;
  const inYear = and(live, gte(waveLedgerLines.day, from), lt(waveLedgerLines.day, to));
  const pl = await tx
    .select({
      month: sql<number>`extract(month from ${waveLedgerLines.day})::int`,
      account: waveLedgerLines.account,
      type: waveLedgerLines.type,
      subtype: waveLedgerLines.subtype,
      net: sql<number>`coalesce(sum(case when ${waveLedgerLines.type} = 'INCOME' then ${waveLedgerLines.credit} - ${waveLedgerLines.debit} else ${waveLedgerLines.debit} - ${waveLedgerLines.credit} end), 0)::float`,
    })
    .from(waveLedgerLines)
    .where(and(inYear, inArray(waveLedgerLines.type, ["INCOME", "EXPENSE"])))
    .groupBy(sql`1`, waveLedgerLines.account, waveLedgerLines.type, waveLedgerLines.subtype);
  const rows = new Map<string, PnlRow>();
  for (const r of pl) {
    const k = `${r.type}|${r.subtype}|${r.account}`;
    const row = rows.get(k) ?? { account: r.account, type: r.type!, subtype: r.subtype, months: Array(12).fill(0), total: 0 };
    row.months[r.month - 1] += r.net;
    row.total += r.net;
    rows.set(k, row);
  }
  const all = [...rows.values()].filter((r) => Math.abs(r.total) >= 0.005 || r.months.some((m) => Math.abs(m) >= 0.005)).sort((a, b) => b.total - a.total);
  const income = all.filter((r) => r.type === "INCOME");
  const cogs = all.filter((r) => r.type === "EXPENSE" && r.subtype === "COST_OF_GOODS_SOLD");
  const expenses = all.filter((r) => r.type === "EXPENSE" && r.subtype !== "COST_OF_GOODS_SOLD");
  const sumMonths = (rs: PnlRow[]) => Array.from({ length: 12 }, (_, i) => rs.reduce((s, r) => s + r.months[i], 0));
  const inc = sumMonths(income), cg = sumMonths(cogs), ex = sumMonths(expenses);
  const gross = inc.map((v, i) => v - cg[i]);
  const net = gross.map((v, i) => v - ex[i]);
  const tot = (a: number[]) => a.reduce((s, v) => s + v, 0);

  // which months have any uploaded data (others show as blank, not zero)
  const covered = await tx
    .select({ month: sql<number>`extract(month from ${waveLedgerLines.day})::int` })
    .from(waveLedgerLines)
    .where(inYear)
    .groupBy(sql`1`);

  // cash: bank-account lines for the year, plus movement after the year to walk back from an anchor
  const cashLines = await tx
    .select({ day: sql<string>`${waveLedgerLines.day}::text`, account: waveLedgerLines.account, debit: waveLedgerLines.debit, credit: waveLedgerLines.credit })
    .from(waveLedgerLines)
    .where(and(inYear, inArray(waveLedgerLines.subtype, [...CASH_SUBTYPES])))
    .orderBy(asc(waveLedgerLines.day));
  const inOut = cashInOut(cashLines);
  const closing = await cashClosing(tx, year);
  const cash = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${String(i + 1).padStart(2, "0")}`;
    const io = inOut.get(m) ?? { in: 0, out: 0 };
    return { month: m, in: io.in, out: io.out, net: Math.round((io.in - io.out) * 100) / 100, closing: closing.get(m) ?? null };
  });

  const [unmatched] = await tx
    .select({ lines: sql<number>`count(*)::int`, accounts: sql<string[]>`coalesce(array_agg(distinct ${waveLedgerLines.account}), '{}')` })
    .from(waveLedgerLines)
    .where(and(inYear, sql`${waveLedgerLines.type} is null`));
  const imports = await tx.select().from(waveLedgerImports).where(eq(waveLedgerImports.status, "done")).orderBy(sql`${waveLedgerImports.finishedAt} desc`).limit(5);
  const [span] = await tx.select({ first: sql<string | null>`min(${waveLedgerLines.day})::text`, last: sql<string | null>`max(${waveLedgerLines.day})::text` }).from(waveLedgerLines).where(inYear);

  return {
    income, cogs, expenses,
    totals: { income: inc, cogs: cg, gross, expenses: ex, net, year: { income: tot(inc), cogs: tot(cg), gross: tot(gross), expenses: tot(ex), net: tot(net) } },
    covered: new Set(covered.map((c) => c.month)),
    cash,
    unmatched: { lines: unmatched.lines, accounts: (unmatched.accounts ?? []).slice(0, 12) },
    imports,
    span,
  };
}

/**
 * Bank balance at each month end of `year`. Anchors, best first: the starting balances of the bank accounts in
 * an uploaded General Ledger report (walk forward), or the Wave snapshot of the cash & bank total on an
 * upload's last day (walk back). Months outside what the anchor covers stay null.
 */
async function cashClosing(tx: Tx, year: number): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const imports = await tx.select().from(waveLedgerImports).where(eq(waveLedgerImports.status, "done")).orderBy(sql`${waveLedgerImports.finishedAt} desc`);
  const match = await matcher(tx);
  const isCash = (name: string) => (CASH_SUBTYPES as readonly string[]).includes(match(name).subtype ?? "");
  // daily net movement of all bank accounts
  const moves = await tx
    .select({ day: sql<string>`${waveLedgerLines.day}::text`, net: sql<number>`sum(${waveLedgerLines.debit} - ${waveLedgerLines.credit})::float` })
    .from(waveLedgerLines)
    .where(and(live, inArray(waveLedgerLines.subtype, [...CASH_SUBTYPES])))
    .groupBy(waveLedgerLines.day)
    .orderBy(waveLedgerLines.day);
  const monthEnds = Array.from({ length: 12 }, (_, i) => {
    const m = `${year}-${String(i + 1).padStart(2, "0")}`;
    return { m, end: addDaysToDate(i === 11 ? `${year + 1}-01-01` : `${year}-${String(i + 2).padStart(2, "0")}-01`, -1) };
  });
  const sumBetween = (afterExcl: string, uptoIncl: string) => moves.filter((x) => x.day > afterExcl && x.day <= uptoIncl).reduce((s, x) => s + x.net, 0);

  for (const imp of imports) {
    const openings = Object.entries(imp.openings ?? {}).filter(([n]) => isCash(n));
    if (imp.format === "general_ledger" && openings.length) {
      const start = openings.reduce((s, [, v]) => s + v, 0);
      const before = addDaysToDate(imp.dateFrom, -1);
      for (const { m, end } of monthEnds) if (end >= before && end <= imp.dateTo && !out.has(m)) out.set(m, Math.round((start + sumBetween(before, end)) * 100) / 100);
      continue;
    }
    const [snap] = await tx
      .select({ total: sql<number | null>`sum(${waveBalanceSnapshots.balance})::float` })
      .from(waveBalanceSnapshots)
      .where(and(eq(waveBalanceSnapshots.day, imp.dateTo), inArray(waveBalanceSnapshots.subtype, [...CASH_SUBTYPES])));
    if (snap?.total == null) continue;
    for (const { m, end } of monthEnds) if (end >= imp.dateFrom && end <= imp.dateTo && !out.has(m)) out.set(m, Math.round((snap.total - sumBetween(end, imp.dateTo)) * 100) / 100);
  }
  return out;
}
