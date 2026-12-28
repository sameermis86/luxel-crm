import { NextResponse } from "next/server";
import Papa from "papaparse";
import { withCtx } from "@/db/client";
import { getSession, ctxFor, can } from "@/server/auth";
import { movedBackForReview } from "@/server/won";
import { STATUS_LABELS } from "@/lib/status";
import { dateInTz } from "@/lib/dates";

/** CSV of the Bookings review list: leads the Won check moved back, with the likely order list row and the names nearby. */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!can(session, "finance:view") || !can(session, "sales:view")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const rows = await withCtx(ctxFor(session), (tx) => movedBackForReview(tx));
  const sorted = [...rows.filter((r) => r.likely), ...rows.filter((r) => !r.likely)];
  const fields = ["record_id", "name", "partner", "event_date", "status_now", "likely_on_order_list", "likely_event_date", "order_list_names_within_a_day"];
  const csv = Papa.unparse({ fields, data: sorted.map((r) => ({
      record_id: r.recordId,
      name: [r.firstName, r.lastName].filter(Boolean).join(" "),
      partner: r.partnerName ?? "",
      event_date: r.eventDate ?? "",
      status_now: STATUS_LABELS[r.status as keyof typeof STATUS_LABELS] ?? r.status,
      likely_on_order_list: r.likely?.client ?? "",
      likely_event_date: r.likely?.eventDate ?? "",
      order_list_names_within_a_day: r.nearby.join("; "),
    })).map((o) => fields.map((f) => o[f as keyof typeof o])) });
  return new NextResponse("\ufeff" + csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="luxel-won-review-${dateInTz(new Date())}.csv"` },
  });
}
