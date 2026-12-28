import { and, desc, eq, ilike, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { financeContracts, floralLines, leadEvents, leads, opsEvents, orderBook, users, waveInvoices, type Lead } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { ClientSources } from "@/lib/client360";
import { weekStart } from "@/lib/dates";

export interface ClientAccess { finance: boolean; ops: boolean; floral: boolean }

/** Everything Luxel holds on the client behind a lead, limited to the modules the viewer may open (RLS enforces it too). */
export async function clientFor(tx: Tx, leadId: string, access: ClientAccess) {
  const [lead] = await tx.select().from(leads).where(eq(leads.id, leadId));
  if (!lead) return null;
  const root: Lead = lead.duplicateOfId ? ((await tx.select().from(leads).where(eq(leads.id, lead.duplicateOfId)))[0] ?? lead) : lead;

  // the same person: merged records, plus other inquiries with the same email or phone (a past event, a second one)
  const same: SQL[] = [eq(leads.id, root.id), eq(leads.duplicateOfId, root.id)];
  if (root.emailNormalized) same.push(eq(leads.emailNormalized, root.emailNormalized));
  if (root.phoneE164) same.push(eq(leads.phoneE164, root.phoneE164));
  const records = await tx.select().from(leads).where(and(or(...same), isNull(leads.archivedAt)));
  const ids = records.map((r) => r.id);
  const others = records.filter((r) => r.id !== root.id && r.duplicateOfId !== root.id && !r.duplicateOfId);

  const events = await tx
    .select({ e: leadEvents, actorName: users.name, recordId: leads.recordId })
    .from(leadEvents)
    .leftJoin(users, eq(users.id, leadEvents.actorId))
    .innerJoin(leads, eq(leads.id, leadEvents.leadId))
    .where(and(inArray(leadEvents.leadId, ids), notInArray(leadEvents.type, ["scored", "qualified"])))
    .orderBy(desc(leadEvents.at), desc(leadEvents.seq))
    .limit(400);

  const projects = [...new Set(records.map((r) => r.goodshuffleProject).filter((p): p is string => !!p))];
  const byLeadOrProject = <T extends { leadId: any; project: any }>(t: T) => or(inArray(t.leadId, ids), projects.length ? inArray(t.project, projects) : sql`false`);

  const out: ClientSources & { root: Lead; others: Lead[]; events: typeof events; bookingMatch: "date_and_name" | null } = { root, others, events, leadEvents: [], bookingMatch: null };

  if (access.finance) {
    const [c] = await tx.select().from(financeContracts).where(byLeadOrProject(financeContracts)).orderBy(desc(financeContracts.updatedAt)).limit(1);
    if (c) {
      out.contract = { project: c.project, status: c.status, total: c.total, paid: c.paid, balance: c.balance, createdAt: c.createdAt.toISOString(), eventDate: c.eventDate };
      if (!projects.includes(c.project)) projects.push(c.project);
    }
    if (projects.length) {
      out.invoices = (await tx.select().from(waveInvoices).where(inArray(waveInvoices.project, projects)).orderBy(desc(waveInvoices.invoiceDate)))
        .map((i) => ({ id: i.id, number: i.invoiceNumber, status: i.status, invoiceDate: i.invoiceDate, dueDate: i.dueDate, total: i.total, amountDue: i.amountDue }));
    }
    // the master order list carries no project number: match the event date and the client's last name, and say so
    if (root.eventDate && root.lastName && root.lastName.trim().length >= 2) {
      const rows = await tx.select().from(orderBook).where(and(eq(orderBook.eventDate, root.eventDate), ilike(orderBook.client, `%${root.lastName.trim().replace(/[%_\\]/g, "")}%`))).limit(2);
      const b = rows.length === 1 ? rows[0] : null; // two rows that day with the same name: don't guess
      if (b) { out.booking = { bookedOn: b.bookedOn, eventDate: b.eventDate, total: b.total, deposit: b.deposit, balance: b.balance, status: b.status }; out.bookingMatch = "date_and_name"; }
    }
  }
  if (access.ops || access.floral) {
    const [o] = await tx.select().from(opsEvents).where(byLeadOrProject(opsEvents)).orderBy(desc(opsEvents.eventDate)).limit(1);
    if (o && access.ops) out.opsEvent = { id: o.id, eventDate: o.eventDate, venue: o.venue, timeText: o.timeText, gone: !!o.goneAt, href: `/ops/events/${o.id}` };
    if (o && access.floral) {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(floralLines).where(eq(floralLines.eventId, o.id));
      if (n) {
        out.floral = { pieces: n, eventId: o.id, href: `/floral/week?start=${weekStart(o.eventDate)}` };
        if (!out.opsEvent) out.opsEvent = { id: o.id, eventDate: o.eventDate, venue: o.venue, timeText: null, gone: !!o.goneAt }; // date only, for placing the floral item
      }
    }
  }
  return out;
}
