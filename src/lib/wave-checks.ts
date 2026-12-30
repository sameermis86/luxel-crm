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
