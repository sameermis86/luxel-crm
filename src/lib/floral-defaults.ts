/**
 * Starter flower catalog and recipe library, read from Luxel's 2026 florist sheets in OneDrive
 * (003 Logistics and Operations / Flower Orders / 2026, "Orders Master" and "Order" tabs). Ivory-and-greenery is the house
 * default palette there; the team edits colours and flowers per couple on each event. Pack sizes follow what was ordered in
 * 2026 (roses in 25s, hydrangeas in 35s, lisianthus/callas/stocks in 10s, greens by the bunch). Everything here is editable
 * in Floral > Recipes; it is only the starting point.
 */
export interface FlowerDefault { name: string; supplier: string; packSize: number; unit: "stem" | "bunch"; costPerUnit?: number }
export interface RecipeDefault { name: string; category: "table" | "bouquet" | "personal" | "ceremony" | "lobby" | "other"; match: string[][]; priority?: number; perFoot?: boolean; stems: Record<string, number>; description: string }

export const FLOWERS: FlowerDefault[] = [
  { name: "White hydrangea", supplier: "Fairtrade", packSize: 35, unit: "stem", costPerUnit: 2.25 },
  { name: "Playa Blanca rose", supplier: "Do Flowers", packSize: 25, unit: "stem", costPerUnit: 1.55 },
  { name: "Quicksand rose", supplier: "Do Flowers", packSize: 25, unit: "stem", costPerUnit: 1.49 },
  { name: "Vendela rose", supplier: "Do Flowers", packSize: 25, unit: "stem", costPerUnit: 1.37 },
  { name: "Candlelight rose", supplier: "Do Flowers", packSize: 25, unit: "stem" },
  { name: "White spray rose", supplier: "OFG", packSize: 10, unit: "stem", costPerUnit: 1.4 },
  { name: "White lisianthus", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 2.07 },
  { name: "White snapdragon", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 1.31 },
  { name: "White baby's breath", supplier: "OFG", packSize: 10, unit: "stem", costPerUnit: 1.06 },
  { name: "White calla lily", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 2.81 },
  { name: "White ranunculus", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 2.44 },
  { name: "White stock", supplier: "OFG", packSize: 10, unit: "stem", costPerUnit: 1.4 },
  { name: "Phalaenopsis orchid", supplier: "OFG", packSize: 1, unit: "stem" },
  { name: "Italian ruscus", supplier: "OFG", packSize: 1, unit: "bunch", costPerUnit: 8.23 },
  { name: "Eucalyptus", supplier: "OFG", packSize: 1, unit: "bunch", costPerUnit: 9.21 },
  { name: "Salal", supplier: "OFG", packSize: 1, unit: "bunch", costPerUnit: 7.35 },
  { name: "Sweet Escimo rose", supplier: "Apex Flowers", packSize: 25, unit: "stem", costPerUnit: 1.49 },
  { name: "Lime green hydrangea", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 2.91 },
  { name: "Green amaranthus", supplier: "Apex Flowers", packSize: 10, unit: "stem", costPerUnit: 3.54 },
  { name: "White limonium", supplier: "Apex Flowers", packSize: 1, unit: "bunch", costPerUnit: 10.33 },
  { name: "White cymbidium orchid", supplier: "OFG", packSize: 2, unit: "stem", costPerUnit: 21.79 },
  { name: "Ocean Song rose", supplier: "Fairtrade", packSize: 25, unit: "stem", costPerUnit: 1.39 },
  { name: "Plum ranunculus", supplier: "OFG", packSize: 5, unit: "stem", costPerUnit: 4 },
];

const H = "White hydrangea", R = "Playa Blanca rose", L = "White lisianthus", S = "White spray rose", B = "White baby's breath", SN = "White snapdragon", RU = "Italian ruscus", EU = "Eucalyptus", SA = "Salal";

/** `match`: any of the word groups; every word in a group must appear in the Goodshuffle line name (lower case). Higher priority wins. */
export const RECIPES: RecipeDefault[] = [
  { name: "Bud vase, single stem", category: "table", match: [["bud vase", "single", "fresh"], ["tube", "single", "fresh"], ["single roses in a tube"], ["single stem", "fresh"]], priority: 5, stems: { [R]: 1 }, description: "Tube or bulb bud vase, 1 Playa Blanca." },
  { name: "Bud vase, double stem", category: "table", match: [["bud vase", "double", "fresh"]], priority: 6, stems: { [R]: 2 }, description: "Bud vase, 2 Playa Blanca at different heights." },
  { name: "Low centerpiece, Effortless", category: "table", match: [["low", "fresh", "effortless"], ["low fresh flower arrangement"], ["low fresh floral arrangement"]], priority: 4, stems: { [H]: 7, [R]: 7, [RU]: 0.33, [EU]: 0.33, [SA]: 0.33 }, description: "5x5 clear vase: 7 white hydrangeas, 7 white roses, ⅓ each salal, eucalyptus, ruscus." },
  { name: "Low centerpiece, Elegant", category: "table", match: [["low", "fresh", "elegant"]], priority: 6, stems: { [H]: 8, [R]: 7, [L]: 3, [B]: 2, [SN]: 3, [RU]: 0.33, [EU]: 0.33 }, description: "5x5 vase, fuller: 7 ivory roses, 8 white hydrangeas, 3 lisianthus, 2 baby's breath, 3 snapdragons, ⅓ ruscus, ⅓ eucalyptus." },
  { name: "Tall centerpiece, Elevated", category: "table", match: [["tall", "fresh"], ["harlow", "fresh"], ["crystal stand", "fresh"]], priority: 5, stems: { [H]: 10, [R]: 10, [EU]: 0.5 }, description: "Tall arrangement, 7.5-inch dish with double foam: 10 white hydrangeas, 10 roses, ½ eucalyptus." },
  { name: "Long and low runner (per foot)", category: "table", match: [["long and low", "fresh"], ["runner", "fresh"]], priority: 7, perFoot: true, stems: { [H]: 4, [R]: 4, [SA]: 0.25, [EU]: 0.25, [RU]: 0.25 }, description: "Thin runner: per 2 ft 8 hydrangeas, 8 roses, ½ each salal, eucalyptus, ruscus. Quantity counts feet from the item name." },
  { name: "Floor or seating-chart arrangement (2 ft)", category: "ceremony", match: [["floor", "fresh"], ["2 ft", "fresh"], ["seating chart", "fresh"]], priority: 5, stems: { [H]: 10, [R]: 9, [L]: 6, [EU]: 0.5, [RU]: 0.5 }, description: "2 ft plate, single foam, high and low: 10 hydrangeas, 9 roses, 6 lisianthus, ½ eucalyptus, ½ ruscus." },
  { name: "Arrangement 1.5 ft", category: "ceremony", match: [["1.5 ft", "fresh"]], priority: 6, stems: { [H]: 8, [R]: 7, [L]: 4, [EU]: 0.33, [RU]: 0.33 }, description: "1.5 ft arrangement, scaled from the 2 ft recipe." },
  { name: "Ceremony large arrangement", category: "ceremony", match: [["ceremony", "fresh"], ["arch", "fresh"]], priority: 4, stems: { [H]: 25, [R]: 25, [SA]: 1, [EU]: 1, [RU]: 2 }, description: "11-inch dish, double foam: 25 white hydrangeas, 25 roses, 1 bunch salal, 1 eucalyptus, 2 ruscus." },
  { name: "Candelabra wreath, fresh", category: "table", match: [["wreath", "fresh"]], priority: 5, stems: { [H]: 5, [R]: 6, [EU]: 0.33, [RU]: 0.33 }, description: "Low fresh wreath around a candelabra base. Starter recipe: check with the florist." },
  { name: "Lobby arrangement, small", category: "lobby", match: [["lobby", "fresh"], ["cake", "fresh"]], priority: 3, stems: { [H]: 1, [R]: 2, [RU]: 0.2, [EU]: 0.2 }, description: "3x3 vase: 2 roses, 1 hydrangea, touches of ruscus and eucalyptus." },
  { name: "Bridal bouquet, Effortless", category: "bouquet", match: [["bridal bouquet"], ["bride bouquet"]], priority: 5, stems: { [R]: 12, [L]: 5, [EU]: 0.2 }, description: "Round bouquet: 12 Playa Blanca, 5 lisianthus, a little eucalyptus, ivory ribbon." },
  { name: "Bridal bouquet, Elevated", category: "bouquet", match: [["elevated", "bridal bouquet"]], priority: 7, stems: { [R]: 20, [L]: 5, [S]: 3, [EU]: 0.33 }, description: "Deconstructed: 20 Playa Blanca, 5 lisianthus, 3 spray roses, very little eucalyptus." },
  { name: "Bridesmaid bouquet, Effortless", category: "bouquet", match: [["bridesmaid"], ["moh bouquet"], ["toss bouquet"]], priority: 5, stems: { [R]: 8, [S]: 3, [EU]: 0.2 }, description: "Smaller than the bride's: 8 Playa Blanca, 3 white spray roses." },
  { name: "Bridesmaid bouquet, Elevated", category: "bouquet", match: [["elevated", "bridesmaid"]], priority: 7, stems: { [R]: 12, [S]: 3, [B]: 3, [EU]: 0.2 }, description: "12 Playa Blanca, 3 spray roses, 3 baby's breath, very little eucalyptus." },
  { name: "Mini or flower-girl bouquet", category: "bouquet", match: [["mini bouquet"], ["flower girl", "bouquet"], ["junior bouquet"]], priority: 6, stems: { [R]: 7, [B]: 1, [EU]: 0.2 }, description: "7 Playa Blanca, 1 baby's breath." },
  { name: "Boutonniere", category: "personal", match: [["boutonniere"]], priority: 4, stems: { [S]: 1, [RU]: 0.05 }, description: "1 white spray rose (or rose) with a touch of ruscus." },
  { name: "Corsage", category: "personal", match: [["corsage"]], priority: 4, stems: { [S]: 2, [RU]: 0.05 }, description: "2 white spray roses with a touch of ruscus." },
  { name: "Flower crown", category: "personal", match: [["floral crown"], ["flower crown"]], priority: 4, stems: { [S]: 6, [B]: 2 }, description: "Spray roses and baby's breath. Starter recipe: check with the florist." },
  { name: "Petals", category: "other", match: [["petals"]], priority: 3, stems: { [R]: 10 }, description: "Rose petals for the aisle or a flower-girl basket (about 10 roses)." },
  { name: "Flower ball", category: "other", match: [["flower ball"]], priority: 4, stems: { [S]: 15, [B]: 3 }, description: "Spray-rose pomander. Starter recipe: check with the florist." },
];
