import type { Status } from "@/db/schema";
import { matchEvent, type CandidateLead } from "./goodshuffle";
import { OPEN_STATUSES } from "./status";

/**
 * Won comes from the master order list (the confirmed list of booked clients) or from a person. Nothing else.
 * After each order list sync this plan says which leads become Won (a booked row matches them; applied) and which
 * Wons made by a sync aren't on the list (listed for an owner to move back: the list read is "Orders 2026", bookings
 * made in 2026, so a client booked earlier can be missing from it). Pure; used by reconcileWon (src/server/won.ts).
 */

export interface OrderRowLike { id: string; client: string | null; eventDate: string; venue: string | null; invoiceNumber: string | null }

export interface WonCandidate extends CandidateLead {
  recordId: string;
  status: Status;
  goodshuffleStatus: string | null;
  /** the latest move to Won was a person's (or came from the team's own tracker import) */
  wonByPerson: boolean;
  /** the stage before the latest move to Won, if recorded */
  priorStatus: Status | null;
}

export interface WonPlan {
  win: { leadId: string; recordId: string; from: Status; row: OrderRowLike }[];
  /** Won by a sync (not a person) and not on the list: for an owner to check and move back */
  notOnList: { leadId: string; recordId: string; to: Status }[];
  /** on the order list but marked Lost by a person: left for a person to decide */
  lostOnList: { leadId: string; recordId: string; row: OrderRowLike }[];
  /** booked rows with no lead, or more than one possible lead */
  unmatched: { row: OrderRowLike; reason: string }[];
}

/** Where a Won made by a sync goes back to: its stage before, else Quote out if Goodshuffle shows a quote, else Contacted. */
export function unwinTarget(l: Pick<WonCandidate, "priorStatus" | "goodshuffleStatus">): Status {
  if (l.priorStatus && l.priorStatus !== "won" && (OPEN_STATUSES as readonly Status[]).includes(l.priorStatus)) return l.priorStatus;
  if (l.goodshuffleStatus && ["quote_sent", "signed", "action_needed"].includes(l.goodshuffleStatus)) return "proposal_sent";
  return "contacted";
}

/** Only events from `today` on are checked: past events (2025, 2026) are left as they are (owner, 2026-12-28). */
export function wonPlan(allRows: OrderRowLike[], leads: WonCandidate[], today: string): WonPlan {
  const rows = allRows.filter((r) => r.eventDate >= today);
  const plan: WonPlan = { win: [], notOnList: [], lostOnList: [], unmatched: [] };
  const pool = leads.filter((l) => l.status !== "unqualified");
  const onList = new Set<string>();
  for (const row of rows) {
    if (!row.client?.trim()) { plan.unmatched.push({ row, reason: "No client name" }); continue; }
    // exact event date only: the order list is the booked date, not a calendar entry
    const sameDay = pool.filter((l) => l.eventDate === row.eventDate);
    const m = matchEvent({ uid: row.id, summary: row.client, description: `Client: ${row.client}`, location: row.venue ?? "", startDate: row.eventDate }, sameDay);
    if (!m.leadId) { plan.unmatched.push({ row, reason: m.reason }); continue; }
    const l = sameDay.find((x) => x.id === m.leadId)!;
    if (onList.has(l.id)) continue;
    onList.add(l.id);
    if (l.status === "won") continue;
    if (l.status === "lost") { plan.lostOnList.push({ leadId: l.id, recordId: l.recordId, row }); continue; }
    plan.win.push({ leadId: l.id, recordId: l.recordId, from: l.status, row });
  }
  // past events and undated leads are left as they are
  if (rows.length) {
    for (const l of pool) {
      if (l.status !== "won" || l.wonByPerson || onList.has(l.id) || !l.eventDate || l.eventDate < today) continue;
      plan.notOnList.push({ leadId: l.id, recordId: l.recordId, to: unwinTarget(l) });
    }
  }
  return plan;
}
