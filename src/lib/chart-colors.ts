/**
 * Chart colours for the "studio order book" system. Charts carry at most two series:
 * the series that matters in ink, plus either one highlight (a mid bordeaux) or one context grey.
 * Validated with the dataviz validator (light mode, surface #FFFFFF, 2026-12-26):
 *   highlight #A8425B alone: all checks pass (L 0.43-0.78 band, chroma, contrast >= 3:1).
 *   ink #18181A + highlight #A8425B: CVD worst ΔE 25.1 (protan), normal-vision ΔE 34.2, contrast pass.
 *   ink + context grey #8A8A8F: grey 3.5:1 on white; told apart by lightness (ink 17.7:1).
 *   Ink and grey are neutral on purpose, so the validator's band/chroma checks (meant for hued categorical
 *   slots) flag them; the checks that decide legibility (CVD, normal vision, contrast) pass.
 * #C9C9C6 is below 3:1: use it only as a track/background, never as a data series on its own.
 * Values are always also available as text (labels, totals, table view).
 */
const INK = "#18181a", HIGHLIGHT = "#a8425b", CONTEXT = "#8a8a8f", TRACK = "#c9c9c6";
export const C = {
  leads: INK,
  won: INK,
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
  q_signed: INK,
  q_lost: HIGHLIGHT,
  track: TRACK,
  grid: "#e4e4e1",
  axis: "#5c5c61",
  ink: INK,
} as const;
