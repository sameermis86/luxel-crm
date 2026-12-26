"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Check, Mail, MessageSquareText } from "lucide-react";
import { renderEmail, renderSms, smsHref, type SmsLead } from "@/lib/sms";
import { PURPOSE_LABELS, type Purpose } from "@/lib/playbook";
import { logTextAction } from "./actions";

export interface ComposerLead extends Omit<SmsLead, "createdAt" | "smsOptOutAt"> {
  id: string;
  phoneE164: string;
}

/**
 * One-tap SMS from the office iPhone: pick a template, adjust it, "Open in Messages" fills the text
 * in the phone's Messages app (sms: link); after sending there, "Mark as sent" logs it on the lead.
 */
export function TextComposer({ lead, templates, senderName, compact, purpose = "reminder", reviewUrl, initialIndex = 0 }: { lead: ComposerLead; templates: { label: string; body: string }[]; senderName: string; compact?: boolean; purpose?: Purpose; reviewUrl?: string; initialIndex?: number }) {
  const router = useRouter();
  const [t, setT] = useState(Math.min(initialIndex, templates.length - 1));
  const initial = useMemo(() => renderSms(templates[Math.min(initialIndex, templates.length - 1)]?.body ?? "", { ...lead, createdAt: new Date(), smsOptOutAt: null }, { senderName, reviewUrl }), [lead, templates, senderName, reviewUrl, initialIndex]);
  const [text, setText] = useState(initial);
  const [opened, setOpened] = useState(false);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const pick = (i: number) => {
    setT(i);
    setText(renderSms(templates[i].body, { ...lead, createdAt: new Date(), smsOptOutAt: null }, { senderName, reviewUrl }));
    setOpened(false);
  };

  if (msg?.ok) return <p role="status" className="flex items-center gap-1.5 text-sm text-stem-strong"><Check size={15} aria-hidden /> {msg.text}</p>;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-x-4" role="radiogroup" aria-label="Message template">
        {templates.map((x, i) => (
          <button key={i} type="button" role="radio" aria-checked={t === i} onClick={() => pick(i)}
            className={`inline-flex min-h-9 items-center border-b-2 px-1 text-[13px] font-semibold max-sm:min-h-11 ${t === i ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {x.label}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="sr-only">Message</span>
        <textarea value={text} onChange={(e) => { setText(e.target.value); setOpened(false); }} rows={compact ? 4 : 5} className="input text-[13px] leading-relaxed" />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <a href={smsHref(lead.phoneE164, text)} onClick={() => setOpened(true)} className={opened ? "btn btn-sm" : "btn btn-sm"}>
          <MessageSquareText size={13} strokeWidth={1.75} aria-hidden /> Open in Messages
        </a>
        <button
          type="button"
          disabled={pending}
          className={opened ? "btn btn-sm" : "btn btn-sm"}
          onClick={() =>
            start(async () => {
              const r = await logTextAction(lead.id, text, purpose);
              setMsg(r.ok ? { ok: true, text: "Text logged on the lead" } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            })
          }
        >
          <Check size={13} strokeWidth={1.75} aria-hidden /> {pending ? "Logging…" : "Mark as sent"}
        </button>
        <span className="text-xs text-muted tabular">{text.length} chars{text.length > 160 ? ` · ${Math.ceil(text.length / 153)} texts` : ""}</span>
      </div>
      {opened && <p className="hint">Sent it in Messages? Tap <strong className="font-semibold text-ink">Mark as sent</strong> so the lead shows it.</p>}
      {msg && !msg.ok && <p role="alert" className="text-sm font-semibold text-ink">{msg.text}</p>}
    </div>
  );
}

/** "They replied STOP": no more texts (shown on the lead page). */
export function SmsOptOutToggle({ leadId, optedOut }: { leadId: string; optedOut: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={optedOut}
        disabled={pending}
        onChange={(e) => {
          const v = e.target.checked;
          if (!v && !confirm("Only allow texts again if they asked to be texted. Continue?")) return;
          start(async () => {
            const { setSmsOptOutAction } = await import("./actions");
            const r = await setSmsOptOutAction(leadId, v);
            if (r.ok) router.refresh();
            else setErr(r.error);
          });
        }}
      />
      They asked not to be texted (replied STOP)
      {err && <span className="text-xs font-semibold text-ink">{err}</span>}
    </label>
  );
}

/* ----------------------------- email ----------------------------- */

export interface EmailComposerLead { id: string; email: string; firstName: string | null; eventType: SmsLead["eventType"]; eventDate: string | null; venueName: string | null }

/** Reviewed reminder email: pick a template, edit, Send (from info@; nothing goes out without the click). */
export function EmailComposer({ lead, templates, senderName, signature, compact, purpose = "reminder", reviewUrl, inReplyTo = null, initialIndex = 0 }: {
  lead: EmailComposerLead; templates: { label: string; subject: string; body: string }[]; senderName: string; signature: string; compact?: boolean;
  purpose?: Purpose; reviewUrl?: string; inReplyTo?: string | null; initialIndex?: number;
}) {
  const router = useRouter();
  const fill = (i: number) => renderEmail(templates[i], lead, { senderName, signature, unsubscribeUrl: "", reviewUrl });
  const first = Math.min(initialIndex, templates.length - 1);
  const [t, setT] = useState(first);
  const [subject, setSubject] = useState(() => fill(first).subject);
  const [body, setBody] = useState(() => fill(first).body);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = (i: number) => { setT(i); const f = fill(i); setSubject(f.subject); setBody(f.body); };

  if (msg?.ok) return <p role="status" className="flex items-center gap-1.5 text-sm text-stem-strong"><Check size={15} aria-hidden /> {msg.text}</p>;
  return (
    <div className="space-y-2">
      {templates.length > 1 && <div className="flex flex-wrap gap-x-4" role="radiogroup" aria-label="Email template">
        {templates.map((x, i) => (
          <button key={i} type="button" role="radio" aria-checked={t === i} onClick={() => pick(i)}
            className={`inline-flex min-h-9 items-center border-b-2 px-1 text-[13px] font-semibold max-sm:min-h-11 ${t === i ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
            {x.label}
          </button>
        ))}
      </div>}
      <p className="text-xs text-muted">To <span className="font-semibold text-ink">{lead.email}</span> · from info@</p>
      <label className="block"><span className="sr-only">Subject</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} className="input text-[13px] font-semibold" aria-label="Subject" />
      </label>
      <label className="block"><span className="sr-only">Email</span>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={compact ? 6 : 8} className="input text-[13px] leading-relaxed" aria-label="Email text" />
      </label>
      <p className="rounded-[var(--radius-control)] bg-card-2 px-3 py-2 text-xs whitespace-pre-line text-muted">
        {senderName}{"\n"}{signature}{"\n\n"}Don&apos;t want these emails? Unsubscribe: <span className="underline">link added automatically</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending}
          className="btn btn-sm"
          onClick={() => {
            if (!confirm(`Send this email to ${lead.email}?`)) return;
            start(async () => {
              const { sendReminderEmailAction } = await import("./actions");
              const r = await sendReminderEmailAction(lead.id, subject, body, purpose, inReplyTo);
              setMsg(r.ok ? { ok: true, text: r.message ?? "Email sent" } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            });
          }}
        >
          <Mail size={13} strokeWidth={1.75} aria-hidden /> {pending ? "Sending…" : "Send email"}
        </button>
      </div>
      {msg && !msg.ok && <p role="alert" className="text-sm font-semibold text-ink">{msg.text}</p>}
    </div>
  );
}

/** Text | Email tabs over the two composers (only the channels this lead can get). */
export function ReminderComposer(props: {
  canText: boolean; canEmail: boolean; textLead: ComposerLead | null; emailLead: EmailComposerLead | null;
  sms: { templates: { label: string; body: string }[]; senderName: string };
  email: { templates: { label: string; subject: string; body: string }[]; signature: string };
  compact?: boolean;
  purpose?: Purpose; reviewUrl?: string; inReplyTo?: string | null; initialIndex?: number;
}) {
  const [ch, setCh] = useState<"text" | "email">(props.canText ? "text" : "email");
  const both = props.canText && props.canEmail;
  return (
    <div className="space-y-2.5">
      {both && (
        <div className="seg" role="tablist" aria-label="Send by">
          {(["text", "email"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={ch === k} aria-current={ch === k ? "page" : undefined} onClick={() => setCh(k)} className="seg-item text-[13px]">
              {k === "text" ? "Text" : "Email"}
            </button>
          ))}
        </div>
      )}
      {ch === "text" && props.canText && props.textLead && <TextComposer compact={props.compact} lead={props.textLead} templates={props.sms.templates} senderName={props.sms.senderName} purpose={props.purpose} reviewUrl={props.reviewUrl} initialIndex={props.initialIndex} />}
      {ch === "email" && props.canEmail && props.emailLead && <EmailComposer compact={props.compact} lead={props.emailLead} templates={props.email.templates} senderName={props.sms.senderName} signature={props.email.signature} purpose={props.purpose} reviewUrl={props.reviewUrl} inReplyTo={props.inReplyTo} initialIndex={props.initialIndex} />}
    </div>
  );
}

/** "Unsubscribed from emails" toggle for the lead page. */
export function EmailOptOutToggle({ leadId, optedOut }: { leadId: string; optedOut: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={optedOut} disabled={pending} onChange={(e) => {
        const v = e.target.checked;
        if (!v && !confirm("Only allow emails again if they asked to hear from us. Continue?")) return;
        start(async () => {
          const { setEmailOptOutAction } = await import("./actions");
          const r = await setEmailOptOutAction(leadId, v);
          if (r.ok) router.refresh();
        });
      }} />
      Unsubscribed from emails
    </label>
  );
}

/* ----------------------------- message panel (all playbook purposes) ----------------------------- */

export interface PurposeOption {
  purpose: Purpose;
  canText: boolean;
  canEmail: boolean;
  /** why a channel isn't available (shown under the composer) */
  note: string | null;
  sms: { label: string; body: string }[];
  email: { label: string; subject: string; body: string }[];
  /** which template to start on (e.g. quote follow-up 2) */
  initialIndex?: number;
}

/** Chips for each kind of message this lead can get now, over the Text | Email composer. */
export function MessagePanel(props: {
  options: PurposeOption[]; initial: Purpose | null; textLead: ComposerLead | null; emailLead: EmailComposerLead | null;
  senderName: string; signature: string; reviewUrl: string; inReplyTo: string | null;
}) {
  const usable = props.options.filter((o) => o.canText || o.canEmail);
  const [p, setP] = useState<Purpose | null>(props.initial && usable.some((o) => o.purpose === props.initial) ? props.initial : usable[0]?.purpose ?? null);
  const o = usable.find((x) => x.purpose === p);
  if (!usable.length) return <p className="text-sm text-muted">No message can go to this lead right now.</p>;
  return (
    <div className="space-y-3">
      {usable.length > 1 && (
        <div className="seg flex-wrap" role="tablist" aria-label="Kind of message">
          {usable.map((x) => (
            <button key={x.purpose} type="button" role="tab" aria-selected={p === x.purpose} aria-current={p === x.purpose ? "page" : undefined} onClick={() => setP(x.purpose)} className="seg-item text-[13px]">
              {PURPOSE_LABELS[x.purpose]}
            </button>
          ))}
        </div>
      )}
      {o && (
        <ReminderComposer
          key={o.purpose}
          canText={o.canText}
          canEmail={o.canEmail}
          textLead={o.canText ? props.textLead : null}
          emailLead={o.canEmail ? props.emailLead : null}
          sms={{ templates: o.sms, senderName: props.senderName }}
          email={{ templates: o.email, signature: props.signature }}
          purpose={o.purpose}
          reviewUrl={props.reviewUrl}
          inReplyTo={o.purpose === "reply" ? props.inReplyTo : null}
          initialIndex={o.initialIndex}
        />
      )}
      {o?.note && <p className="text-xs text-muted">{o.note}</p>}
    </div>
  );
}
