import { describe, it, expect } from "vitest";
import { feetFrom, isFreshItem, orderSheet, pickRecipe, planFloralLines, stemTotals, type Recipe } from "@/lib/floral";
import { FLOWERS, RECIPES } from "@/lib/floral-defaults";

const recipes: Recipe[] = RECIPES.map((r, i) => ({ id: `r${i}`, name: r.name, match: r.match.map((g) => g.join("|")), priority: r.priority ?? 0, perFoot: !!r.perFoot, stems: r.stems, active: true }));
const byName = (n: string) => recipes.find((r) => r.name === n)!;

describe("fresh items and recipe matching (2026 patterns)", () => {
  it("keeps fresh pieces, drops silk/faux/LED", () => {
    expect(isFreshItem("Low Fresh Floral Arrangement - Effortless")).toBe(true);
    expect(isFreshItem("Effortless Bridal Bouquet")).toBe(true);
    expect(isFreshItem("Boutonniere")).toBe(true);
    expect(isFreshItem("Low Silk Floral Arrangement- Elegant")).toBe(false);
    expect(isFreshItem("Bud Vase with Single Stem Silk Flowers")).toBe(false);
    expect(isFreshItem("Empty Hurricane vases for bouquets")).toBe(false);
  });
  it("picks the most specific recipe", () => {
    const pick = (n: string) => pickRecipe(n, recipes)?.name;
    expect(pick("Low Fresh Floral Arrangement - Effortless")).toBe("Low centerpiece, Effortless");
    expect(pick("Low Fresh Floral Arrangement- Elegant")).toBe("Low centerpiece, Elegant");
    expect(pick("Tall Fresh Floral Arrangement - Elevated")).toBe("Tall centerpiece, Elevated");
    expect(pick("Bud Vase with Single Stem Fresh Flowers")).toBe("Bud vase, single stem");
    expect(pick("Bud Vase with Double Stem Fresh Flowers")).toBe("Bud vase, double stem");
    expect(pick("Elevated Bridal Bouquet")).toBe("Bridal bouquet, Elevated");
    expect(pick("Effortless Bridal Bouquet")).toBe("Bridal bouquet, Effortless");
    expect(pick("Effortless Bridesmaid Bouquets")).toBe("Bridesmaid bouquet, Effortless");
    expect(pick("12 ft Long and Low Fresh Florals Thin Runner (Ivory and Greenery)")).toBe("Long and low runner (per foot)");
    expect(pick("Groom Boutonniere - arrangement")).toBe("Boutonniere");
    expect(pick("Mystery fresh thing")).toBeUndefined();
  });
  it("reads feet from names", () => {
    expect(feetFrom("6 ft Long and Low Silk")).toBe(6);
    expect(feetFrom("Long and Low Fresh Flower Runner (4 feet)")).toBe(4);
    expect(feetFrom("Bouquet")).toBeNull();
  });
});

describe("planning florist lines from Goodshuffle", () => {
  const item = (id: string, name: string, qty: number, removedAt: string | null = null) => ({ id, eventId: "e1", area: "Guest tables", name, qty, removedAt });
  it("creates drafts, follows unedited changes, leaves team edits, flags removed", () => {
    const items = [item("i1", "Low Fresh Floral Arrangement - Effortless", 12), item("i2", "4 ft Long and Low Fresh Floral Arrangement", 1), item("i3", "Low Silk Floral Arrangement", 10), item("i4", "Boutonniere", 8, "2026-12-01"), item("i5", "Strange fresh piece", 1)];
    const p = planFloralLines(items, [], recipes);
    expect(p.create.map((c) => [c.opsItemId, c.quantity])).toEqual([["i1", 12], ["i2", 4], ["i5", 1]]);
    expect(p.unmatched.map((u) => u.id)).toEqual(["i5"]);

    const lines: import("@/lib/floral").FloralLine[] = [
      { id: "l1", eventId: "e1", opsItemId: "i1", name: "x", area: null, quantity: 10, recipeId: byName("Low centerpiece, Effortless").id, stems: byName("Low centerpiece, Effortless").stems, edited: false, removedAt: null },
      { id: "l2", eventId: "e1", opsItemId: "i2", name: "x", area: null, quantity: 2, recipeId: null, stems: { "Candlelight rose": 9 }, edited: true, removedAt: null },
      { id: "l4", eventId: "e1", opsItemId: "i4", name: "x", area: null, quantity: 8, recipeId: null, stems: {}, edited: true, removedAt: null },
    ];
    const p2 = planFloralLines(items, lines, recipes);
    expect(p2.update).toEqual([{ id: "l1", quantity: 12, recipeId: byName("Low centerpiece, Effortless").id, stems: byName("Low centerpiece, Effortless").stems }]);
    expect(p2.flagRemoved).toEqual(["l4"]);
    expect(p2.create.map((c) => c.opsItemId)).toEqual(["i5"]); // l2 was edited by the team: untouched
  });
});

describe("stem totals and the order sheet", () => {
  it("multiplies per-unit stems, rounds to packs, shows the difference", () => {
    const t = stemTotals([
      { quantity: 18, stems: { "White hydrangea": 8, "Playa Blanca rose": 7, Eucalyptus: 1 / 3 }, removedAt: null },
      { quantity: 12, stems: { "Playa Blanca rose": 1 }, removedAt: null },
      { quantity: 99, stems: { "Playa Blanca rose": 1 }, removedAt: "2026-12-01" },
    ]);
    expect(t).toEqual({ "White hydrangea": 144, "Playa Blanca rose": 138, Eucalyptus: 6 });
    const sheet = orderSheet(t, FLOWERS, [{ flower: "Playa Blanca rose", ordered: 150, supplier: null, note: null }]);
    const row = (f: string) => sheet.find((r) => r.flower === f)!;
    expect(row("White hydrangea")).toMatchObject({ needed: 144, pack: 35, suggested: 175, supplier: "Fairtrade", ordered: null });
    expect(row("Playa Blanca rose")).toMatchObject({ suggested: 150, ordered: 150, difference: 12, supplier: "Do Flowers" });
    expect(row("Eucalyptus")).toMatchObject({ suggested: 6, unit: "bunch" });
  });
});

import { formatStems, parseStems } from "@/lib/floral";
describe("recipe text", () => {
  it("parses the florist's shorthand, including fractions, and round-trips", () => {
    const r = parseStems("7 Playa Blanca rose, 8 White hydrangea\n1/3 Eucalyptus; oops");
    expect(r.stems).toEqual({ "Playa Blanca rose": 7, "White hydrangea": 8, Eucalyptus: 0.333 });
    expect(r.errors).toEqual(["oops"]);
    expect(parseStems(formatStems({ "White spray rose": 2 })).stems).toEqual({ "White spray rose": 2 });
  });
});

import { linesCost, orderByDates, swapFlower } from "@/lib/floral";
describe("next-gen helpers", () => {
  it("swaps a flower, merging with one already in the recipe and scaling by a ratio", () => {
    expect(swapFlower({ "Playa Blanca rose": 7, "White hydrangea": 8 }, "Playa Blanca rose", "Quicksand rose")).toEqual({ "Quicksand rose": 7, "White hydrangea": 8 });
    expect(swapFlower({ "Playa Blanca rose": 4, "White spray rose": 2 }, "Playa Blanca rose", "White spray rose", 2)).toEqual({ "White spray rose": 10 });
    expect(swapFlower({ a: 1 }, "b", "c")).toEqual({ a: 1 });
  });
  it("costs lines at catalog prices and lists unpriced flowers", () => {
    const r = linesCost([{ quantity: 10, stems: { "Playa Blanca rose": 7, Eucalyptus: 0.33 }, removedAt: null }], new Map([["Playa Blanca rose", 1.2], ["Eucalyptus", null]]));
    expect(r).toEqual({ cost: 84, unpriced: ["Eucalyptus"] });
  });
  it("order-by: first event needing each flower minus its lead days; week = earliest", () => {
    const ev = [
      { eventDate: "2027-08-28", lines: [{ stems: { "Playa Blanca rose": 1, "White hydrangea": 7 }, removedAt: null }] },
      { eventDate: "2027-08-27", lines: [{ stems: { "Playa Blanca rose": 1 }, removedAt: null }] },
    ];
    const r = orderByDates(ev, new Map([["Playa Blanca rose", 6], ["White hydrangea", 3]]));
    expect(r.byFlower.get("Playa Blanca rose")).toBe("2027-08-21");
    expect(r.byFlower.get("White hydrangea")).toBe("2027-08-25");
    expect(r.week).toBe("2027-08-21");
  });
});

describe("starter catalog prices (2026 supplier invoices)", () => {
  it("carries invoice prices where known and leaves the rest blank", () => {
    const by = new Map(FLOWERS.map((f) => [f.name, f.costPerUnit]));
    expect(by.get("Playa Blanca rose")).toBe(1.55);
    expect(by.get("White hydrangea")).toBe(2.25);
    expect(by.get("White spray rose")).toBe(1.4); // OFG Snowflake, 2026 supplier invoices
    expect(by.get("Phalaenopsis orchid")).toBeUndefined(); // not bought in 2026
  });
});

import { planInvoiceLines } from "@/lib/floral";
describe("planning lines from an invoice", () => {
  const base = { eventId: "e1", opsItemId: null, area: null, recipeId: null, stems: {}, removedAt: null };
  it("creates keyed lines, keeps edits, flags dropped pieces, drops unedited Goodshuffle drafts", () => {
    const lines = [
      { ...base, id: "a", name: "Bride Bouquet", quantity: 1, edited: false, source: "invoice", sourceKey: "inv:5-1", recipeId: byName("Bridal bouquet, Effortless").id, stems: byName("Bridal bouquet, Effortless").stems },
      { ...base, id: "b", name: "Bridesmaid Bouquets", quantity: 6, edited: true, source: "invoice", sourceKey: "inv:5-2" },
      { ...base, id: "c", name: "Corsages", quantity: 2, edited: false, source: "invoice", sourceKey: "inv:5-9" },
      { ...base, id: "f", name: "Flower girl", quantity: 1, edited: true, source: "invoice", sourceKey: "inv:5-8" },
      { ...base, id: "d", name: "Old draft", quantity: 3, edited: false, source: "auto", sourceKey: null },
      { ...base, id: "e", name: "Team piece", quantity: 1, edited: true, source: "team", sourceKey: null },
    ];
    const p = planInvoiceLines([
      { key: "5-1", qty: 1, piece: "Bride Bouquet" },
      { key: "5-2", qty: 4, piece: "Bridesmaid Bouquets" },
      { key: "5-3", qty: 8, piece: "Boutonnieres" },
    ], lines, recipes);
    expect(p.create.map((c) => [c.sourceKey, c.quantity, c.recipeId])).toEqual([["inv:5-3", 8, byName("Boutonniere").id]]);
    expect(p.update).toEqual([]); // a unchanged, b edited by the team
    expect(p.flagRemoved).toEqual(["f"]); // edited by the team: kept, flagged
    expect(p.dropLegacy).toEqual(["d", "c"]); // untouched: the invoice decides
  });
});

import { flowersInText, stemsFromDescription } from "@/lib/floral";
describe("flowers named in the invoice description", () => {
  const cat = ["White calla lily", "Playa Blanca rose", "White spray rose", "White hydrangea", "Eucalyptus", "Italian ruscus"];
  const bouquet = { "Playa Blanca rose": 12, "White lisianthus": 5, Eucalyptus: 0.2 };
  it("colours and kinds replace the recipe's flowers; the recipe keeps the size and greenery", () => {
    expect(stemsFromDescription("Bride Bouquet - White and Plum/ Burgandy Calla lily - Round with an ivory ribbon", bouquet, cat).stems)
      .toEqual({ "White calla lily": 6, "Plum calla lily": 6, "Burgundy calla lily": 6, Eucalyptus: 0.2 });
  });
  it("counts written in the description are used as they are", () => {
    expect(stemsFromDescription("Tube vases. 1 white rose, 1 white calla lily and greenery", { "Playa Blanca rose": 1 }, cat).stems).toEqual({ "Playa Blanca rose": 1, "White calla lily": 1 });
    expect(stemsFromDescription("5 mini white calla lilies with greenery", bouquet, cat).stems).toEqual({ "White calla lily": 5, Eucalyptus: 0.2 });
  });
  it("a boutonniere of two colours gets one stem of each; spray roses aren't read as roses", () => {
    expect(stemsFromDescription("Boutonnieres All Burgandy/ Plum Calla Lily", { "White spray rose": 1, "Italian ruscus": 0.05 }, cat).stems).toEqual({ "Burgundy calla lily": 1, "Plum calla lily": 1, "Italian ruscus": 0.05 });
    expect(flowersInText("Corsages (White Spray Rose for Mothers)", cat)).toEqual([{ name: "White spray rose", count: null }]);
  });
  it("nothing named: the recipe as it is", () => {
    expect(stemsFromDescription("Bridesmaid Bouquets", bouquet, cat)).toEqual({ stems: bouquet, fromDescription: false });
  });
});
