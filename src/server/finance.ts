import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import { withCtx, type Ctx, type Tx } from "@/db/client";
import { financeContracts, financeImports, leads, waveAccounts, waveBalanceSnapshots, waveInvoices, waveLedgerImports } from "@/db/schema";
import { addDaysToDate } from "@/lib/dates";
import { agingTotals, daysBetween } from "@/lib/finance";
import { INVOICED_STATUSES } from "@/lib/wave";
import type { FinanceMapping, FinanceRow } from "@/lib/finance";
import { audit } from "./audit";

/**
 * Finance: contracts from a Goodshuffle export (upsert by project number), linked to the lead with that
 * Goodshuffle project. Accounting itself lives in Wave; linking contracts to Wave comes later.
 */
export async function importContracts(
  ctx: Ctx,
  input: { rows: FinanceRow[]; skipped: number; filename: string | null; mapping: FinanceMapping; replace?: boolean },
  now = new Date(),
) {
  return withCtx(ctx, async (tx) => {
    // "replace": this file becomes the whole set (same transaction, so a failed import changes nothing)
    let replaced = 0;
    if (input.replace) replaced = (await tx.delete(financeContracts).returning({ id: financeContracts.id })).length;
    const projects = [...new Set(input.rows.map((r) => r.project))];
    const existing = projects.length ? await tx.select({ project: financeContracts.project }).from(financeContracts).where(inArray(financeContracts.project, projects)) : [];
    const had = new Set(existing.map((e) => e.project));
    const leadRows = projects.length
      ? await tx.select({ id: leads.id, project: leads.goodshuffleProject }).from(leads).where(and(inArray(leads.goodshuffleProject, projects), sql`${leads.duplicateOfId} is null`))
      : [];
    const leadBy = new Map(leadRows.map((l) => [l.project!, l.id]));
    const [imp] = await tx
      .insert(financeImports)
      .values({ orgId: ctx.orgId, filename: input.filename, rows: input.rows.length + input.skipped, skipped: input.skipped, mapping: input.mapping, importedBy: ctx.userId, createdAt: now })
      .returning({ id: financeImports.id });
    let created = 0, updated = 0;
    // last row wins if a project appears twice in the file
    const byProject = new Map(input.rows.map((r) => [r.project, r]));
    for (const r of byProject.values()) {
      const vals = { name: r.name, client: r.client, eventDate: r.eventDate, status: r.status, total: r.total, paid: r.paid, balance: r.balance, leadId: leadBy.get(r.project) ?? null, importId: imp.id, raw: r, updatedAt: now };
      await tx
        .insert(financeContracts)
        .values({ orgId: ctx.orgId, project: r.project, ...vals })
        .onConflictDoUpdate({ target: [financeContracts.orgId, financeContracts.project], set: vals });
      if (had.has(r.project)) updated++;
      else created++;
    }
    await tx.update(financeImports).set({ created, updated }).where(eq(financeImports.id, imp.id));
    await audit(tx, ctx, "finance.imported", null, { filename: input.filename, created, updated, skipped: input.skipped, ...(input.replace ? { replacedPrevious: replaced } : {}) });
    return { created, updated, skipped: input.skipped, linked: [...byProject.keys()].filter((p) => leadBy.has(p)).length, replaced };
  });
}

const sum = (col: unknown) => sql<number>`coalesce(sum(${col}), 0)::float`;

/** Years that have contracts (by event date), ascending. */
export async function financeYears(tx: Tx): Promise<number[]> {
  const rows = await tx
    .select({ y: sql<number>`extract(year from ${financeContracts.eventDate})::int` })
    .from(financeContracts)
    .where(isNotNull(financeContracts.eventDate))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  return rows.map((r) => r.y);
}

/** Revenue for contracts whose event falls in [from, to), plus everything still ahead of today. */
export async function financeOverview(tx: Tx, from: string, to: string, today: string) {
  const inRange = and(isNotNull(financeContracts.eventDate), gte(financeContracts.eventDate, from), lt(financeContracts.eventDate, to));
  const [k] = await tx.select({ contracts: sql<number>`count(*)::int`, total: sum(financeContracts.total) }).from(financeContracts).where(inRange);
  const [ahead] = await tx
    .select({ contracts: sql<number>`count(*)::int`, total: sum(financeContracts.total) })
    .from(financeContracts)
    .where(gte(financeContracts.eventDate, today));
  const byMonth = await tx
    .select({ month: sql<string>`to_char(${financeContracts.eventDate}, 'YYYY-MM')`, contracts: sql<number>`count(*)::int`, total: sum(financeContracts.total) })
    .from(financeContracts)
    .where(inRange)
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  const bySource = await tx
    .select({ source: sql<string>`coalesce(${leads.source}::text, 'unlinked')`, contracts: sql<number>`count(*)::int`, total: sum(financeContracts.total) })
    .from(financeContracts)
    .leftJoin(leads, eq(leads.id, financeContracts.leadId))
    .where(inRange)
    .groupBy(sql`1`)
    .orderBy(sql`3 desc`);
  const list = await tx
    .select({ c: financeContracts, recordId: leads.recordId })
    .from(financeContracts)
    .leftJoin(leads, eq(leads.id, financeContracts.leadId))
    .where(inRange)
    .orderBy(asc(financeContracts.eventDate))
    .limit(500);
  const [{ undated }] = await tx.select({ undated: sql<number>`count(*)::int` }).from(financeContracts).where(sql`${financeContracts.eventDate} is null`);
  const [last] = await tx.select().from(financeImports).orderBy(sql`${financeImports.createdAt} desc`).limit(1);

  // Wave: invoiced per contract (drafts aren't invoiced), the year's invoiced total by invoice date,
  // and invoices we couldn't match to a contract
  const invoiced = sql`${waveInvoices.status} in (${sql.join(INVOICED_STATUSES.map((x) => sql`${x}`), sql`, `)})`;
  const perContract = await tx
    .select({ contractId: waveInvoices.contractId, total: sum(waveInvoices.total), count: sql<number>`count(*)::int` })
    .from(waveInvoices)
    .where(and(invoiced, isNotNull(waveInvoices.contractId)))
    .groupBy(waveInvoices.contractId);
  const [inv] = await tx
    .select({ total: sum(waveInvoices.total), count: sql<number>`count(*)::int` })
    .from(waveInvoices)
    .where(and(invoiced, gte(waveInvoices.invoiceDate, from), lt(waveInvoices.invoiceDate, to)));
  const unmatched = await tx
    .select({ id: waveInvoices.id, invoiceNumber: waveInvoices.invoiceNumber, customerName: waveInvoices.customerName, invoiceDate: waveInvoices.invoiceDate, total: waveInvoices.total, project: waveInvoices.project, viewUrl: waveInvoices.viewUrl })
    .from(waveInvoices)
    .where(and(invoiced, sql`${waveInvoices.contractId} is null`, gte(waveInvoices.invoiceDate, from), lt(waveInvoices.invoiceDate, to)))
    .orderBy(asc(waveInvoices.invoiceDate))
    .limit(100);
  const invoicedBy = new Map(perContract.map((p) => [p.contractId!, p]));
  return { kpis: k, ahead, byMonth, bySource, list, undated, lastImport: last ?? null, wave: { invoicedBy, year: inv, unmatched } };
}

/* ----------------------------- Wave balances (current + daily snapshots) ----------------------------- */


const TYPE_ORDER = ["ASSET", "LIABILITY", "EQUITY"] as const;

/**
 * Balance-sheet accounts grouped by Wave subtype: today's balance (live), and the same group's total in
 * the latest snapshot on or before 7 and 30 days ago (null until there's that much history).
 * Plus the daily cash & bank total for the last 90 days of snapshots.
 */
export async function waveBalances(tx: Tx, today: string) {
  const live = await tx
    .select({ type: waveAccounts.type, subtype: waveAccounts.subtype, total: sum(waveAccounts.balance), accounts: sql<number>`count(*) filter (where ${waveAccounts.balance} <> 0)::int` })
    .from(waveAccounts)
    .where(and(sql`not ${waveAccounts.archived}`, inArray(waveAccounts.type, [...TYPE_ORDER])))
    .groupBy(waveAccounts.type, waveAccounts.subtype);
  const days = await tx.select({ day: sql<string>`${waveBalanceSnapshots.day}::text` }).from(waveBalanceSnapshots).groupBy(waveBalanceSnapshots.day).orderBy(waveBalanceSnapshots.day);
  const dayList = days.map((d) => d.day);
  const onOrBefore = (back: number) => {
    const t = new Date(today + "T12:00:00Z");
    t.setUTCDate(t.getUTCDate() - back);
    const want = t.toISOString().slice(0, 10);
    return [...dayList].reverse().find((d) => d <= want) ?? null;
  };
  const at = async (day: string | null) => {
    if (!day) return null;
    const rows = await tx
      .select({ subtype: waveBalanceSnapshots.subtype, type: waveBalanceSnapshots.type, total: sum(waveBalanceSnapshots.balance) })
      .from(waveBalanceSnapshots)
      .where(eq(waveBalanceSnapshots.day, day))
      .groupBy(waveBalanceSnapshots.type, waveBalanceSnapshots.subtype);
    return { day, by: new Map(rows.map((r) => [`${r.type}:${r.subtype}`, r.total])) };
  };
  const [week, month] = await Promise.all([at(onOrBefore(7)), at(onOrBefore(30))]);
  const groups = live
    .filter((g) => g.subtype !== "TRANSFERS" && (g.total !== 0 || g.accounts > 0))
    .map((g) => ({ ...g, week: week?.by.get(`${g.type}:${g.subtype}`) ?? null, month: month?.by.get(`${g.type}:${g.subtype}`) ?? null }))
    .sort((a, b) => TYPE_ORDER.indexOf(a.type as never) - TYPE_ORDER.indexOf(b.type as never) || Math.abs(b.total) - Math.abs(a.total));
  const cashTrend = await tx
    .select({ day: sql<string>`${waveBalanceSnapshots.day}::text`, total: sum(waveBalanceSnapshots.balance) })
    .from(waveBalanceSnapshots)
    .where(and(eq(waveBalanceSnapshots.subtype, "CASH_AND_BANK"), sql`${waveBalanceSnapshots.day} > (${today}::date - 90)`))
    .groupBy(waveBalanceSnapshots.day)
    .orderBy(waveBalanceSnapshots.day);
  return { groups, firstSnapshot: dayList[0] ?? null, snapshotDays: dayList.length, weekDay: week?.day ?? null, monthDay: month?.day ?? null, cashTrend };
}


/* ----------------------------- data health, invoicing gaps, receivables, year over year ----------------------------- */

const invoicedSql = () => sql`${waveInvoices.status} in (${sql.join(INVOICED_STATUSES.map((x) => sql`${x}`), sql`, `)})`;

/** How fresh each Finance source is, and what still needs matching. */
export async function financeHealth(tx: Tx) {
  const [imp] = await tx.select({ at: financeImports.createdAt, filename: financeImports.filename }).from(financeImports).orderBy(desc(financeImports.createdAt)).limit(1);
  const [ledger] = await tx
    .select({ at: waveLedgerImports.finishedAt, dateTo: sql<string>`${waveLedgerImports.dateTo}::text` })
    .from(waveLedgerImports)
    .where(eq(waveLedgerImports.status, "done"))
    .orderBy(desc(waveLedgerImports.dateTo), desc(waveLedgerImports.finishedAt))
    .limit(1);
  const [inv] = await tx
    .select({ invoices: sql<number>`count(*)::int`, unmatched: sql<number>`count(*) filter (where ${waveInvoices.contractId} is null)::int` })
    .from(waveInvoices)
    .where(invoicedSql());
  const [c] = await tx
    .select({ contracts: sql<number>`count(*)::int`, undated: sql<number>`count(*) filter (where ${financeContracts.eventDate} is null)::int`, unlinked: sql<number>`count(*) filter (where ${financeContracts.leadId} is null)::int` })
    .from(financeContracts);
  return {
    lastImportAt: imp?.at ?? null,
    lastImportFile: imp?.filename ?? null,
    ledgerUploadedAt: ledger?.at ?? null,
    ledgerThrough: ledger?.dateTo ?? null,
    waveInvoices: inv?.invoices ?? 0,
    unmatchedInvoices: inv?.unmatched ?? 0,
    contracts: c?.contracts ?? 0,
    undatedContracts: c?.undated ?? 0,
    unlinkedContracts: c?.unlinked ?? 0,
  };
}

/** Signed contracts (events from `sinceDays` ago on) with no invoice in Wave yet, soonest event first. */
export async function signedNotInvoiced(tx: Tx, today: string, sinceDays = 30) {
  return tx
    .select({ id: financeContracts.id, project: financeContracts.project, client: financeContracts.client, name: financeContracts.name, eventDate: financeContracts.eventDate, total: financeContracts.total, leadId: financeContracts.leadId, recordId: leads.recordId })
    .from(financeContracts)
    .leftJoin(leads, eq(leads.id, financeContracts.leadId))
    .where(
      and(
        isNotNull(financeContracts.eventDate),
        gte(financeContracts.eventDate, addDaysToDate(today, -sinceDays)),
        sql`not exists (select 1 from ${waveInvoices} where ${waveInvoices.contractId} = ${financeContracts.id} and ${invoicedSql()})`,
      ),
    )
    .orderBy(asc(financeContracts.eventDate))
    .limit(200);
}

/**
 * Money owed to the business. Wave invoices (amount due > 0, by due date) when Wave is used for invoicing;
 * and Goodshuffle balances (balance > 0), due `dueDaysBefore` days before the event, except contracts that
 * already have an unpaid Wave invoice (the same money, counted once).
 */
export async function financeReceivables(tx: Tx, today: string, opts: { dueDaysBefore: number; dueSoonDays: number }) {
  const waveRows = await tx
    .select({ id: waveInvoices.id, invoiceNumber: waveInvoices.invoiceNumber, customerName: waveInvoices.customerName, status: waveInvoices.status, invoiceDate: waveInvoices.invoiceDate, dueDate: waveInvoices.dueDate, total: waveInvoices.total, amountDue: waveInvoices.amountDue, viewUrl: waveInvoices.viewUrl, project: waveInvoices.project, contractId: waveInvoices.contractId, leadId: financeContracts.leadId, recordId: leads.recordId, email: leads.email, emailOptOut: sql<boolean>`${leads.emailOptOutAt} is not null` })
    .from(waveInvoices)
    .leftJoin(financeContracts, eq(financeContracts.id, waveInvoices.contractId))
    .leftJoin(leads, eq(leads.id, financeContracts.leadId))
    .where(and(invoicedSql(), sql`${waveInvoices.status} <> 'PAID'`, sql`coalesce(${waveInvoices.amountDue}, 0) > 0`))
    .orderBy(asc(waveInvoices.dueDate));
  const gsRows = await tx
    .select({ id: financeContracts.id, project: financeContracts.project, client: financeContracts.client, name: financeContracts.name, eventDate: financeContracts.eventDate, total: financeContracts.total, paid: financeContracts.paid, balance: financeContracts.balance, leadId: financeContracts.leadId, recordId: leads.recordId, email: leads.email, emailOptOut: sql<boolean>`${leads.emailOptOutAt} is not null` })
    .from(financeContracts)
    .leftJoin(leads, eq(leads.id, financeContracts.leadId))
    .where(sql`coalesce(${financeContracts.balance}, 0) > 0`)
    .orderBy(asc(financeContracts.eventDate));
  const wave = waveRows.map((w) => ({ ...w, amountDue: w.amountDue ?? 0, daysLate: w.dueDate ? Math.max(0, daysBetween(w.dueDate, today)) : 0 }));
  // a contract with an unpaid Wave invoice is the same debt: count it once, on the Wave side
  const onWave = new Set(waveRows.map((w) => w.contractId).filter(Boolean));
  const goodshuffle = gsRows.filter((g) => !onWave.has(g.id)).map((g) => {
    const due = g.eventDate ? addDaysToDate(g.eventDate, -opts.dueDaysBefore) : null;
    return { ...g, balance: g.balance ?? 0, due, daysLate: due ? Math.max(0, daysBetween(due, today)) : 0 };
  });
  const soonEnd = addDaysToDate(today, opts.dueSoonDays);
  const dueSoon = goodshuffle.filter((g) => g.eventDate && g.eventDate >= today && g.eventDate <= soonEnd);
  const total = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    wave: { items: wave, total: total(wave.map((w) => w.amountDue)), aging: agingTotals(wave.map((w) => ({ due: w.dueDate, amount: w.amountDue })), today), overdue: wave.filter((w) => w.daysLate > 0) },
    goodshuffle: { items: goodshuffle, total: total(goodshuffle.map((g) => g.balance)), aging: agingTotals(goodshuffle.map((g) => ({ due: g.due, amount: g.balance })), today), overdue: goodshuffle.filter((g) => g.daysLate > 0) },
    dueSoon,
    dueSoonTotal: total(dueSoon.map((g) => g.balance)),
    dueSoonEnd: soonEnd,
  };
}

/**
 * This year against last year, by event month, plus "so far": events from Jan 1 through today's month and day
 * in each year. (Goodshuffle's export has no signing date, so this compares events held, not bookings made.)
 */
export async function financeYearOverYear(tx: Tx, year: number, today: string) {
  const rows = await tx
    .select({ y: sql<number>`extract(year from ${financeContracts.eventDate})::int`, m: sql<number>`extract(month from ${financeContracts.eventDate})::int`, contracts: sql<number>`count(*)::int`, total: sum(financeContracts.total) })
    .from(financeContracts)
    .where(and(gte(financeContracts.eventDate, `${year - 1}-01-01`), lt(financeContracts.eventDate, `${year + 1}-01-01`)))
    .groupBy(sql`1`, sql`2`);
  const months = Array.from({ length: 12 }, (_, i) => {
    const cur = rows.find((r) => r.y === year && r.m === i + 1);
    const prev = rows.find((r) => r.y === year - 1 && r.m === i + 1);
    return { month: i + 1, total: cur?.total ?? 0, contracts: cur?.contracts ?? 0, prevTotal: prev?.total ?? 0, prevContracts: prev?.contracts ?? 0 };
  });
  // "so far": only meaningful while `year` is the current year
  const md = today.slice(5);
  const thisYear = Number(today.slice(0, 4));
  let soFar: { total: number; prevTotal: number; through: string } | null = null;
  if (year === thisYear) {
    const span = async (y: number) => {
      const [r] = await tx.select({ total: sum(financeContracts.total) }).from(financeContracts).where(and(gte(financeContracts.eventDate, `${y}-01-01`), lte(financeContracts.eventDate, `${y}-${md === "02-29" ? "02-28" : md}`)));
      return r?.total ?? 0;
    };
    soFar = { total: await span(year), prevTotal: await span(year - 1), through: today };
  }
  const sumOf = (k: "total" | "prevTotal") => Math.round(months.reduce((a, m) => a + m[k], 0) * 100) / 100;
  return { year, months, total: sumOf("total"), prevTotal: sumOf("prevTotal"), soFar };
}
