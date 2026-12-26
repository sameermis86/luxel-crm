import { z } from "zod";

/**
 * Anonymous funnel events from public tools (the website estimator). No personal data is accepted:
 * the payload is a tool, a random per-visit id, an event, a step and the event category the visitor picked.
 */

export const FUNNEL_TOOLS = ["estimator"] as const;
export const FUNNEL_EVENTS = ["tool_viewed", "tool_started", "step_viewed", "lead_captured", "cta_clicked"] as const;
export const ESTIMATOR_STEPS = ["details", "style", "contact", "florals", "rentals", "review", "custom", "submitted", "reserve", "email_estimate", "book_consultation"] as const;
export const ESTIMATOR_CONTEXTS = ["weddings", "social", "corporate", "other"] as const;

export const funnelEventSchema = z
  .object({
    tool: z.enum(FUNNEL_TOOLS),
    session: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    event: z.enum(FUNNEL_EVENTS),
    step: z.enum(ESTIMATOR_STEPS).optional(),
    context: z.enum(ESTIMATOR_CONTEXTS).optional(),
  })
  .strict(); // unknown keys (e.g. an email someone tries to send) reject the whole event
export type FunnelEvent = z.infer<typeof funnelEventSchema>;

export const MAX_TRACK_BYTES = 1024;

/** Sites allowed to send events: luxeldecor.com and Wix's HTML-embed host (the estimator runs in an iframe there). */
export function allowedOrigin(origin: string | null, extra: string[] = []): boolean {
  if (!origin) return false;
  let host: string;
  try {
    const u = new URL(origin);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && u.hostname === "localhost")) return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost") return true;
  if (host === "luxeldecor.com" || host.endsWith(".luxeldecor.com")) return true;
  if (host.endsWith(".filesusr.com")) return true;
  return extra.some((e) => e.toLowerCase() === host);
}

/** Funnel rows in order: label, which (event, step) counts, as distinct visits. */
export const ESTIMATOR_FUNNEL: { key: string; label: string; event: (typeof FUNNEL_EVENTS)[number]; step: string }[] = [
  { key: "viewed", label: "Opened the estimator page", event: "tool_viewed", step: "" },
  { key: "started", label: "Started", event: "tool_started", step: "" },
  { key: "details", label: "Event details", event: "step_viewed", step: "details" },
  { key: "style", label: "Chose a style screen", event: "step_viewed", step: "style" },
  { key: "contact", label: "Reached contact details", event: "step_viewed", step: "contact" },
  { key: "contact_given", label: "Gave contact details", event: "lead_captured", step: "contact" },
  { key: "florals", label: "Florals", event: "step_viewed", step: "florals" },
  { key: "review", label: "Reached the review", event: "step_viewed", step: "review" },
  { key: "submitted", label: "Sent their selections", event: "lead_captured", step: "submitted" },
  { key: "reserve", label: "Clicked “Reserve my date”", event: "cta_clicked", step: "reserve" },
  { key: "book", label: "Clicked “Book my consultation”", event: "cta_clicked", step: "book_consultation" },
];

/** Turn distinct-visit counts per (event, step) into funnel rows with the share of visits that started. */
export function funnelRows(counts: { event: string; step: string; visits: number }[]) {
  const get = (event: string, step: string) => counts.find((c) => c.event === event && c.step === step)?.visits ?? 0;
  const started = get("tool_started", "");
  let prev: number | null = null;
  return ESTIMATOR_FUNNEL.map((r) => {
    const visits = get(r.event, r.step);
    const row = { ...r, visits, ofStarted: started ? visits / started : null, fromPrevious: prev ? visits / prev : null };
    prev = visits || prev;
    return row;
  });
}
