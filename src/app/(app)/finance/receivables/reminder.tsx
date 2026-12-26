"use client";

import { useState } from "react";
import { Copy, Mail, X } from "lucide-react";

/**
 * "Draft reminder": shows an editable payment reminder for a person to copy into their own email.
 * The app never sends it.
 */
export function DraftReminder({ subject, body, to, label = "Draft reminder" }: { subject: string; body: string; to?: string | null; label?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(body);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${text}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  if (!open) return <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}><Mail size={15} strokeWidth={1.75} /> {label}</button>;
  return (
    <div className="mt-2 w-full rounded-[var(--radius-card)] border border-edge bg-card-2 p-3 text-left" role="group" aria-label="Reminder draft">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-semibold">{subject}</p>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)} aria-label="Close draft"><X size={15} strokeWidth={1.75} /></button>
      </div>
      <label className="sr-only" htmlFor={`draft-${subject}`}>Reminder text</label>
      <textarea id={`draft-${subject}`} className="input mt-2 min-h-[240px] w-full text-sm" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-sm" onClick={copy}><Copy size={15} strokeWidth={1.75} /> {copied ? "Copied" : "Copy subject and text"}</button>
        {to && <a className="btn btn-sm" href={`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`}><Mail size={15} strokeWidth={1.75} /> Open in my email</a>}
        <span className="hint">Review it, then send it yourself. Nothing is sent from here.</span>
      </div>
    </div>
  );
}
