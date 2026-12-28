"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { ChecklistState } from "@/lib/checklist";
import { CHECKLIST_STAGE_LABELS } from "@/lib/checklist";
import { setStageCheckAction } from "@/app/(app)/leads/actions";

/** A lead's exit checklist for its current stage: tick items as they're done. `compact`: a progress chip that opens the list. */
export function StageChecklist({ leadId, state, canWrite, compact = false }: { leadId: string; state: ChecklistState; canWrite: boolean; compact?: boolean }) {
  const router = useRouter();
  const [items, setItems] = useState(state.items);
  const [open, setOpen] = useState(!compact);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const done = items.filter((i) => i.done).length;
  const all = done === items.length;

  const flip = (item: string, to: boolean) => {
    setError(null);
    setItems((xs) => xs.map((x) => (x.item === item ? { ...x, done: to } : x))); // at once, not after the server
    start(async () => {
      const r = await setStageCheckAction(leadId, item, to);
      if (!r.ok) { setItems((xs) => xs.map((x) => (x.item === item ? { ...x, done: !to } : x))); setError(r.error); }
      else router.refresh();
    });
  };

  const list = (
    <ul className={compact ? "mt-1.5 space-y-0.5" : "space-y-0.5"}>
      {items.map((i) => (
        <li key={i.item}>
          <label className={`flex min-h-7 cursor-pointer items-start gap-2 text-xs ${i.done ? "text-muted line-through decoration-faint" : "text-ink-soft"} ${canWrite ? "" : "cursor-default"}`}>
            <input type="checkbox" checked={i.done} disabled={!canWrite} onChange={(e) => flip(i.item, e.target.checked)} className="mt-0.5 accent-[var(--color-em)]" />
            <span>{i.item}</span>
          </label>
        </li>
      ))}
    </ul>
  );

  if (!compact) return (
    <div>
      <p className="mb-1.5 text-xs text-muted">Before leaving <span className="font-semibold text-ink">{CHECKLIST_STAGE_LABELS[state.stage]}</span> · {done}/{items.length}</p>
      {list}
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-warn">{error}</p>}
    </div>
  );
  return (
    <div className="pb-2">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Exit checklist, ${done} of ${items.length} done`} className={`chip cursor-pointer ${all ? "bg-em-soft! text-em" : ""}`}>
        {all ? "✓ " : ""}{done}/{items.length}
      </button>
      {open && list}
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-warn">{error}</p>}
    </div>
  );
}
