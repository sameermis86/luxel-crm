/**
 * Chart colours, v3 (zinc + semantic accents). Theme-aware: every value is a CSS variable from globals.css,
 * so the same chart works in light and dark. At most two series: the one that matters in ink, plus one
 * highlight (--color-chart-2, indigo 600 / 400 in dark) or one context grey (--color-chart-3). Won is emerald.
 * Light: ink #09090B 19.8:1, indigo #4F46E5 6.3:1, emerald #047857 5.5:1, grey #A1A1AA 2.6:1 (context only, never
 * the only series, always labelled) on white; ink vs indigo differ in lightness (L 4 vs 40), so they read apart
 * without hue. Values are always also available as text (labels, totals, table view).
 */
const INK = "var(--color-ink)", HIGHLIGHT = "var(--color-chart-2)", CONTEXT = "var(--color-chart-3)", TRACK = "var(--color-surface-3)", WON = "var(--color-em)";
export const C = {
  leads: INK,
  won: WON,
  revenue: INK, // Finance: booked contract value (single series)
  prevYear: CONTEXT, // Finance year over year: last year as the context bar next to this year (ink)
  qualified: INK,
  needs_info: HIGHLIGHT,
  unqualified: CONTEXT,
  open: INK,
  quote_out: HIGHLIGHT, // forecast: expected from open quotes, stacked on signed (ink)
  lost: HIGHLIGHT, // second series beside won / income
  ch_quote_builder: INK,
  ch_contact_us_form: HIGHLIGHT,
  ch_goodshuffle: CONTEXT,
  ch_other: TRACK,
  q_quote_sent: CONTEXT,
  q_signed: WON,
  q_lost: HIGHLIGHT,
  track: TRACK,
  grid: "var(--color-rule)",
  axis: "var(--color-muted)",
  ink: INK,
} as const;
