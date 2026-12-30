import type { WaveItem } from "@/db/schema";
import { isInvoiced } from "./wave";

/**
 * Two read-only Wave checks (Finance → Tax & prepayments). Nothing is changed in Wave; a person fixes what's flagged.
 * 1. Missing GST/HST: an invoice line with an amount and no sales tax.
 * 2. Prepayments booked as Sales: an invoice for an event after this year whose lines post to an INCOME account,
 *    where a customer prepayment belongs in a LIABILITY account (e.g. Customer Prepayments) until the event.
 */

export interface CheckInvoice {
  id: string;
  invoiceNumber: string | null;
  status: string;
  invoiceDate: string | null;
  customerName: string | null;
  total: number | null;
  amountDue: number | null;
  items: WaveItem[] | null;
  viewUrl: string | null;
}

const taxed = (i: WaveItem) => i.taxes.some((t) => (t.amount ?? 0) !== 0);

export function missingTax(invoices: CheckInvoice[]) {
  const flagged: { invoice: CheckInvoice; lines: { description: string | null; subtotal: number }[] }[] = [];
  let checked = 0, notRead = 0;
  for (const inv of invoices) {
    if (!isInvoiced(inv.status)) continue;
    if (!inv.items) { notRead++; continue; }
    checked++;
    const lines = inv.items.filter((i) => (i.subtotal ?? 0) !== 0 && !taxed(i)).map((i) => ({ description: i.description, subtotal: i.subtotal ?? 0 }));
    if (lines.length) flagged.push({ invoice: inv, lines });
  }
  return { checked, notRead, flagged };
}

/** Invoice numbers are typed by hand on the order list ("747", "0747", "#747"): compare digits only. */
export const invoiceKey = (n: string | null | undefined) => (n ?? "").replace(/\D/g, "").replace(/^0+/, "") || null;

export function prepaymentsAsSales(
  invoices: CheckInvoice[],
  eventDateOf: (inv: CheckInvoice) => { date: string; source: "order list" | "contract" } | null,
  today: string,
) {
  const yearEnd = `${today.slice(0, 4)}-12-31`;
  const flagged: { invoice: CheckInvoice; eventDate: string; source: string; salesAmount: number; accounts: string[]; paid: number | null }[] = [];
  let future = 0, correct = 0, noEventDate = 0, notRead = 0;
  for (const inv of invoices) {
    if (!isInvoiced(inv.status)) continue;
    const ev = eventDateOf(inv);
    if (!ev) { noEventDate++; continue; }
    if (ev.date <= yearEnd) continue;
    future++;
    if (!inv.items) { notRead++; continue; }
    const sales = inv.items.filter((i) => i.account?.type === "INCOME" && (i.subtotal ?? 0) !== 0);
    if (!sales.length) { correct++; continue; }
    flagged.push({
      invoice: inv,
      eventDate: ev.date,
      source: ev.source,
      salesAmount: Math.round(sales.reduce((t, i) => t + (i.subtotal ?? 0), 0) * 100) / 100,
      accounts: [...new Set(sales.map((i) => i.account!.name))],
      paid: inv.total != null && inv.amountDue != null ? Math.round((inv.total - inv.amountDue) * 100) / 100 : null,
    });
  }
  flagged.sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  return { future, correct, noEventDate, notRead, flagged };
}

/* ---------------- Wave transactions (the account-transactions CSV uploaded on Profit & cash) ---------------- */

export interface CheckLine { day: string; account: string; type: string | null; txn: string | null; description: string | null; debit: number; credit: number }
export interface CheckBooking { id: string; client: string | null; eventDate: string; bookedOn: string | null; deposit: number | null; total: number }

const TAX_ACCOUNT = /\b(hst|gst|pst|qst|sales tax)\b/i;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** One Wave transaction = its lines sharing a transaction id (else the same day and description). */
function transactions(lines: CheckLine[]) {
  const m = new Map<string, CheckLine[]>();
  for (const l of lines) { const k = l.txn || `${l.day}|${l.description ?? ""}`; m.set(k, [...(m.get(k) ?? []), l]); }
  return [...m.values()].map((ls) => {
    const income = ls.filter((l) => l.type === "INCOME" && !TAX_ACCOUNT.test(l.account));
    const tax = ls.filter((l) => TAX_ACCOUNT.test(l.account));
    return {
      day: ls[0].day,
      description: ls.find((l) => l.description)?.description ?? null,
      incomeCredit: r2(income.reduce((t, l) => t + l.credit - l.debit, 0)),
      taxCredit: r2(tax.reduce((t, l) => t + l.credit - l.debit, 0)),
      incomeAccounts: [...new Set(income.map((l) => l.account))],
    };
  });
}

/** Sales recorded with no GST/HST line in the same transaction. */
export function ledgerMissingTax(lines: CheckLine[]) {
  const sales = transactions(lines).filter((t) => t.incomeCredit > 0);
  const flagged = sales.filter((t) => t.taxCredit === 0).sort((a, b) => b.day.localeCompare(a.day));
  return { checked: sales.length, flagged };
}

const words = (s: string | null) => (s ?? "").toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);

/**
 * Deposits for events after this year recorded as Sales: a transaction posting to an income account whose amount
 * (with or without its tax) equals a booking's deposit on the order list, inside the deposit window around the booked
 * date. A client name in the description breaks ties; each booking is used once.
 */
export function ledgerPrepaymentsAsSales(lines: CheckLine[], bookings: CheckBooking[], today: string, window: readonly [number, number]) {
  const yearEnd = `${today.slice(0, 4)}-12-31`;
  const future = bookings.filter((b) => b.eventDate > yearEnd && (b.deposit ?? 0) > 0 && b.bookedOn);
  const shift = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
  const used = new Set<string>();
  const flagged: { day: string; description: string | null; amount: number; accounts: string[]; booking: CheckBooking; nameMatch: boolean }[] = [];
  for (const t of transactions(lines).filter((x) => x.incomeCredit > 0).sort((a, b) => a.day.localeCompare(b.day))) {
    const gross = r2(t.incomeCredit + t.taxCredit);
    const cands = future.filter((b) => !used.has(b.id) && (Math.abs(gross - b.deposit!) <= 1 || Math.abs(t.incomeCredit - b.deposit!) <= 1) && t.day >= shift(b.bookedOn!, window[0]) && t.day <= shift(b.bookedOn!, window[1]));
    if (!cands.length) continue;
    const dw = new Set(words(t.description));
    const named = cands.filter((b) => words(b.client).some((w) => dw.has(w)));
    const pick = named[0] ?? (cands.length === 1 ? cands[0] : null); // two equal candidates and no name: don't guess
    if (!pick) continue;
    used.add(pick.id);
    flagged.push({ day: t.day, description: t.description, amount: t.incomeCredit, accounts: t.incomeAccounts, booking: pick, nameMatch: named.length > 0 });
  }
  return { futureBookings: future.length, flagged };
}
