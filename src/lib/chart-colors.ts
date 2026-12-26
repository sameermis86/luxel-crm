/**
 * Chart colours for the "studio order book" system: near-black for the series that matters, greys for context,
 * bordeaux (the accent) only for one highlighted series. Series are told apart by lightness, not hue, so they stay
 * distinct for every kind of colour-vision deficiency; values are always also available as text (labels, table view).
 * Luminance steps on white: ink 17.7:1, accent 10.1:1, mid 3.5:1, light 1.7:1 (light is a context fill only, never alone).
 */
const INK = "#18181a", ACCENT = "#7b1e36", MID = "#8a8a8f", LIGHT = "#c9c9c6";
export const C = {
  leads: INK,
  won: INK,
  revenue: INK, // Finance: booked contract value (single series)
  prevYear: LIGHT, // Finance year over year: last year as a light context bar next to this year
  qualified: INK,
  needs_info: MID,
  unqualified: LIGHT,
  open: INK,
  quote_out: ACCENT,
  lost: MID,
  ch_quote_builder: INK,
  ch_contact_us_form: ACCENT,
  ch_goodshuffle: MID,
  ch_other: LIGHT,
  q_quote_sent: MID,
  q_signed: INK,
  q_lost: LIGHT,
  grid: "#e4e4e1",
  axis: "#5c5c61",
  ink: INK,
} as const;
