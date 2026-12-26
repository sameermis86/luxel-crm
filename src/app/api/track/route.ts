import { NextResponse, type NextRequest } from "next/server";
import { allowedOrigin, funnelEventSchema, MAX_TRACK_BYTES } from "@/lib/funnel";
import { recordFunnelEvent } from "@/server/funnel";
import { resolveOrgId } from "@/server/org";

export const dynamic = "force-dynamic";

/**
 * POST /api/track — anonymous funnel events from the website estimator (no personal data; see src/lib/funnel.ts).
 * Public on purpose: only accepts events from luxeldecor.com / Wix's embed host, validated strictly and small.
 * Sent with navigator.sendBeacon as text/plain, so browsers need no preflight. Answers 204 either way it's stored.
 */
const cors = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin ?? "",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
});

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!allowedOrigin(origin, (process.env.TRACK_EXTRA_ORIGINS ?? "").split(",").filter(Boolean))) {
    return NextResponse.json({ error: "origin not allowed" }, { status: 403 });
  }
  const raw = await req.text();
  if (raw.length > MAX_TRACK_BYTES) return NextResponse.json({ error: "payload too large" }, { status: 413, headers: cors(origin) });
  let parsed;
  try {
    parsed = funnelEventSchema.safeParse(JSON.parse(raw));
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400, headers: cors(origin) });
  }
  if (!parsed.success) return NextResponse.json({ error: "invalid event" }, { status: 400, headers: cors(origin) });
  try {
    const orgId = await resolveOrgId();
    if (!orgId) throw new Error("no org");
    await recordFunnelEvent(orgId, parsed.data);
    return new NextResponse(null, { status: 204, headers: cors(origin) });
  } catch (err) {
    console.error("[track] failed to store event", { tool: parsed.data.tool, event: parsed.data.event, err });
    return NextResponse.json({ error: "not stored" }, { status: 500, headers: cors(origin) });
  }
}

export function OPTIONS(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!allowedOrigin(origin)) return new NextResponse(null, { status: 403 });
  return new NextResponse(null, { status: 204, headers: cors(origin) });
}
