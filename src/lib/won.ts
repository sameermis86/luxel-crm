import type { Status } from "@/db/schema";
import type { CandidateLead } from "./goodshuffle";

/**
 * Won comes from the order list file (NEW_Luxel Orders 2026, the confirmed contracts) or a person. Nothing else:
 * not Goodshuffle's calendars, not Setmore. After each order list sync this plan says which leads become Won (a booked
 * row matches them) and which Wons a sync made go back: not set by a person and not on the list (Goodshuffle-made:
 * upcoming events only; Setmore-made: any date). Pure; used by reconcileWon (src/server/won.ts).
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

const words = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s'-]/g, " ").split(/[\s'-]+/).filter((t) => t.length >= 2 && t !== "and");

/**
 * Match an order list row to one lead on the same event date. The row's Name is often a first name only (85 of 289
 * rows), so a lead fits when the row contains its last name, or the row is one word equal to its (or the partner's)
 * first name. More than one fitting lead that day = no match; nobody = no match.
 */
export function matchOrderRow(row: OrderRowLike, sameDay: CandidateLead[]): { leadId: string | null; reason: string } {
  const rw = words(row.client);
  if (!rw.length) return { leadId: null, reason: "No client name" };
  if (!sameDay.length) return { leadId: null, reason: "No lead with that event date" };
  const fits = sameDay.filter((l) => {
    const last = words(l.lastName);
    if (last.length && last.some((t) => rw.includes(t))) return true;
    if (rw.length === 1) {
      const firsts = [...words(l.firstName).slice(0, 1), ...words(l.partnerName).slice(0, 1)];
      return firsts.includes(rw[0]);
    }
    return false;
  });
  if (fits.length === 1) return { leadId: fits[0].id, reason: "Same event date and name" };
  return { leadId: null, reason: fits.length ? "More than one lead could match" : "No lead with a matching name on that date" };
}

export interface WonPlan {
  win: { leadId: string; recordId: string; from: Status; row: OrderRowLike }[];
  /** made Won by a sync (Goodshuffle or Setmore), not by a person, and not on the list: moved back */
  syncWins: { leadId: string; recordId: string; bySetmore: boolean }[];
  /** on the order list but marked Lost by a person: left for a person to decide */
  lostOnList: { leadId: string; recordId: string; row: OrderRowLike }[];
  /** booked rows with no lead, or more than one possible lead */
  unmatched: { row: OrderRowLike; reason: string }[];
}

export function wonPlan(allRows: OrderRowLike[], leads: WonCandidate[], today: string, opts: { allDates?: boolean; includeLost?: boolean } = {}): WonPlan {
  // allDates / includeLost: the one-time full clean-up (owner, 2026-12-28): every client on the list Won, any date
  const rows = opts.allDates ? allRows : allRows.filter((r) => r.eventDate >= today);
  const plan: WonPlan = { win: [], syncWins: [], lostOnList: [], unmatched: [] };
  const pool = leads.filter((l) => l.status !== "unqualified");
  const onList = new Set<string>();
  for (const row of rows) {
    if (!row.client?.trim()) { plan.unmatched.push({ row, reason: "No client name" }); continue; }
    // exact event date only: the order list is the booked date, not a calendar entry
    const sameDay = pool.filter((l) => l.eventDate === row.eventDate);
    const m = matchOrderRow(row, sameDay);
    if (!m.leadId) { plan.unmatched.push({ row, reason: m.reason }); continue; }
    const l = sameDay.find((x) => x.id === m.leadId)!;
    if (onList.has(l.id)) continue;
    onList.add(l.id);
    if (l.status === "won") continue;
    if (l.status === "lost" && !opts.includeLost) { plan.lostOnList.push({ leadId: l.id, recordId: l.recordId, row }); continue; }
    plan.win.push({ leadId: l.id, recordId: l.recordId, from: l.status, row });
  }
  // a Won no person set and the list doesn't show goes back. Setmore meetings at any date (they often have none);
  // anything else only for upcoming events (past events don't matter)
  for (const l of pool) {
    if (l.status !== "won" || l.wonByPerson || onList.has(l.id)) continue;
    if (!opts.allDates && !l.wonBySetmore && !(l.eventDate && l.eventDate >= today)) continue;
    plan.syncWins.push({ leadId: l.id, recordId: l.recordId, bySetmore: l.wonBySetmore });
  }
  return plan;
}

/** Why a lead is Won, in a few words for the lead header, from its latest move to Won (or how it was created). */
export function wonReason(
  e: { actorKind: string; actorName: string | null; via: string | null; created: boolean; match?: string | null; title?: string | null } | null,
  l: { goodshuffleStatus: string | null; sourceDetail: string | null; source?: string | null },
): string {
  const gs = l.goodshuffleStatus === "signed" ? "Signed" : l.goodshuffleStatus === "action_needed" ? "Action Needed" : null;
  if (!e) return gs ? `Goodshuffle ${gs}` : "reason not recorded";
  if (e.via === "goodshuffle") {
    const how = e.match === "Same event date and name" ? "matched by event date and name only" : e.match === "Same email or phone" ? "matched by email or phone" : e.match === "Same Goodshuffle project" ? "same project" : null;
    return [`from Goodshuffle${gs ? ` (${gs})` : ""}`, e.title ? `“${e.title}”` : null, how].filter(Boolean).join(" · ");
  }
  if (e.via === "order_list") return "from the order list";
  if (e.via === "setmore" || (e.created && l.sourceDetail === "Setmore booking")) return "from a Setmore booking (old rule; the daily check moves it back)";
  if (e.actorKind === "user") return `set by ${e.actorName ?? "a person"}`;
  if (e.created && l.source === "goodshuffle") return `created from Goodshuffle${gs ? ` (${gs})` : ""}`;
  if (e.actorKind === "import") return e.created ? "imported as Won (CSV)" : "from an import";
  return e.created ? `created as Won (${e.actorKind})` : `by the ${e.actorKind} sync${gs ? `; Goodshuffle ${gs}` : ""}`;
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** How alike two name words are: same 1, nickname/short form (Jess, Jessica) .85, one typo .85, two typos in a long word .75. */
export function wordAlike(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return 0.85;
  const d = editDistance(a, b, 2);
  if (d === 1 && Math.min(a.length, b.length) >= 4) return 0.85;
  if (d === 2 && Math.min(a.length, b.length) >= 7) return 0.75;
  return 0;
}

/**
 * A likely spelling match for a lead the order list didn't match exactly: rows within 2 days of its event whose name
 * is close to the lead's last name (or, for a one-word row, its or the partner's first name). Returns the best row
 * when it clearly beats the next one; a person confirms it.
 */
export function likelyRow(
  l: { firstName: string | null; lastName: string | null; partnerName: string | null; eventDate: string | null },
  rows: { client: string | null; eventDate: string }[],
): { client: string; eventDate: string; score: number } | null {
  if (!l.eventDate) return null;
  const at = Date.parse(l.eventDate + "T12:00:00Z");
  const last = words(l.lastName), firsts = [...words(l.firstName).slice(0, 1), ...words(l.partnerName).slice(0, 1)];
  const scored = rows
    .map((r) => {
      const days = Math.round(Math.abs(Date.parse(r.eventDate + "T12:00:00Z") - at) / 86_400_000);
      if (days > 2) return null;
      const rw = words(r.client);
      if (!rw.length) return null;
      let s = 0;
      for (const a of last) for (const b of rw) s = Math.max(s, wordAlike(a, b));
      // a first name (the lead's or partner's) close to a word in the row; a full row with the first name too is stronger
      let f = 0;
      for (const a of firsts) for (const b of rw) f = Math.max(f, wordAlike(a, b));
      const score = (s && f ? Math.min(1, s * 0.7 + f * 0.3 + 0.1) : s || (rw.length === 1 ? f * 0.9 : f * 0.6)) - days * 0.05;
      return score >= 0.7 ? { client: r.client!, eventDate: r.eventDate, score } : null;
    })
    .filter((x): x is { client: string; eventDate: string; score: number } => !!x)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return null;
  if (scored[1] && scored[1].score >= scored[0].score - 0.05 && scored[1].client !== scored[0].client) return null; // two close: no guess
  return scored[0];
}
