/**
 * Client 360: one dated timeline across everything Luxel holds on a client: their inquiries (lead events),
 * the Goodshuffle contract, Wave invoices, the master order list row, the Ops event and the florist pieces.
 * Pure: the loader (src/server/client360.ts) fetches only what the viewer may see; this sorts and labels it.
 */

export type ClientKind = "conversation" | "stage" | "money" | "event";
export const CLIENT_FILTERS: { key: ClientKind | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "conversation", label: "Conversations" },
  { key: "stage", label: "Stage" },
  { key: "money", label: "Money" },
  { key: "event", label: "Event" },
];

export interface ClientItem {
  id: string;
  /** ISO timestamp, or a YYYY-MM-DD business date (Toronto) */
  at: string;
  kind: ClientKind;
  title: string;
  detail?: string | null;
  /** where it came from, shown small: "Inquiry LX-000041", "Goodshuffle", "Wave", "Order list", "Ops", "Floral" */
  source: string;
  href?: string;
  tone?: "em" | "warn";
}

const CONVERSATION = new Set(["call_logged", "email_logged", "meeting_logged", "text_logged", "note_added"]);
/** Follow-ups, assignment and checklist ticks stay on the lead page's full log: the client view is the story, not the bookkeeping. */
const STAGE = new Set(["created", "imported", "status_changed", "converted", "returning_inquiry", "merged"]);

export interface ClientSources {
  leadEvents: { id: string; at: string; type: string; field: string | null; title: string; detail?: string | null; recordId: string; leadId: string }[];
  contract?: { project: string; status: string | null; total: number | null; paid: number | null; balance: number | null; createdAt: string; eventDate: string | null } | null;
  invoices?: { id: string; number: string | null; status: string; invoiceDate: string | null; dueDate: string | null; total: number | null; amountDue: number | null }[];
  booking?: { bookedOn: string | null; eventDate: string; total: number; deposit: number | null; balance: number | null; status: string | null } | null;
  opsEvent?: { id: string; eventDate: string; venue: string | null; timeText: string | null; gone: boolean; href?: string | null } | null;
  floral?: { pieces: number; eventId: string; href: string } | null;
}

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
const dateOnly = (at: string) => at.slice(0, 10);
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Lead-event field changes worth showing on a client view (the lead page keeps the full log). */
const SHOWN_FIELDS = new Set(["eventDate", "venueName", "guestCount", "quoteValue", "contractValue", "goodshuffleStatus"]);

export function clientTimeline(s: ClientSources, today: string): { upcoming: ClientItem[]; past: ClientItem[] } {
  const items: ClientItem[] = [];
  for (const e of s.leadEvents) {
    const kind: ClientKind | null = CONVERSATION.has(e.type) ? "conversation" : STAGE.has(e.type) ? "stage" : e.type === "field_changed" && e.field && SHOWN_FIELDS.has(e.field) ? (e.field === "quoteValue" || e.field === "contractValue" ? "money" : "stage") : null;
    if (!kind) continue;
    items.push({ id: `ev:${e.id}`, at: e.at, kind, title: e.title, detail: e.detail ?? null, source: `Inquiry ${e.recordId}`, href: `/leads/${e.leadId}` });
  }
  // the Goodshuffle contract has no signing date in the export (createdAt is the import day), so it is shown in the
  // figures and the Money panel, not dated here; the move to Won is on the timeline already
  for (const i of s.invoices ?? []) {
    if (i.status === "DRAFT") continue;
    const paid = i.status === "PAID" || i.amountDue === 0;
    if (i.invoiceDate) items.push({ id: `wv:${i.id}`, at: i.invoiceDate, kind: "money", title: `Invoice${i.number ? ` ${i.number}` : ""}${i.total != null ? ` · ${money(i.total)}` : ""}`, detail: paid ? "Paid" : i.amountDue ? `${money(i.amountDue)} due${i.dueDate ? ` by ${day(i.dueDate)}` : ""}` : i.status.toLowerCase(), source: "Wave", tone: paid ? "em" : i.dueDate && i.dueDate < today ? "warn" : undefined });
    if (!paid && i.amountDue && i.dueDate && i.dueDate >= today) items.push({ id: `wv-due:${i.id}`, at: i.dueDate, kind: "money", title: `${money(i.amountDue)} due${i.number ? ` on invoice ${i.number}` : ""}`, source: "Wave" });
  }
  if (s.booking?.bookedOn) {
    const b = s.booking;
    items.push({ id: "ob", at: b.bookedOn!, kind: "money", title: `Booked · ${money(b.total)}`, detail: [b.deposit ? `${money(b.deposit)} deposit` : null, b.balance ? `${money(b.balance)} balance` : null, b.status].filter(Boolean).join(" · ") || null, source: "Order list" });
  }
  if (s.opsEvent && !s.opsEvent.gone) {
    const o = s.opsEvent;
    items.push({ id: `ops:${o.id}`, at: o.eventDate, kind: "event", title: "Event day", detail: [o.venue, o.timeText].filter(Boolean).join(" · ") || null, source: "Ops", href: o.href ?? undefined });
  }
  if (s.floral && s.floral.pieces > 0 && s.opsEvent) {
    items.push({ id: `fl:${s.floral.eventId}`, at: s.opsEvent.eventDate, kind: "event", title: `${s.floral.pieces} floral piece${s.floral.pieces === 1 ? "" : "s"} on the florist sheet`, source: "Floral", href: s.floral.href });
  }
  // newest first; a date-only item sorts as the end of its day, so it sits above same-day timestamped items
  const key = (x: ClientItem) => (x.at.length === 10 ? `${x.at}T23:59:59` : x.at);
  const cmp = (a: ClientItem, b: ClientItem) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0); // stable: same-day items keep their order
  const upcoming = items.filter((x) => dateOnly(x.at) > today).sort(cmp); // soonest first
  const past = items.filter((x) => dateOnly(x.at) <= today).sort((a, b) => cmp(b, a));
  return { upcoming, past };
}

/** Headline figures: what was agreed and what's still owed, preferring Goodshuffle, then Wave, then the order list. */
export function clientFigures(s: ClientSources): { contract: number | null; paid: number | null; owing: number | null; source: string | null } {
  if (s.contract?.total != null) return { contract: s.contract.total, paid: s.contract.paid, owing: s.contract.balance ?? (s.contract.paid != null ? s.contract.total - s.contract.paid : null), source: "Goodshuffle" };
  const inv = (s.invoices ?? []).filter((i) => i.status !== "DRAFT" && i.total != null);
  if (inv.length) {
    const total = inv.reduce((t, i) => t + (i.total ?? 0), 0), due = inv.reduce((t, i) => t + (i.amountDue ?? 0), 0);
    return { contract: total, paid: total - due, owing: due, source: "Wave" };
  }
  if (s.booking) return { contract: s.booking.total, paid: s.booking.balance != null ? s.booking.total - s.booking.balance : null, owing: s.booking.balance, source: "Order list" };
  return { contract: null, paid: null, owing: null, source: null };
}
