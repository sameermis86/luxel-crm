import Link from "next/link";
import { withPage } from "@/server/page";
import { venueList, partnerList } from "@/server/venues";
import { dateInTz } from "@/lib/dates";
import { fmtDate, fmtMoney, titleCase } from "@/lib/format";
import { PageHeader } from "@/components/page-header";

export const dynamic = "force-dynamic";
export const metadata = { title: "Venues & partners" };

/** Venues we've been asked about (with history and notes) and who sends us work. */
export default async function VenuesPage({ searchParams }: { searchParams: Promise<{ q?: string; tab?: string }> }) {
  const sp = await searchParams;
  const tab = sp.tab === "partners" ? "partners" : "venues";
  const { venues, partners, planners } = await withPage(async (tx, p) => ({
    venues: await venueList(tx, dateInTz(p.now)),
    partners: await partnerList(tx),
    planners: p.settings.setmore.excludeContacts,
  }), "sales:view");
  const q = (sp.q ?? "").trim().toLowerCase();
  const shown = q ? venues.filter((v) => v.name.toLowerCase().includes(q) || (v.city ?? "").toLowerCase().includes(q)) : venues;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Sales"
        title="Venues & partners"
        description="Where our events happen and who sends us work. Venue history and notes also show on each lead at that venue."
        actions={
          <nav className="seg" aria-label="View">
            <Link href="/venues" aria-current={tab === "venues" ? "page" : undefined} className="seg-item">Venues</Link>
            <Link href="/venues?tab=partners" aria-current={tab === "partners" ? "page" : undefined} className="seg-item">Partners</Link>
          </nav>
        }
      />
      {tab === "venues" ? (
        <section className="card overflow-hidden">
          <form className="flex flex-wrap items-center gap-2 p-4" action="/venues">
            <input name="q" defaultValue={sp.q ?? ""} placeholder="Search venues or cities" className="input max-w-xs" aria-label="Search venues" />
            <button className="btn">Search</button>
            <span className="text-sm text-muted">{shown.length} venue{shown.length === 1 ? "" : "s"}</span>
          </form>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-card-2"><tr><th className="th">Venue</th><th className="th text-right">Inquiries</th><th className="th text-right">Booked</th><th className="th text-right">Win rate</th><th className="th text-right">Booked value</th><th className="th">Next event</th><th className="th">Last event</th></tr></thead>
              <tbody className="divide-y divide-edge">
                {shown.slice(0, 300).map((v) => (
                  <tr key={v.key}>
                    <td className="td"><Link href={`/venues/${encodeURIComponent(v.key)}`} className="font-semibold hover:underline">{v.name}</Link>{v.city && <span className="block text-xs text-muted">{v.city}</span>}{v.hasNotes && <span className="chip ml-0 mt-1 border-edge bg-card-2 text-muted">Notes</span>}</td>
                    <td className="td text-right tabular">{v.inquiries}</td>
                    <td className="td text-right tabular">{v.won}</td>
                    <td className="td text-right tabular">{v.won + v.lost ? `${Math.round((v.won / (v.won + v.lost)) * 100)}%` : "—"}</td>
                    <td className="td text-right tabular">{v.booked ? fmtMoney(v.booked) : "—"}</td>
                    <td className="td tabular">{v.nextEvent ? fmtDate(v.nextEvent) : "—"}</td>
                    <td className="td tabular">{v.lastEvent ? fmtDate(v.lastEvent) : "—"}</td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={7} className="td py-10 text-center text-muted">No venues match.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="card overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="text-[length:var(--text-section)]">Who sends us work</h2>
              <p className="mt-1 text-xs text-muted">Leads with source Referral, Venue partner or Wedding show, grouped by the name in the lead&apos;s source detail. Add the referrer&apos;s name there when you know it.</p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-card-2"><tr><th className="th">Referrer</th><th className="th">Type</th><th className="th text-right">Leads</th><th className="th text-right">Booked</th><th className="th text-right">Booked value</th><th className="th">Latest</th></tr></thead>
                <tbody className="divide-y divide-edge">
                  {partners.map((p) => (
                    <tr key={`${p.source}|${p.name}`}>
                      <td className="td font-semibold">{p.name === "Not named" ? <span className="text-muted">Not named</span> : p.name}</td>
                      <td className="td">{titleCase(p.source)}</td>
                      <td className="td text-right tabular">{p.inquiries}</td>
                      <td className="td text-right tabular">{p.won}</td>
                      <td className="td text-right tabular">{p.booked ? fmtMoney(p.booked) : "—"}</td>
                      <td className="td tabular">{fmtDate(p.last.toISOString().slice(0, 10))}</td>
                    </tr>
                  ))}
                  {partners.length === 0 && <tr><td colSpan={6} className="td py-10 text-center text-muted">No referral leads yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card py-3 text-sm">
            <h2 className="text-[length:var(--text-section)]">Planners &amp; partners</h2>
            <p className="mt-1 text-xs text-muted">Marked with &ldquo;Mark as planner&rdquo; on a lead: their bookings and emails never become leads. Managed in Settings.</p>
            <ul className="mt-2 divide-y divide-edge">
              {planners.map((p) => <li key={p} className="py-1.5 font-mono text-xs">{p}</li>)}
              {planners.length === 0 && <li className="py-2 text-muted">None yet.</li>}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
