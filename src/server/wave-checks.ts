import { financeContracts, orderBook, waveInvoices } from "@/db/schema";
import type { Tx } from "@/db/client";
import { invoiceKey, missingTax, prepaymentsAsSales, type CheckInvoice } from "@/lib/wave-checks";

/** Both Wave checks over the synced invoices; event dates from the order list (by invoice number), else the contract. */
export async function waveChecks(tx: Tx, today: string) {
  const [invs, book, contracts] = await Promise.all([
    tx.select({
      id: waveInvoices.id, invoiceNumber: waveInvoices.invoiceNumber, status: waveInvoices.status, invoiceDate: waveInvoices.invoiceDate,
      customerName: waveInvoices.customerName, total: waveInvoices.total, amountDue: waveInvoices.amountDue, items: waveInvoices.items,
      viewUrl: waveInvoices.viewUrl, contractId: waveInvoices.contractId,
    }).from(waveInvoices),
    tx.select({ invoiceNumber: orderBook.invoiceNumber, eventDate: orderBook.eventDate }).from(orderBook),
    tx.select({ id: financeContracts.id, eventDate: financeContracts.eventDate }).from(financeContracts),
  ]);
  const byNumber = new Map<string, string>();
  for (const b of book) { const k = invoiceKey(b.invoiceNumber); if (k && b.eventDate) byNumber.set(k, b.eventDate); }
  const byContract = new Map(contracts.filter((c) => c.eventDate).map((c) => [c.id, c.eventDate as string]));
  const contractOf = new Map(invs.map((i) => [i.id, i.contractId]));
  const eventDateOf = (inv: CheckInvoice) => {
    const k = invoiceKey(inv.invoiceNumber);
    if (k && byNumber.has(k)) return { date: byNumber.get(k)!, source: "order list" as const };
    const c = contractOf.get(inv.id);
    return c && byContract.has(c) ? { date: byContract.get(c)!, source: "contract" as const } : null;
  };
  const list: CheckInvoice[] = invs.map(({ contractId, ...i }) => i);
  return { tax: missingTax(list), prepay: prepaymentsAsSales(list, eventDateOf, today), invoices: invs.length };
}
