"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { Sparkles, X } from "lucide-react";
import type { Copilot } from "@/lib/copilot";
import type { ChecklistState } from "@/lib/checklist";
import { StageChecklist } from "@/components/stage-checklist";
import { applyCopilotAction } from "@/app/(app)/leads/actions";

const KEY = "luxel-copilot";

/**
 * The Copilot drawer on a lead: the drafted next message (a person sends it), one-click record updates, and risk
 * flags. Docks right and pushes the page at ≥1280px; overlays below that. Esc closes and returns focus.
 */
export function CopilotDrawer({ leadId, data, canWrite, checklist }: { leadId: string; data: Copilot; canWrite: boolean; checklist?: ChecklistState | null }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const trigger = useRef<HTMLButtonElement>(null);
  const count = data.suggestions.filter((s) => !done[s.id]).length + data.risks.length + (data.draft ? 1 : 0) + (checklist?.open.length ? 1 : 0);

  useEffect(() => {
    let v: string | null = null;
    try { v = localStorage.getItem(KEY); } catch {}
    setOpen(v ? v === "open" : window.matchMedia("(min-width: 1280px)").matches && count > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    document.body.classList.toggle("copilot-open", open);
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { set(false); trigger.current?.focus(); } };
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("keydown", esc); document.body.classList.remove("copilot-open"); };
  }, [open]);
  const set = (v: boolean) => { setOpen(v); try { localStorage.setItem(KEY, v ? "open" : "closed"); } catch {} };

  const apply = (id: string) => start(async () => {
    setError(null);
    const r = await applyCopilotAction(leadId, id);
    if (r.ok) setDone((d) => ({ ...d, [id]: r.message ?? "Done" }));
    else setError(r.error);
  });

  return (
    <>
      <button ref={trigger} type="button" onClick={() => set(!open)} aria-expanded={open} aria-controls="copilot" className="btn-ai">
        <Sparkles size={14} strokeWidth={1.8} aria-hidden />
        Copilot{count > 0 && <span className="tabular">· {count}</span>}
      </button>
      {open && (
        <aside id="copilot" aria-label="Copilot" className="fixed top-14 right-0 bottom-0 z-30 flex w-[360px] max-w-[92vw] flex-col gap-5 overflow-y-auto border-l border-rule bg-surface p-5 shadow-lg xl:shadow-none print:hidden">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-[14px] font-semibold text-ai"><Sparkles size={15} strokeWidth={1.8} aria-hidden />Copilot</span>
            <button type="button" onClick={() => { set(false); trigger.current?.focus(); }} aria-label="Close Copilot" className="grid size-8 place-items-center rounded-[var(--radius-control)] text-muted hover:bg-surface-2 hover:text-ink max-sm:size-11"><X size={16} aria-hidden /></button>
          </div>

          {data.draft && (
            <section aria-labelledby="cp-next">
              <h2 id="cp-next" className="mb-2 text-xs font-semibold text-faint">Next step</h2>
              <div className="rounded-[var(--radius-card)] border border-rule p-3">
                <p className="text-[13px] font-semibold">{data.draft.title}</p>
                <p className="mt-0.5 mb-3 text-xs text-muted">{data.draft.why}</p>
                {canWrite && <Link href={`/leads/${leadId}?msg=${data.draft.purpose}#reminder`} className="btn-ai btn-sm">{data.draft.cta}</Link>}
                <p className="mt-2 text-[11px] text-faint">Opens the draft. Nothing is sent until you send it.</p>
              </div>
            </section>
          )}

          {checklist && (
            <section aria-labelledby="cp-check">
              <h2 id="cp-check" className="mb-2 text-xs font-semibold text-faint">Exit checklist</h2>
              <div className="rounded-[var(--radius-card)] border border-rule p-3"><StageChecklist leadId={leadId} state={checklist} canWrite={canWrite} /></div>
            </section>
          )}

          {data.suggestions.length > 0 && (
            <section aria-labelledby="cp-sugg">
              <h2 id="cp-sugg" className="mb-2 text-xs font-semibold text-faint">Suggested updates</h2>
              <ul className="space-y-2">
                {data.suggestions.map((s) => (
                  <li key={s.id} className="rounded-[var(--radius-card)] border border-rule p-3">
                    <p className="text-[13px] font-semibold">{s.title}</p>
                    <p className="mt-0.5 text-xs text-muted">{s.why}</p>
                    <p className="mt-0.5 mb-2.5 text-[11px] text-faint">{s.source}</p>
                    {done[s.id] ? (
                      <span className="chip bg-em-soft! text-em">{done[s.id]}</span>
                    ) : canWrite ? (
                      <button type="button" disabled={pending} onClick={() => apply(s.id)} className="btn-ai btn-sm">{s.cta}</button>
                    ) : (
                      <span className="chip">View only</span>
                    )}
                  </li>
                ))}
              </ul>
              {error && <p role="alert" className="mt-2 text-xs font-semibold text-warn">{error}</p>}
            </section>
          )}

          {data.risks.length > 0 && (
            <section aria-labelledby="cp-risk">
              <h2 id="cp-risk" className="mb-2 text-xs font-semibold text-faint">Risk flags</h2>
              <ul className="space-y-1.5">
                {data.risks.map((r) => <li key={r.id} className="rounded-[var(--radius-sm)] bg-warn-soft px-2.5 py-2 text-xs text-warn">{r.text}</li>)}
              </ul>
            </section>
          )}

          {count === 0 && <p className="text-[13px] text-muted">Nothing needs doing on this lead right now.</p>}
          <p className="mt-auto border-t border-rule pt-3 text-[11px] text-faint">Built from this lead&apos;s timeline, follow-ups and Goodshuffle status. Every update is logged.</p>
        </aside>
      )}
    </>
  );
}
