import Link from "next/link";
import { withPage } from "@/server/page";
import { can } from "@/server/auth";
import { ensureFloralLibrary, floralWeeks } from "@/server/floral";
import { systemCtx, withCtx } from "@/db/client";
import { addDaysToDate, dateInTz, weekStart } from "@/lib/dates";
import { PageHeader } from "@/components/page-header";
import { GenerateButton } from "./parts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Floral orders" };

const fmt = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });

/** Weeks ahead with fresh flowers: how many events, lines, and what still needs the florist's attention. */
export default async function FloralHome() {
  const d = await withPage(async (tx, p) => {
    const today = dateInTz(p.now);
    // first visit: load the starter library (system context: the library is shared)
    const sys = systemCtx(p.session.orgId);
    await withCtx(sys, (stx) => ensureFloralLibrary(stx, sys));
    return { today, weeks: await floralWeeks(tx, weekStart(today), addDaysToDate(today, 400)), canEdit: can(p.session, "floral:write") };
  }, "floral:view");
  const thisWeek = weekStart(d.today);

  return (
    <div>
      <PageHeader
        title="Floral orders"
        description="Florist sheets and stem orders per week, drafted from each event's fresh-flower lines in Goodshuffle with Luxel's recipes. The team adjusts colours and flowers; their edits are never overwritten."
        actions={d.canEdit ? <GenerateButton /> : undefined}
      />
      {d.weeks.length === 0 ? (
        <p className="border-t border-rule py-6 text-sm text-muted">No fresh flowers on the books yet. They appear here after the Goodshuffle sync{d.canEdit ? ", or press Update from Goodshuffle" : ""}.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-t border-rule text-[13px]">
            <thead><tr className="border-b border-rule"><th className="th pl-0">Week</th><th className="th text-right">Events</th><th className="th text-right">Pieces</th><th className="th">Needs attention</th><th className="th pr-0 text-right">Edited by the team</th></tr></thead>
            <tbody>
              {d.weeks.map((w) => (
                <tr key={w.week} className={`border-b border-rule ${w.week === thisWeek ? "bg-accent-soft" : ""}`}>
                  <td className="td pl-0 font-semibold whitespace-nowrap tabular"><Link href={`/floral/week?start=${w.week}`} className="hover:text-accent">{fmt(w.week)} – {fmt(addDaysToDate(w.week, 6))}{w.week.slice(0, 4) !== d.today.slice(0, 4) ? `, ${w.week.slice(0, 4)}` : ""}</Link>{w.week === thisWeek ? <span className="font-normal text-muted"> (this week)</span> : null}</td>
                  <td className="td text-right tabular">{w.events}</td>
                  <td className="td text-right tabular">{w.lines}</td>
                  <td className={`td ${w.needs_recipe ? "font-semibold" : "text-muted"}`}>{w.needs_recipe ? `${w.needs_recipe} without a recipe` : "–"}</td>
                  <td className="td pr-0 text-right tabular text-muted">{w.edited}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
