import { and, eq } from "drizzle-orm";
import { financeContracts, orderBook, waveInvoices, waveLedgerImports, waveLedgerLines } from "@/db/schema";
import { RECONCILE } from "@/lib/reconcile";
import { ordersForRecon } from "@/server/order-book";
import type { Tx } from "@/db/client";
import { invoiceKey, ledgerMissingTax, ledgerPrepaymentsAsSales, missingTax, prepaymentsAsSales, type CheckInvoice } from "@/lib/wave-checks";

/** Both Wave checks over the synced invoices; event dates from the order list (by invoice number), else the contract. */
export async function waveChecks(tx: Tx, today: string) {
  const [invs, book, contracts] = await Promise.all([
    tx.select({
      id: waveInvoices.id, invoiceNumber: waveInvoices.invoiceNumber, status: waveInvoices.status, invoiceDate: waveInvoices.invoiceDate,
      customerName: waveInvoices.customerName, total: waveInvoices.total, amountDue: waveInvoices.amountDue, items: waveInvoices.items,
      viewUrl: waveInvoices.viewUrl, contractId: waveInvoices.contractId, project: waveInvoices.project,
    }).from(waveInvoices),
    tx.select({ invoiceNumber: orderBook.invoiceNumber, eventDate: orderBook.eventDate }).from(orderBook),
    tx.select({ id: financeContracts.id, eventDate: financeContracts.eventDate }).from(financeContracts),
  ]);
  const byNumber = new Map<string, string>();
  for (const b of book) { const k = invoiceKey(b.invoiceNumber); if (k && b.eventDate) byNumber.set(k, b.eventDate); }
  const byContract = new Map(contracts.filter((c) => c.eventDate).map((c) => [c.id, c.eventDate as string]));
  const contractOf = new Map(invs.map((i) => [i.id, i.contractId]));
  const projectOf = new Map(invs.map((i) => [i.id, i.project]));
  // the order list's "Invoice Number" is the Goodshuffle project number on newer rows (9 digits), the Wave number on older ones
  const eventDateOf = (inv: CheckInvoice) => {
    for (const k of [invoiceKey(projectOf.get(inv.id)), invoiceKey(inv.invoiceNumber)]) {
      if (k && byNumber.has(k)) return { date: byNumber.get(k)!, source: "order list" as const };
    }
    const c = contractOf.get(inv.id);
    return c && byContract.has(c) ? { date: byContract.get(c)!, source: "contract" as const } : null;
  };
  const list: CheckInvoice[] = invs.map(({ contractId, project, ...i }) => i);
  const eventYears: Record<string, number> = {};
  for (const i of list) { const e = eventDateOf(i); const y = e ? e.date.slice(0, 4) : "none"; eventYears[y] = (eventYears[y] ?? 0) + 1; }
  // shapes only (digits as 9, letters as x): enough to see why numbers don't match, without client details
  const shape = (s: string | null) => (s ? s.replace(/\d/g, "9").replace(/[A-Za-z]/g, "x") : "(blank)");
  const tally = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const dates = invs.map((i) => i.invoiceDate).filter((d): d is string => !!d).sort();
  const diag = {
    waveNumberShapes: tally(invs.map((i) => shape(i.invoiceNumber))),
    withProject: invs.filter((i) => i.project).length,
    withContract: invs.filter((i) => i.contractId).length,
    invoiceDates: dates.length ? [dates[0], dates[dates.length - 1]] : null,
    statuses: tally(invs.map((i) => i.status)),
    numberOverlap: invs.filter((i) => { const k = invoiceKey(i.invoiceNumber); return k && byNumber.has(k); }).length,
  };
  // Wave transactions from the uploaded account-transactions CSV (finished uploads only)
  const [lines, imports, bookings] = await Promise.all([
    tx.select({ day: waveLedgerLines.day, account: waveLedgerLines.account, type: waveLedgerLines.type, txn: waveLedgerLines.txn, description: waveLedgerLines.description, debit: waveLedgerLines.debit, credit: waveLedgerLines.credit })
      .from(waveLedgerLines).innerJoin(waveLedgerImports, and(eq(waveLedgerImports.id, waveLedgerLines.importId), eq(waveLedgerImports.status, "done"))),
    tx.select({ dateFrom: waveLedgerImports.dateFrom, dateTo: waveLedgerImports.dateTo }).from(waveLedgerImports).where(eq(waveLedgerImports.status, "done")),
    ordersForRecon(tx),
  ]);
  const covers = imports.length ? [imports.map((i) => i.dateFrom).sort()[0], imports.map((i) => i.dateTo).sort().at(-1)!] as const : null;
  const ledger = {
    lines: lines.length,
    covers,
    tax: ledgerMissingTax(lines),
    prepay: ledgerPrepaymentsAsSales(lines, bookings, today, RECONCILE.depositWindow),
  };
  return { tax: missingTax(list), prepay: prepaymentsAsSales(list, eventDateOf, today), invoices: invs.length, eventYears, diag, ledger };
}
