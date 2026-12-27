import { z } from "zod";

/**
 * Floral orders: the florist sheet for each event ("Orders Master" in the 2026 OneDrive files) and the weekly stem order
 * ("Order" tab). Pure functions; the server feeds them Goodshuffle lines (ops_items), florist lines and the recipe library.
 */

export type Stems = Record<string, number>;
export interface Recipe { id: string; name: string; match: string[]; priority: number; perFoot: boolean; stems: Stems; active: boolean }
export interface GsItem { id: string; eventId: string; area: string; name: string; qty: number; removedAt: Date | string | null }
export interface FloralLine { id: string; eventId: string; opsItemId: string | null; name: string; area: string | null; quantity: number; recipeId: string | null; stems: Stems; edited: boolean; removedAt: Date | string | null }

/** Fresh flowers only: silk, faux and LED pieces come from inventory, not the florist. */
export function isFreshItem(name: string): boolean {
  const n = name.toLowerCase();
  if (/\b(silk|faux|artificial|led|acrylic|empty)\b/.test(n)) return false;
  return /(fresh|bouquet|boutonniere|corsage|crown|petals|flower ball|single roses in a tube)/.test(n);
}

/** Feet in an item name: "6 ft Long and Low…" → 6, "Runner (4 feet)" → 4. */
export function feetFrom(name: string): number | null {
  const m = name.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(?:ft|feet|foot)\b/);
  return m ? Number(m[1]) : null;
}
export const DEFAULT_RUNNER_FEET = 4;

/** Recipe match groups are stored as "word|word" strings: every word must appear in the item name. Highest priority wins. */
export function pickRecipe(name: string, recipes: Recipe[]): Recipe | null {
  const n = name.toLowerCase().replace(/\s+/g, " ");
  let best: { r: Recipe; score: number } | null = null;
  for (const r of recipes) {
    if (!r.active) continue;
    for (const g of r.match) {
      const words = g.split("|").map((w) => w.trim()).filter(Boolean);
      if (!words.length || !words.every((w) => n.includes(w))) continue;
      const score = r.priority * 100 + words.length;
      if (!best || score > best.score) best = { r, score };
    }
  }
  return best?.r ?? null;
}

const sameStems = (a: Stems, b: Stems) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());

/**
 * What to change so each event's florist sheet reflects its Goodshuffle fresh-flower lines, without touching the team's work:
 * new fresh lines become draft florist lines; unedited drafts follow quantity/recipe changes; lines whose Goodshuffle item was
 * removed are flagged (never deleted). Lines the team added or edited are left alone.
 */
export function planFloralLines(items: GsItem[], lines: FloralLine[], recipes: Recipe[]) {
  const byItem = new Map(lines.filter((l) => l.opsItemId).map((l) => [l.opsItemId!, l]));
  const create: Omit<FloralLine, "id" | "edited" | "removedAt">[] = [];
  const update: { id: string; quantity: number; recipeId: string | null; stems: Stems }[] = [];
  const flagRemoved: string[] = [];
  const unmatched: GsItem[] = [];
  for (const it of items) {
    if (!isFreshItem(it.name)) continue;
    const line = byItem.get(it.id);
    if (it.removedAt) {
      if (line && !line.removedAt) flagRemoved.push(line.id);
      continue;
    }
    const r = pickRecipe(it.name, recipes);
    if (!r) unmatched.push(it);
    const quantity = r?.perFoot ? it.qty * (feetFrom(it.name) ?? DEFAULT_RUNNER_FEET) : it.qty;
    const stems = r?.stems ?? {};
    if (!line) {
      create.push({ eventId: it.eventId, opsItemId: it.id, name: it.name, area: it.area, quantity, recipeId: r?.id ?? null, stems });
    } else if (!line.edited && !line.removedAt && (line.quantity !== quantity || line.recipeId !== (r?.id ?? null) || !sameStems(line.stems, stems))) {
      update.push({ id: line.id, quantity, recipeId: r?.id ?? null, stems });
    }
  }
  return { create, update, flagRemoved, unmatched };
}

/** Stems needed per flower for a set of lines (removed lines don't count). */
export function stemTotals(lines: Pick<FloralLine, "quantity" | "stems" | "removedAt">[]): Stems {
  const t: Stems = {};
  for (const l of lines) {
    if (l.removedAt) continue;
    for (const [f, per] of Object.entries(l.stems)) t[f] = (t[f] ?? 0) + per * l.quantity;
  }
  for (const f of Object.keys(t)) t[f] = Math.round(t[f] * 100) / 100;
  return t;
}

export interface CatalogFlower { name: string; supplier: string | null; packSize: number; unit: string }
export interface OrderedEntry { flower: string; ordered: number | null; supplier: string | null; note: string | null }

/** The weekly order sheet: needed, rounded up to the supplier's pack, what the team ordered, and the difference (ordered − needed). */
export function orderSheet(totals: Stems, catalog: CatalogFlower[], ordered: OrderedEntry[] = []) {
  const cat = new Map(catalog.map((c) => [c.name, c]));
  const ord = new Map(ordered.map((o) => [o.flower, o]));
  const names = [...new Set([...Object.keys(totals), ...ordered.map((o) => o.flower)])];
  const rows = names.map((flower) => {
    const needed = totals[flower] ?? 0;
    const c = cat.get(flower);
    const pack = c && c.packSize > 0 ? c.packSize : 1;
    const suggested = needed > 0 ? Math.ceil(needed / pack - 1e-9) * pack : 0;
    const o = ord.get(flower);
    const supplier = o?.supplier ?? c?.supplier ?? null;
    return { flower, unit: c?.unit ?? "stem", needed, pack, suggested, supplier, ordered: o?.ordered ?? null, note: o?.note ?? null, difference: o?.ordered != null ? Math.round((o.ordered - needed) * 100) / 100 : null, inCatalog: !!c };
  });
  rows.sort((a, b) => (a.supplier ?? "~").localeCompare(b.supplier ?? "~") || a.flower.localeCompare(b.flower));
  return rows;
}

/** "7 Playa Blanca rose, 8 White hydrangea, 0.33 Eucalyptus" ⇄ { "Playa Blanca rose": 7, ... }. Fractions like 1/3 are allowed. */
export function parseStems(text: string): { stems: Stems; errors: string[] } {
  const stems: Stems = {}, errors: string[] = [];
  for (const raw of text.split(/[,\n;]+/)) {
    const part = raw.trim();
    if (!part) continue;
    const m = part.match(/^(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*(?:x\s*)?(.+)$/i);
    if (!m) { errors.push(part); continue; }
    const [num, den] = m[1].split("/").map((x) => Number(x.trim()));
    const qty = den ? num / den : num;
    const name = m[2].trim();
    if (!(qty > 0) || !name) { errors.push(part); continue; }
    stems[name] = Math.round(((stems[name] ?? 0) + qty) * 1000) / 1000;
  }
  return { stems, errors };
}
export const formatStems = (s: Stems) => Object.entries(s).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([f, q]) => `${Math.round(q * 100) / 100} ${f}`).join(", ");

/* ------------------------------ next-gen: swaps, cost, order-by ------------------------------ */

/** Swap one flower for another in a recipe (wholesaler out, palette change). `ratio` scales the count (e.g. 2 spray roses per rose). */
export function swapFlower(stems: Stems, from: string, to: string, ratio = 1): Stems {
  if (!(from in stems) || from === to) return stems;
  const out: Stems = {};
  for (const [f, q] of Object.entries(stems)) {
    const name = f === from ? to : f;
    const add = f === from ? q * ratio : q;
    out[name] = Math.round(((out[name] ?? 0) + add) * 1000) / 1000;
  }
  return out;
}

/** Floral cost of lines at catalog prices (stems actually needed, before pack rounding); flowers without a price are listed. */
export function linesCost(lines: Pick<FloralLine, "quantity" | "stems" | "removedAt">[], prices: Map<string, number | null>) {
  let cost = 0;
  const unpriced = new Set<string>();
  for (const l of lines) {
    if (l.removedAt) continue;
    for (const [f, per] of Object.entries(l.stems)) {
      const p = prices.get(f);
      if (p == null) unpriced.add(f);
      else cost += p * per * l.quantity;
    }
  }
  return { cost: Math.round(cost * 100) / 100, unpriced: [...unpriced].sort() };
}

const minusDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);

/** Order-by date per flower: the first event that needs it, minus that flower's lead days. The week's date is the earliest. */
export function orderByDates(events: { eventDate: string; lines: Pick<FloralLine, "stems" | "removedAt">[] }[], leadDays: Map<string, number>, fallbackLead = 4) {
  const first = new Map<string, string>();
  for (const e of [...events].sort((a, b) => a.eventDate.localeCompare(b.eventDate))) {
    for (const l of e.lines) {
      if (l.removedAt) continue;
      for (const f of Object.keys(l.stems)) if (!first.has(f)) first.set(f, e.eventDate);
    }
  }
  const byFlower = new Map<string, string>();
  for (const [f, d] of first) byFlower.set(f, minusDays(d, leadDays.get(f) ?? fallbackLead));
  const week = [...byFlower.values()].sort()[0] ?? null;
  return { byFlower, week };
}

/* ------------------------------ source: the invoices folder ------------------------------ */

export const invoicePieceSchema = z.object({
  key: z.string().min(1).max(80),
  section: z.string().max(300).nullish(),
  qty: z.number().positive().max(10_000),
  piece: z.string().trim().min(1).max(200),
  instructions: z.string().max(1000).nullish(),
  text: z.string().max(400).nullish(),
});
export const invoiceSyncSchema = z.object({
  invoices: z.array(z.object({
    project: z.string().regex(/^\d{4,12}$/),
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
    file: z.string().max(300),
    notes: z.string().max(1000).nullish(),
    pieces: z.array(invoicePieceSchema).max(300),
  })).max(2000),
}).strict();
export type InvoicePiece = z.infer<typeof invoicePieceSchema>;

type ExistingLine = FloralLine & { source: string; sourceKey: string | null };

/**
 * Bring one event's florist sheet in line with its invoice: each fresh piece becomes (or updates) a line keyed "inv:<key>";
 * untouched lines gone from the invoice are removed (edited ones are flagged); old drafts made from Goodshuffle items are dropped.
 * Lines the team edited or added are never touched.
 */
export function planInvoiceLines(pieces: InvoicePiece[], lines: ExistingLine[], recipes: Recipe[], catalog: string[] = []) {
  const byKey = new Map(lines.filter((l) => l.sourceKey).map((l) => [l.sourceKey!, l]));
  const create: { sourceKey: string; name: string; area: string | null; quantity: number; recipeId: string | null; stems: Stems; instructions: string | null }[] = [];
  const update: { id: string; name: string; area: string | null; quantity: number; recipeId: string | null; stems: Stems; instructions: string | null; restore: boolean }[] = [];
  const seen = new Set<string>();
  for (const p of pieces) {
    const sourceKey = `inv:${p.key}`;
    seen.add(sourceKey);
    const r = pickRecipe(`${p.piece} ${p.text ?? ""}`, recipes);
    const quantity = r?.perFoot ? p.qty * (feetFrom(p.text ?? p.piece) ?? DEFAULT_RUNNER_FEET) : p.qty;
    const described = stemsFromDescription(`${p.piece} ${p.instructions ?? ""}`, r?.stems ?? {}, catalog);
    const row = { sourceKey, name: p.piece, area: p.section ?? null, quantity, recipeId: r?.id ?? null, stems: described.stems, instructions: p.instructions ?? null };
    const line = byKey.get(sourceKey);
    if (!line) create.push(row);
    else if (!line.edited && (line.quantity !== quantity || line.name !== row.name || line.recipeId !== row.recipeId || (line.removedAt != null) || !sameStems(line.stems, row.stems)))
      update.push({ id: line.id, name: row.name, area: row.area, quantity, recipeId: row.recipeId, stems: row.stems, instructions: row.instructions, restore: line.removedAt != null });
  }
  // gone from the invoice: an untouched line simply goes (the invoice is the source); a line the team edited stays, flagged
  const gone = lines.filter((l) => l.source === "invoice" && l.sourceKey && !seen.has(l.sourceKey));
  const flagRemoved = gone.filter((l) => l.edited && !l.removedAt).map((l) => l.id);
  const dropLegacy = [...lines.filter((l) => l.source === "auto" && !l.edited), ...gone.filter((l) => !l.edited)].map((l) => l.id);
  return { create, update, flagRemoved, dropLegacy };
}

/* -------------------- flowers named in the invoice description -------------------- */

const COLOURS: Record<string, string> = {
  white: "White", ivory: "Ivory", cream: "Cream", blush: "Blush", pink: "Pink", "light pink": "Light pink", "hot pink": "Hot pink", "dusty pink": "Dusty pink",
  red: "Red", burgundy: "Burgundy", burgandy: "Burgundy", burgundi: "Burgundy", wine: "Burgundy", maroon: "Burgundy", plum: "Plum", purple: "Purple", lavender: "Lavender",
  lilac: "Lilac", mauve: "Mauve", blue: "Blue", "light blue": "Light blue", navy: "Navy", peach: "Peach", coral: "Coral", orange: "Orange", yellow: "Yellow",
  champagne: "Champagne", nude: "Nude", green: "Green", "lime green": "Lime green", sage: "Sage", gold: "Gold",
};
const FLOWER_TYPES: [RegExp, string][] = [
  [/spray roses?/, "spray rose"], [/garden roses?/, "garden rose"], [/roses?/, "rose"],
  [/cal?la(?: lil(?:y|ies|lies))?|cal?las/, "calla lily"], [/hydrangeas?/, "hydrangea"], [/lisianthus/, "lisianthus"], [/ranunculus/, "ranunculus"],
  [/peon(?:y|ies)/, "peony"], [/phalaenopsis(?: orchids?)?/, "phalaenopsis orchid"], [/cymbidium(?: orchids?)?/, "cymbidium orchid"], [/orchids?/, "orchid"],
  [/baby'?s breath|gypsophila/, "baby's breath"], [/snapdragons?/, "snapdragon"], [/stock/, "stock"], [/tulips?/, "tulip"], [/anemones?/, "anemone"],
  [/carnations?/, "carnation"], [/dahlias?/, "dahlia"], [/delphiniums?/, "delphinium"], [/amaranthus/, "amaranthus"], [/limonium/, "limonium"],
];
const GREENERY = /eucalyptus|ruscus|salal|greenery|fern|ivy/i;
/** Luxel's house names: an ivory/white rose is Playa Blanca, an orchid with no kind is a phalaenopsis. */
function houseName(colour: string | null, type: string, catalog: string[]): string {
  if (type === "rose" && (!colour || ["White", "Ivory", "Cream"].includes(colour))) return "Playa Blanca rose";
  if (type === "orchid") type = "phalaenopsis orchid";
  const want = `${colour ?? "White"} ${type}`;
  const hit = catalog.find((c) => c.toLowerCase() === want.toLowerCase()) ?? (!colour || colour === "White" ? catalog.find((c) => c.toLowerCase() === type) : undefined);
  return hit ?? want.charAt(0).toUpperCase() + want.slice(1);
}

/**
 * The flowers an invoice description names, with their colours and any per-piece counts:
 * "White and Plum/ Burgandy Calla lily" → White, Plum, Burgundy calla lily; "1 white rose, 1 white calla lily" → 1 each.
 */
export function flowersInText(text: string, catalog: string[] = []): { name: string; count: number | null }[] {
  const t = text.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");
  const colourAlt = Object.keys(COLOURS).sort((a, b) => b.length - a.length).map((c) => c.replace(/ /g, "\\s")).join("|");
  const out: { name: string; count: number | null }[] = [];
  const seen = new Set<string>();
  for (const [re, type] of FLOWER_TYPES) {
    const rx = new RegExp(`(?:(\\d+)\\s+)?(?:(?:mini|small|large|single|fresh)\\s+)?((?:(?:${colourAlt})(?:\\s*(?:/|,|&|and|or)\\s*|\\s+))*)(?:mini\\s+|small\\s+|large\\s+)?\\b(?:${re.source})\\b`, "g");
    for (const m of t.matchAll(rx)) {
      // skip "spray rose" when matching plain "rose", etc.
      const before = t.slice(0, m.index! + m[0].length);
      if (type === "rose" && /(spray|garden) roses?$/.test(before)) continue;
      if (type === "orchid" && /(phalaenopsis|cymbidium) orchids?$/.test(before)) continue;
      const colours = [...(m[2] ?? "").matchAll(new RegExp(colourAlt, "g"))].map((c) => COLOURS[c[0].replace(/\s+/g, " ")]).filter(Boolean);
      const count = m[1] ? Number(m[1]) : null;
      for (const c of colours.length ? colours : [null]) {
        const name = houseName(c, type, catalog);
        if (seen.has(name)) continue;
        seen.add(name);
        out.push({ name, count: colours.length > 1 ? null : count });
      }
    }
  }
  return out;
}

/**
 * Stems for one piece: the recipe says how big it is (its count of flowers and its greenery); the description says which
 * flowers. Counts written in the description ("1 white rose, 1 white calla lily") are used as they are; otherwise the
 * recipe's flower count is shared across the named flowers. No flowers named → the recipe as it is.
 */
export function stemsFromDescription(text: string, recipeStems: Stems, catalog: string[] = []): { stems: Stems; fromDescription: boolean } {
  const named = flowersInText(text, catalog);
  if (!named.length) return { stems: recipeStems, fromDescription: false };
  const isGreen = (n: string) => GREENERY.test(n);
  const greens = Object.fromEntries(Object.entries(recipeStems).filter(([n]) => isGreen(n)));
  const focal = Object.entries(recipeStems).filter(([n]) => !isGreen(n)).reduce((s, [, v]) => s + v, 0);
  const stems: Stems = {};
  const counted = named.filter((n) => n.count != null);
  if (counted.length === named.length) for (const n of named) stems[n.name] = n.count!;
  else {
    const fixed = counted.reduce((s, n) => s + n.count!, 0);
    const rest = named.filter((n) => n.count == null);
    const each = Math.max(1, Math.ceil(Math.max(focal - fixed, rest.length) / rest.length - 1e-9));
    for (const n of named) stems[n.name] = n.count ?? each;
  }
  const noGreens = /no greenery|without greenery/i.test(text);
  return { stems: noGreens ? stems : { ...stems, ...greens }, fromDescription: true };
}
