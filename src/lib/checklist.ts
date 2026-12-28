import type { Status } from "@/db/schema";

/** Stages that have an exit checklist (Settings → Sales playbook), in pipeline order. */
export const CHECKLIST_STAGES = ["new", "contacted", "consult_scheduled", "consult_held", "proposal_sent"] as const;
export type ChecklistStage = (typeof CHECKLIST_STAGES)[number];
export const CHECKLIST_STAGE_LABELS: Record<ChecklistStage, string> = {
  new: "New",
  contacted: "Contacted",
  consult_scheduled: "Consult booked",
  consult_held: "Consult held",
  proposal_sent: "Quote out",
};

const RANK: Partial<Record<Status, number>> = { new: 0, contacted: 1, consult_scheduled: 2, consult_held: 3, proposal_sent: 4, won: 5 };
export const isChecklistStage = (s: string): s is ChecklistStage => (CHECKLIST_STAGES as readonly string[]).includes(s);

/** A move forward along the pipeline (to a later stage or to Won). Lost, on hold and the like are never gated. */
export function isForward(from: Status, to: Status): boolean {
  const a = RANK[from], b = RANK[to];
  return a !== undefined && b !== undefined && b > a;
}

export interface ChecklistState { stage: ChecklistStage; items: { item: string; done: boolean }[]; open: string[] }

/** The checklist for a lead at its current stage, from the Settings items and the lead's ticks. Null at stages without one. */
export function checklistFor(status: Status, settings: Record<ChecklistStage, string[]>, ticked: Iterable<string>): ChecklistState | null {
  if (!isChecklistStage(status)) return null;
  const done = new Set(ticked);
  const items = settings[status].map((item) => ({ item, done: done.has(item) }));
  if (!items.length) return null;
  return { stage: status, items, open: items.filter((i) => !i.done).map((i) => i.item) };
}
