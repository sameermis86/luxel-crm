/**
 * Reconcile the master order list (what was billed and what the team recorded as received) with money that actually
 * reached the bank (Wave bank-account deposits). Pure functions; the page and tests feed them.
 *
 * Matching rule: a recorded payment matches one bank deposit of the same amount (within the tolerance) whose date falls in
 * the payment's window (deposit: around the booked date; final payment: the weeks before the event). A client name in the
 * deposit description wins ties; then the closer date. Each deposit is used once. Cash is never expected in the bank.
 */

export const RECONCILE = {
  amountTolerance: 1, // dollars
  depositWindow: [-14, 45] as const, // days around the booked date
  finalWindow: [-75, 21] as const, // days around the event date
  mathTolerance: 1,
};

export interface OrderForRecon {
  id: string;
  client: string | null;
  eventDate: string;
  bookedOn: string | null;
  total: number;
  balance: number | null;
  deposit: number | null;
  finalPayment: number | null;
  paymentMethod: string | null;
}
export interface BankDeposit { id: string; day: string; amount: number; description: string | null }

export type PaymentKind = "deposit" | "final";
export interface RecordedPayment { orderId: string; client: string | null; eventDate: string; kind: PaymentKind; amount: number; from: string; to: string; cash: boolean }
export interface Match { payment: RecordedPayment; deposit: BankDeposit; days: number; byName: boolean }

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86_400_000);
const isCash = (m: string | null) => !!m && /cash/i.test(m);

/** The payments the master list says were received, each with the date window the money should have landed in. */
export function recordedPayments(orders: OrderForRecon[]): RecordedPayment[] {
  const out: RecordedPayment[] = [];
  for (const o of orders) {
    const cash = isCash(o.paymentMethod);
    if (o.deposit && o.deposit > 0) {
      const base = o.bookedOn ?? addDays(o.eventDate, -180);
      out.push({ orderId: o.id, client: o.client, eventDate: o.eventDate, kind: "deposit", amount: o.deposit, from: addDays(base, RECONCILE.depositWindow[0]), to: addDays(base, RECONCILE.depositWindow[1]), cash });
    }
    if (o.finalPayment && o.finalPayment > 0) {
      out.push({ orderId: o.id, client: o.client, eventDate: o.eventDate, kind: "final", amount: o.finalPayment, from: addDays(o.eventDate, RECONCILE.finalWindow[0]), to: addDays(o.eventDate, RECONCILE.finalWindow[1]), cash });
    }
  }
  return out;
}

/** Name tokens worth looking for in a bank description ("Sevan", "Rebecca Smith" -> ["sevan"], ["rebecca","smith"]). */
function nameTokens(client: string | null): string[] {
  return (client ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z\s]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !["and", "the", "wedding", "event"].includes(w));
}

export function matchPayments(payments: RecordedPayment[], deposits: BankDeposit[]) {
  const pairs: { p: number; d: number; score: number; days: number; byName: boolean }[] = [];
  payments.forEach((p, pi) => {
    if (p.cash) return;
    const tokens = nameTokens(p.client);
    deposits.forEach((d, di) => {
      if (Math.abs(d.amount - p.amount) > RECONCILE.amountTolerance) return;
      if (d.day < p.from || d.day > p.to) return;
      const desc = (d.description ?? "").toLowerCase();
      const byName = tokens.some((t) => desc.includes(t));
      const mid = p.kind === "final" ? addDays(p.eventDate, -14) : addDays(p.from, -RECONCILE.depositWindow[0]);
      const days = Math.abs(daysBetween(mid, d.day));
      pairs.push({ p: pi, d: di, score: (byName ? 1000 : 0) - days, days, byName });
    });
  });
  pairs.sort((a, b) => b.score - a.score);
  const usedP = new Set<number>(), usedD = new Set<number>();
  const matches: Match[] = [];
  for (const x of pairs) {
    if (usedP.has(x.p) || usedD.has(x.d)) continue;
    usedP.add(x.p); usedD.add(x.d);
    matches.push({ payment: payments[x.p], deposit: deposits[x.d], days: x.days, byName: x.byName });
  }
  const unmatchedPayments = payments.filter((p, i) => !p.cash && !usedP.has(i));
  const unmatchedDeposits = deposits.filter((_, i) => !usedD.has(i));
  const cash = payments.filter((p) => p.cash);
  return { matches, unmatchedPayments, unmatchedDeposits, cash };
}

/** Orders whose own numbers don't add up: deposit + final payment + balance should equal the total. */
export function orderMathIssues(orders: OrderForRecon[]) {
  return orders
    .map((o) => ({ order: o, diff: Math.round(((o.deposit ?? 0) + (o.finalPayment ?? 0) + (o.balance ?? 0) - o.total) * 100) / 100 }))
    .filter((x) => Math.abs(x.diff) > RECONCILE.mathTolerance);
}

const sum = (xs: { amount: number }[]) => Math.round(xs.reduce((s, x) => s + x.amount, 0) * 100) / 100;

/** One call for the page: payments only inside the period the bank data covers are judged (others can't be found yet). */
export function reconcile(orders: OrderForRecon[], deposits: BankDeposit[], coverage: { from: string; to: string } | null) {
  const all = recordedPayments(orders);
  const inScope = coverage ? all.filter((p) => p.to >= coverage.from && p.from <= coverage.to) : [];
  const r = matchPayments(inScope, deposits);
  return {
    coverage,
    recorded: { count: all.length, amount: sum(all) },
    inScope: { count: inScope.length, amount: sum(inScope) },
    matched: { count: r.matches.length, amount: sum(r.matches.map((m) => m.payment)) },
    notFound: { count: r.unmatchedPayments.length, amount: sum(r.unmatchedPayments), items: r.unmatchedPayments },
    unexplained: { count: r.unmatchedDeposits.length, amount: sum(r.unmatchedDeposits), items: r.unmatchedDeposits },
    cash: { count: r.cash.length, amount: sum(r.cash) },
    matches: r.matches,
    mathIssues: orderMathIssues(orders),
  };
}
