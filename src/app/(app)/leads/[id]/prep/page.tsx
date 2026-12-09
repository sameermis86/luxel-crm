import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { withPage } from "@/server/page";
import { appointments, leads, venueNotes } from "@/db/schema";
import { getTimeline } from "@/server/leads/queries";
import { dateCheck } from "@/server/playbook";
import { venueDetail } from "@/server/venues";
import { venueKey } from "@/lib/playbook";
import { fmtDate, fmtDateTime, fmtMoney, fullName, titleCase } from "@/lib/format";
import { STATUS_LABELS } from "@/lib/status";
import { PrintButton } from "./print-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Consultation prep" };

const QUESTIONS: Record<string, string[]> = {
  wedding: [
    "Ceremony and reception in the same room? Any flip between them?",
    "Colour palette and three words for the feel (romantic, modern, lush…)",
    "Must-haves: backdrop, aisle, centrepieces, head table, welcome sign, florals",
    "Guest count, table count and shapes; head table or sweetheart",
    "Venue rules: open flame, load-in time, tear-down deadline",
    "Budget range for decor and florals; anything already booked elsewhere",
    "Planner or coordinator? Who decides on the day?",
  ],
  default: [
    "What's the occasion and the feel you want?",
    "Guest count and room layout",
    "Must-haves and nice-to-haves",
    "Venue rules: load-in, open flame, tear-down",
    "Budget range",
    "Who decides, and by when?",
  ],
};

/** One page to read before a consultation: who, what, history so far, venue notes, the date check, questions. */
export default async function PrepPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await withPage(async (tx, p) => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, id));
    if (!lead) return null;
    const [consult] = await tx
      .select()
      .from(appointments)
      .where(and(eq(appointments.leadId, id), sql`${appointments.status} = 'confirmed' and ${appointments.startsAt} >= ${new Date(p.now.getTime() - 6 * 3_600_000).toISOString()}::timestamptz`))
      .orderBy(appointments.startsAt)
      .limit(1);
    const timeline = (await getTimeline(tx, id, "activities")).slice(-12).reverse();
    const vKey = venueKey(lead.venueName);
    const venue = vKey ? await venueDetail(tx, vKey) : null;
    const [note] = vKey ? await tx.select().from(venueNotes).where(eq(venueNotes.key, vKey)) : [];
    const check = lead.eventDate ? await dateCheck(tx, lead.eventDate, id, p.settings.playbook.maxEventsPerDay) : null;
    return { lead, consult: consult ?? null, timeline, venue, note: note ?? null, check };
  }, "sales:view");
  if (!d) notFound();
  const { lead, consult, timeline, venue, note, check } = d;
  const pastHere = venue?.leads.filter((l) => l.status === "won" && l.id !== lead.id) ?? [];
  const qs = QUESTIONS[lead.eventType] ?? QUESTIONS.default;
  return (
    <div className="mx-auto max-w-3xl space-y-5 print:max-w-none">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Link href={`/leads/${lead.id}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft size={14} /> Back to the lead</Link>
        <PrintButton />
      </div>
      <header className="border-b border-edge pb-4">
        <p className="eyebrow">Consultation prep · {lead.recordId}</p>
        <h1 className="mt-1 text-[30px]">{fullName(lead) || lead.recordId}{lead.partnerName && <span className="text-muted"> &amp; {lead.partnerName}</span>}</h1>
        <p className="mt-1 text-sm">
          {consult ? <><strong className="font-medium">{fmtDateTime(consult.startsAt)}</strong>{consult.serviceName ? ` · ${consult.serviceName}` : ""}{consult.staffName ? ` with ${consult.staffName}` : ""}</> : <span className="text-muted">No consultation booked in Setmore</span>}
        </p>
      </header>

      <Section title="The event">
        <dl className="grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">Type</dt><dd>{titleCase(lead.eventType)}</dd>
          <dt className="text-muted">Date</dt><dd>{fmtDate(lead.eventDate)}</dd>
          <dt className="text-muted">Venue</dt><dd>{lead.venueName ?? "—"}{lead.venueCity ? `, ${lead.venueCity}` : ""}</dd>
          <dt className="text-muted">Guests</dt><dd>{lead.guestCount ?? "—"}</dd>
          <dt className="text-muted">Budget</dt><dd>{lead.budgetMin || lead.budgetMax ? `${fmtMoney(lead.budgetMin)} – ${fmtMoney(lead.budgetMax)}` : "—"}</dd>
          <dt className="text-muted">Quote Builder</dt><dd>{lead.estimateTotal ? fmtMoney(lead.estimateTotal) : "—"}{lead.tierInterest ? ` · ${titleCase(lead.tierInterest)} tier` : ""}</dd>
          <dt className="text-muted">Services</dt><dd>{lead.servicesRequested.length ? lead.servicesRequested.join(", ") : "—"}</dd>
          <dt className="text-muted">Status</dt><dd>{STATUS_LABELS[lead.status]}{lead.quoteValue ? ` · quote ${fmtMoney(lead.quoteValue)}` : ""}</dd>
          <dt className="text-muted">Came from</dt><dd>{titleCase(lead.source)}{lead.sourceDetail ? ` (${lead.sourceDetail})` : ""}</dd>
        </dl>
        {lead.message && <blockquote className="mt-3 rounded-[var(--radius-control)] bg-card-2 px-3 py-2 text-sm whitespace-pre-line">{lead.message}</blockquote>}
      </Section>

      {check && (
        <Section title="That day">
          <p className="text-sm">{check.busy ? <span className="text-amber">Busy: {check.sameDay.filter((x) => x.kind === "booked").length} events already booked (limit {check.max}).</span> : `${check.sameDay.filter((x) => x.kind === "booked").length} other event(s) booked, ${check.sameDay.filter((x) => x.kind === "quote").length} other open quote(s).`}</p>
        </Section>
      )}

      <Section title="Venue">
        {pastHere.length > 0 ? <p className="text-sm">We&apos;ve booked {pastHere.length} event{pastHere.length === 1 ? "" : "s"} here before{pastHere[0]?.eventDate ? ` (latest ${fmtDate(pastHere[0].eventDate)})` : ""}.</p> : <p className="text-sm text-muted">No booked events at this venue yet.</p>}
        {note && (
          <dl className="mt-2 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1 text-sm">
            {note.contact && <><dt className="text-muted">Contact</dt><dd className="whitespace-pre-line">{note.contact}</dd></>}
            {note.loadIn && <><dt className="text-muted">Load-in &amp; rules</dt><dd className="whitespace-pre-line">{note.loadIn}</dd></>}
            {note.notes && <><dt className="text-muted">Notes</dt><dd className="whitespace-pre-line">{note.notes}</dd></>}
          </dl>
        )}
      </Section>

      <Section title="So far">
        {timeline.length === 0 ? <p className="text-sm text-muted">No calls, emails or notes logged yet.</p> : (
          <ul className="space-y-1.5 text-sm">
            {timeline.map(({ e, actorName }) => {
              const p = (e.payload ?? {}) as { summary?: string; direction?: string; body?: string; note?: string };
              const what = e.type === "email_logged" ? (p.direction === "inbound" ? "Email from them" : "Email to them") : e.type === "text_logged" ? "Text" : e.type === "call_logged" ? "Call" : e.type === "meeting_logged" ? "Meeting" : e.type === "note_added" ? "Note" : titleCase(e.type);
              return (
                <li key={e.id} className="grid grid-cols-[110px_1fr] gap-2">
                  <span className="text-xs text-muted tabular">{fmtDate(e.at.toISOString().slice(0, 10))}</span>
                  <span><span className="font-medium">{what}</span>{actorName ? <span className="text-muted"> · {actorName}</span> : null}{(p.summary || p.body || p.note) && <span className="block text-muted">{(p.summary || p.body || p.note)!.slice(0, 200)}</span>}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Questions to cover">
        <ul className="space-y-1.5 text-sm">
          {qs.map((q) => <li key={q} className="flex gap-2"><span aria-hidden className="mt-1 h-3 w-3 shrink-0 rounded-sm border border-edge-strong" />{q}</li>)}
        </ul>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5 print:border-0 print:p-0 print:shadow-none">
      <h2 className="mb-2 text-[17px]">{title}</h2>
      {children}
    </section>
  );
}
