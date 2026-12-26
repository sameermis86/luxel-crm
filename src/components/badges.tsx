import type { Status } from "@/db/schema";
import { STATUS_LABELS } from "@/lib/status";

/**
 * Status is plain text with a small mark, not a coloured pill. Three marks, no rainbow:
 * a filled dot for open stages, a filled square for won, a hollow ring for closed ones.
 * `pill` is the text style for the inline status dropdown; `dot` is the mark.
 */
const OPEN = { pill: "border-transparent bg-transparent text-ink", dot: "rounded-full bg-ink" };
const CLOSED = { pill: "border-transparent bg-transparent text-muted", dot: "rounded-full border border-muted bg-transparent" };
export const STATUS_TONE: Record<Status, { pill: string; dot: string }> = {
  new: OPEN,
  contacted: OPEN,
  consult_scheduled: OPEN,
  consult_held: OPEN,
  proposal_sent: OPEN,
  won: { pill: "border-transparent bg-transparent text-ink font-semibold", dot: "rounded-none bg-ink" },
  lost: CLOSED,
  unqualified: CLOSED,
  on_hold: { pill: "border-transparent bg-transparent text-muted", dot: "rounded-full border border-ink bg-transparent" },
  not_reachable: CLOSED,
};

export function StatusMark({ status }: { status: Status }) {
  return <span className={`inline-block size-1.5 shrink-0 ${STATUS_TONE[status].dot}`} aria-hidden />;
}

export function StatusPill({ status }: { status: Status }) {
  const t = STATUS_TONE[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] ${t.pill}`}>
      <span className={`inline-block size-1.5 shrink-0 ${t.dot}`} aria-hidden />
      {STATUS_LABELS[status]}
    </span>
  );
}
