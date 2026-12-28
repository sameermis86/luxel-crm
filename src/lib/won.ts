import type { Status } from "@/db/schema";
import { matchEvent, type CandidateLead } from "./goodshuffle";

/**
 * Won comes from a Goodshuffle Signed / Action Needed contract (the Goodshuffle sync), a booked row on the master
 * order list, or a person. Never from a Setmore meeting. After each order list sync this plan says which leads become
 * Won (a booked row matches them) and which Wons the Setmore sync made (meetings) go back: no person set them, no
 * signed Goodshuffle contract and not on the list. Pure; used by reconcileWon (src/server/won.ts).
 */

export interface OrderRowLike { id: string; client: string | null; eventDate: string; venue: string | null; invoiceNumber: string | null }

export interface WonCandidate extends CandidateLead {
  recordId: string;
  status: Status;
  goodshuffleStatus: string | null;
  /** the latest move to Won was a person's (or came from the team's own tracker import) */
  wonByPerson: boolean;
  /** the Setmore booking sync made it Won (it created the lead as Won, or its latest move to Won was via setmore) */
  wonBySetmore: boolean;
  /** the stage before the latest move to Won, if recorded */
  priorStatus: Status | null;
}

export interface WonPlan {
  win: { leadId: string; recordId: string; from: Status; row: OrderRowLike }[];
  /** made Won by a Setmore meeting: moved back (no person, no signed Goodshuffle contract, not on the list) */
  setmoreWins: { leadId: string; recordId: string }[];
  /** on the order list but marked Lost by a person: left for a person to decide */
  lostOnList: { leadId: string; recordId: string; row: OrderRowLike }[];
  /** booked rows with no lead, or more than one possible lead */
  unmatched: { row: OrderRowLike; reason: string }[];
}

export function wonPlan(allRows: OrderRowLike[], leads: WonCandidate[], today: string): WonPlan {
  const rows = allRows.filter((r) => r.eventDate >= today);
  const plan: WonPlan = { win: [], setmoreWins: [], lostOnList: [], unmatched: [] };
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
  // a meeting is never a win: any date, or none (Setmore leads often have no event date)
  for (const l of pool) {
    if (l.status !== "won" || !l.wonBySetmore || l.wonByPerson || onList.has(l.id)) continue;
    if (l.goodshuffleStatus === "signed" || l.goodshuffleStatus === "action_needed") continue; // a won contract
    plan.setmoreWins.push({ leadId: l.id, recordId: l.recordId });
  }
  return plan;
}
