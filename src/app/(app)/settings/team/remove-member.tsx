"use client";

import { useState, useTransition } from "react";
import { UserMinus, RotateCcw } from "lucide-react";
import { removeMemberAction, restoreMemberAction } from "./actions";

type Person = { id: string; name: string };

/** "Remove from team": confirm, choose who takes over their open work, then remove. */
export function RemoveMember({ user, openLeads, openFollowUps, others }: { user: Person; openLeads: number; openFollowUps: number; others: Person[] }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const hasWork = openLeads + openFollowUps > 0;
  if (msg?.ok) return <p role="status" className="text-xs text-stem-strong">{msg.text}</p>;
  if (!open)
    return (
      <button type="button" className="btn btn-sm btn-ghost font-semibold text-ink" onClick={() => setOpen(true)}>
        <UserMinus size={13} strokeWidth={1.75} aria-hidden /> Remove from team
      </button>
    );
  return (
    <div className="w-full rounded-[var(--radius-control)] border border-rule bg-surface-2 p-3 text-sm" role="group" aria-label={`Remove ${user.name}`}>
      <p className="font-semibold">Remove {user.name} from the team?</p>
      <p className="mt-1 text-[13px] text-muted">
        They won't be able to sign in, their login is deleted and they stop receiving leads. Their history stays: past leads, notes and the audit log still show their name. You can restore them later.
      </p>
      {hasWork ? (
        <label className="mt-3 block">
          <span className="label">
            Move their {openLeads} open lead{openLeads === 1 ? "" : "s"} and {openFollowUps} follow-up{openFollowUps === 1 ? "" : "s"} to
          </span>
          <select className="input mt-1 max-w-xs" value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose someone…</option>
            {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      ) : (
        <p className="mt-2 text-[13px] text-muted">They have no open leads or follow-ups.</p>
      )}
      {msg && !msg.ok && <p role="alert" className="mt-2 text-[13px] font-semibold text-ink">{msg.text}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-sm btn-danger"
          disabled={pending || (hasWork && !to)}
          onClick={() => start(async () => {
            const r = await removeMemberAction(user.id, hasWork ? to : null);
            setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
          })}
        >
          {pending ? "Removing…" : `Remove ${user.name}`}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => { setOpen(false); setMsg(null); }}>Cancel</button>
      </div>
    </div>
  );
}

export function RestoreMember({ userId }: { userId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      {msg && <span role="status" className={`text-xs ${msg.ok ? "text-stem-strong" : "font-semibold text-ink"}`}>{msg.text}</span>}
      {!msg?.ok && (
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => {
          const r = await restoreMemberAction(userId);
          setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
        })}>
          <RotateCcw size={13} strokeWidth={1.75} aria-hidden /> {pending ? "Restoring…" : "Restore"}
        </button>
      )}
    </span>
  );
}
