import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { venueDetail, venueList } from "@/server/venues";
import { dateInTz } from "@/lib/dates";
import { StatusPill } from "@/components/badges";
import { fmtDate, fmtMoney, fullName } from "@/lib/format";
import { VenueNotesForm } from "./notes-form";
import { VenueMerge } from "./merge-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Venue" };

export default async function VenuePage({ params }: { params: Promise<{ key: string }> }) {
  const key = decodeURIComponent((await params).key);
  if (key.length > 200) notFound();
  const { v, all, page } = await withPage(async (tx, p) => ({ v: await venueDetail(tx, key), all: await venueList(tx, dateInTz(p.now)) }), "sales:view");
  if (!v) notFound();
  // a venue that was merged away opens the venue it now belongs to
  if (v.key !== key) redirect(`/venues/${encodeURIComponent(v.key)}`);
  const canEdit = can(page.session, "leads:write");
  const options = all.filter((o) => o.key !== v.key).sort((a, b) => a.name.localeCompare(b.name)).map((o) => ({ key: o.key, name: o.name, inquiries: o.inquiries }));
  const won = v.leads.filter((l) => l.status === "won");
  const decided = v.leads.filter((l) => l.status === "won" || l.status === "lost").length;
  return (
    <div className="space-y-6">
      <Link href="/venues" className="inline-flex items-center gap-1 text-sm text-muted max-sm:min-h-11 hover:text-ink"><ArrowLeft size={14} /> Venues</Link>
      <header>
        <p className="eyebrow">Venue</p>
        <h1 className="mt-1 text-[length:var(--text-figure)]">{v.name}</h1>
        <p className="mt-1 text-sm text-muted">
          {v.leads.length} inquir{v.leads.length === 1 ? "y" : "ies"} · {won.length} booked{decided ? ` (${Math.round((won.length / decided) * 100)}% of decided)` : ""}
          {won.length ? ` · ${fmtMoney(won.reduce((s, l) => s + (l.value ?? 0), 0))} booked value` : ""}
        </p>
      </header>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <section className="card overflow-hidden">
            <h2 className="px-5 pt-5 text-[length:var(--text-section)]">Leads at this venue</h2>
            <ul className="mt-3 divide-y divide-edge text-sm">
              {v.leads.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                  <span className="min-w-0"><Link href={`/leads/${l.id}`} className="font-semibold hover:underline">{fullName(l) || l.recordId}</Link> <span className="text-xs text-muted">{fmtDate(l.eventDate)}</span></span>
                  <span className="flex items-center gap-3"><span className="tabular text-muted">{l.value ? fmtMoney(l.value) : ""}</span><StatusPill status={l.status} /></span>
                </li>
              ))}
              {v.leads.length === 0 && <li className="px-5 py-4 text-muted">No leads yet.</li>}
            </ul>
          </section>
          {v.ops.length > 0 && (
            <section className="card py-3 text-sm">
              <h2 className="text-[length:var(--text-section)]">Events we&apos;ve done here</h2>
              <ul className="mt-2 divide-y divide-edge">
                {v.ops.map((o) => (
                  <li key={o.id} className="py-2">
                    <Link href={`/ops/events/${o.id}`} className="hover:underline">{o.name}</Link> <span className="text-xs text-muted">{fmtDate(o.eventDate)}</span>
                    {o.notesInternal && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{o.notesInternal}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="space-y-6">
        <section className="card py-3">
          <h2 className="mb-3 text-[length:var(--text-section)]">Team notes</h2>
          <VenueNotesForm
            venueKey={v.key}
            canEdit={canEdit}
            initial={{ name: v.name, address: v.note?.address ?? null, contact: v.note?.contact ?? null, loadIn: v.note?.loadIn ?? null, notes: v.note?.notes ?? null }}
          />
          {v.note && <p className="hint mt-3">Updated {v.note.updatedAt.toLocaleDateString("en-CA", { timeZone: "America/Toronto", dateStyle: "medium" })}</p>}
        </section>
        <section className="card py-3">
          <h2 className="mb-1 text-[length:var(--text-section)]">Merge venues</h2>
          <p className="hint mb-3">Same place under another name? Merge it here so its leads and history count as one venue.</p>
          <VenueMerge venueKey={v.key} venueName={v.name} options={options} merged={v.merged} canEdit={canEdit} />
        </section>
        </div>
      </div>
    </div>
  );
}
