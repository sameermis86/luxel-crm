-- Supplier, pack and cost for flowers named in client invoices, from Luxel's 2026 supplier invoices
-- (OneDrive "003 Logistics and Operations/Flower Invoices/2026": OFG, Apex, Fairtrade). Before HST.
-- Fills blanks only: a price the team has already set is kept. Colours Luxel hasn't bought yet use the
-- same supplier's price for the bought variety (marked "est." in the comment); delphinium and phalaenopsis stay blank.
INSERT INTO floral_flowers (org_id, name, supplier, pack_size, unit, cost_per_unit)
SELECT o.id, v.name, v.supplier, v.pack, 'stem', v.cost
FROM orgs o, (VALUES
  ('White spray rose',     'OFG',       10, 1.40),  -- Spray Rose White Snowflake 50cm, 1.38-1.60
  ('Ivory spray rose',     'OFG',       10, 1.40),  -- as Snowflake / Majolika 1.55
  ('Sage spray rose',      'OFG',       10, 1.55),  -- est.: Majolika spray rose
  ('White stock',          'OFG',       10, 1.40),  -- Double Stock Super White 10st
  ('White baby''s breath', 'OFG',       10, 1.06),  -- Gypso Xlence 10st bunch 10.35-12.95
  ('White peony',          'OFG',       10, 2.20),  -- Peony Duchess white 1.29 (tight) - 3.11
  ('Plum calla lily',      'OFG',       10, 3.21),  -- est.: Calla Color Sorpresa 3.21 (Ivory Art 1.87-3.93)
  ('Burgundy calla lily',  'OFG',       10, 3.21),  -- est.: as above
  ('Pink calla lily',      'OFG',       10, 3.21),  -- est.: as above
  ('Pink rose',            'OFG',       25, 1.26),  -- Rose Pink Mondial 50cm
  ('Blush rose',           'Fairtrade', 25, 1.45),  -- Rose Romina light pink 50cm
  ('Blue rose',            'Apex Flowers', 25, 2.25), -- est.: tinted roses 2.25
  ('Light blue hydrangea', 'OFG',       15, 2.38),  -- est.: Hydrangea Dark Green Regular 2.38
  ('Burgundy hydrangea',   'OFG',       15, 2.38),  -- est.: as above
  ('Plum hydrangea',       'OFG',       15, 2.38),  -- est.: as above
  ('Burgundy amaranthus',  'OFG',        5, 2.67),  -- est.: Amaranthus Hanging Green 5st 13.35
  ('White amaranthus',     'OFG',        5, 2.67),  -- est.: as above
  ('Light blue delphinium','OFG',       10, NULL),  -- not bought in 2026
  ('Ivory phalaenopsis orchid', 'OFG',   1, NULL),  -- not bought in 2026
  ('Phalaenopsis orchid',  'OFG',        1, NULL)
) AS v(name, supplier, pack, cost)
ON CONFLICT (org_id, name) DO UPDATE SET
  supplier = COALESCE(floral_flowers.supplier, EXCLUDED.supplier),
  pack_size = CASE WHEN floral_flowers.cost_per_unit IS NULL THEN EXCLUDED.pack_size ELSE floral_flowers.pack_size END,
  cost_per_unit = COALESCE(floral_flowers.cost_per_unit, EXCLUDED.cost_per_unit);
