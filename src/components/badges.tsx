import type { Status } from "@/db/schema";
import { STATUS_LABELS } from "@/lib/status";

/**
 * Status: text with a small mark; colour only where it means something.
 * Open stages are ink, won is emerald, on hold is amber, closed ones are muted with a hollow ring.
 * `pill` is the text style for the inline status dropdown; `dot` is the mark.
 */
const OPEN = { pill: "text-ink", dot: "rounded-full bg-ink" };
const CLOSED = { pill: "text-muted", dot: "rounded-full border border-muted bg-transparent" };
export const STATUS_TONE: Record<Status, { pill: string; dot: string }> = {
  new: OPEN,
  contacted: OPEN,
  consult_scheduled: OPEN,
  consult_held: OPEN,
  proposal_sent: OPEN,
  won: { pill: "text-em font-semibold", dot: "rounded-full bg-em" },
  lost: CLOSED,
  unqualified: CLOSED,
  on_hold: { pill: "text-warn", dot: "rounded-full bg-warn" },
  not_reachable: CLOSED,
};

export function StatusMark({ status }: { status: Status }) {
  return <span className={`inline-block size-2 shrink-0 ${STATUS_TONE[status].dot}`} aria-hidden />;
}

export function StatusPill({ status }: { status: Status }) {
  const t = STATUS_TONE[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] ${t.pill}`}>
      <span className={`inline-block size-2 shrink-0 ${t.dot}`} aria-hidden />
      {STATUS_LABELS[status]}
    </span>
  );
}
