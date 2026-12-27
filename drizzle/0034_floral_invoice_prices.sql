-- Flower costs from Luxel's 2026 supplier invoices (OneDrive 003 Logistics and Operations / Flower Invoices / 2026), before HST,
-- per stem or per bunch as the catalog unit says. Only fills blanks: a price the team already entered is never changed.
-- Sources: OFG 26F054255 (2026-09-07), Apex 498675 (2026-09-01), Fair Trade Floral 037764 (2026-08-24) and 038755 (2026-09-29).
UPDATE floral_flowers f SET cost_per_unit = v.cost
FROM (VALUES
  ('White hydrangea', 2.25),      -- Fair Trade 2026-09-29 (Apex 2026-09-01: 2.69)
  ('Playa Blanca rose', 1.55),    -- OFG 2026-09-07, 50 cm
  ('Quicksand rose', 1.49),       -- Fair Trade 2026-08-24
  ('Vendela rose', 1.37),         -- Fair Trade 2026-08-24
  ('White lisianthus', 2.07),     -- OFG 2026-09-07: double 1.91, frill 2.17 (weighted)
  ('White calla lily', 2.81),     -- Apex 2026-09-01, mini
  ('White ranunculus', 2.44),     -- Apex 2026-09-01
  ('Italian ruscus', 8.23),       -- OFG 2026-09-07, 5-stem bunch
  ('Eucalyptus', 9.21),           -- OFG 2026-09-07, silver dollar bunch
  ('Salal', 7.35)                 -- OFG 2026-09-07, boxed 450 g bunch
) AS v(name, cost)
WHERE f.name = v.name AND f.cost_per_unit IS NULL;
--> statement-breakpoint
-- Snapdragon: Apex sells by the bunch (13.13); the catalog counts stems in packs of 10, so 1.31 per stem.
UPDATE floral_flowers SET cost_per_unit = 1.31 WHERE name = 'White snapdragon' AND cost_per_unit IS NULL;
--> statement-breakpoint
-- Flowers seen on the 2026 invoices that are not in the starter catalog yet (only for orgs that already have a catalog).
INSERT INTO floral_flowers (org_id, name, supplier, pack_size, unit, cost_per_unit)
SELECT o.org_id, v.name, v.supplier, v.pack, v.unit, v.cost
FROM (SELECT DISTINCT org_id FROM floral_flowers) o
CROSS JOIN (VALUES
  ('Sweet Escimo rose', 'Apex Flowers', 25, 'stem', 1.49),
  ('Lime green hydrangea', 'Apex Flowers', 10, 'stem', 2.91),
  ('Green amaranthus', 'Apex Flowers', 10, 'stem', 3.54),
  ('White limonium', 'Apex Flowers', 1, 'bunch', 10.33),
  ('White cymbidium orchid', 'OFG', 2, 'stem', 21.79),
  ('Ocean Song rose', 'Fairtrade', 25, 'stem', 1.39),
  ('Plum ranunculus', 'OFG', 5, 'stem', 4.00)
) AS v(name, supplier, pack, unit, cost)
ON CONFLICT (org_id, name) DO NOTHING;
