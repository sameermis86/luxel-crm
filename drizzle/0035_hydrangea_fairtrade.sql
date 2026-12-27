-- Sameer, 2026-12-27: make Fair Trade Floral the default supplier for white hydrangea ($2.25 vs Apex $2.69 on the 2026 invoices).
-- Only changes the starter value: if the team already picked another supplier, it stays.
UPDATE floral_flowers SET supplier = 'Fairtrade', cost_per_unit = coalesce(cost_per_unit, 2.25)
WHERE name = 'White hydrangea' AND supplier = 'Apex Flowers';
