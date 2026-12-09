import { and, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { financeContracts, leads, waveAccounts, waveLedgerLines } from "@/db/schema";
import type { Settings } from "@/lib/config/defaults";
import { quoteWinRate } from "./sales-insights";

export interface ForecastMonth {
  month: string; // YYYY-MM
  signed: number; // contract value incl. tax
  signedCount: number;
  pipeline: number; // open quotes, full value incl. tax
  pipelineCount: number;
  revenue: number; // expected revenue ex-tax: signed + weighted pipeline
  costs: number | null;
  profit: number | null;
  cash: number | null; // rough running cash
}

const addMonths = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/**
 * Next 12 months by event month: signed contracts (Goodshuffle; Won leads not imported yet use their quote),
 * plus open quotes weighted by the recent quote win rate. Costs from the uploaded Wave transactions:
 * cost of goods as a share of income, plus the average monthly expenses. Cash starts from today's bank
 * balance in Wave and adds each month's profit (rough: deposits arrive before events).
 */
export async function forecast(tx: Tx, now: Date, today: string, s: Settings["forecast"]) {
  const start = today.slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(start, i));
  const from = `${start}-01`, to = `${addMonths(start, 12)}-01`;
  const tax = 1 + s.salesTaxRate;

  const contracts = await tx
    .select({ month: sql<string>`to_char(${financeContracts.eventDate}, 'YYYY-MM')`, total: sql<number>`coalesce(sum(${financeContracts.total}),0)::float`, n: sql<number>`count(*)::int` })
    .from(financeContracts)
    .where(and(gte(financeContracts.eventDate, from), lt(financeContracts.eventDate, to)))
    .groupBy(sql`1`);
  const live = and(isNull(leads.duplicateOfId), isNull(leads.archivedAt), gte(leads.eventDate, from), lt(leads.eventDate, to));
  // Won in the CRM but not in an imported contract yet
  const wonOnly = await tx
    .select({ month: sql<string>`to_char(${leads.eventDate}, 'YYYY-MM')`, total: sql<number>`coalesce(sum(coalesce(${leads.quoteValue}, ${leads.estimateTotal})),0)::float`, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(live, sql`${leads.status} = 'won'`, sql`not exists (select 1 from finance_contracts c where c.lead_id = ${leads.id})`, sql`coalesce(${leads.quoteValue}, ${leads.estimateTotal}) > 0`))
    .groupBy(sql`1`);
  const quotes = await tx
    .select({ month: sql<string>`to_char(${leads.eventDate}, 'YYYY-MM')`, total: sql<number>`coalesce(sum(coalesce(${leads.quoteValue}, ${leads.estimateTotal})),0)::float`, n: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(live, sql`${leads.status} not in ('won','lost','unqualified','not_reachable')`, sql`(${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`, sql`coalesce(${leads.quoteValue}, ${leads.estimateTotal}) > 0`))
    .groupBy(sql`1`);
  const [{ unpriced }] = await tx
    .select({ unpriced: sql<number>`count(*)::int` })
    .from(leads)
    .where(and(live, sql`${leads.status} not in ('won','lost','unqualified','not_reachable')`, sql`(${leads.status} = 'proposal_sent' or ${leads.goodshuffleStatus} = 'quote_sent')`, sql`coalesce(${leads.quoteValue}, ${leads.estimateTotal}) is null`));
  const win = await quoteWinRate(tx, now, s.defaultWinRate);

  // cost run-rate from the last N full months of uploaded Wave transactions
  const costFrom = `${addMonths(start, -s.costMonths)}-01`;
  const live2 = sql`${waveLedgerLines.importId} in (select id from wave_ledger_imports where status = 'done')`;
  const [pl] = await tx
    .select({
      income: sql<number>`coalesce(sum(case when ${waveLedgerLines.type} = 'INCOME' then ${waveLedgerLines.credit} - ${waveLedgerLines.debit} end),0)::float`,
      cogs: sql<number>`coalesce(sum(case when ${waveLedgerLines.type} = 'EXPENSE' and ${waveLedgerLines.subtype} = 'COST_OF_GOODS_SOLD' then ${waveLedgerLines.debit} - ${waveLedgerLines.credit} end),0)::float`,
      expenses: sql<number>`coalesce(sum(case when ${waveLedgerLines.type} = 'EXPENSE' and coalesce(${waveLedgerLines.subtype},'') <> 'COST_OF_GOODS_SOLD' then ${waveLedgerLines.debit} - ${waveLedgerLines.credit} end),0)::float`,
      months: sql<number>`count(distinct to_char(${waveLedgerLines.day}, 'YYYY-MM'))::int`,
    })
    .from(waveLedgerLines)
    .where(and(live2, gte(waveLedgerLines.day, costFrom), lt(waveLedgerLines.day, from)));
  const costs = pl && pl.months > 0 && pl.income > 0 ? { cogsShare: pl.cogs / pl.income, monthly: pl.expenses / pl.months, months: pl.months } : null;

  const [cash] = await tx
    .select({ total: sql<number | null>`sum(${waveAccounts.balance})::float` })
    .from(waveAccounts)
    .where(and(inArray(waveAccounts.subtype, ["CASH_AND_BANK"]), sql`not ${waveAccounts.archived}`));
  let running = cash?.total ?? null;

  const get = (rows: { month: string; total: number; n: number }[], m: string) => rows.find((r) => r.month === m) ?? { total: 0, n: 0 };
  const out: ForecastMonth[] = months.map((m) => {
    const c = get(contracts, m), w = get(wonOnly, m), q = get(quotes, m);
    const signed = c.total + w.total;
    const revenue = (signed + q.total * win.rate) / tax;
    const cost = costs ? revenue * costs.cogsShare + costs.monthly : null;
    const profit = cost == null ? null : revenue - cost;
    if (running != null && profit != null) running += profit;
    return { month: m, signed, signedCount: c.n + w.n, pipeline: q.total, pipelineCount: q.n, revenue, costs: cost, profit, cash: profit == null ? null : running };
  });
  return { months: out, win, costs, cashToday: cash?.total ?? null, unpriced, taxRate: s.salesTaxRate };
}
