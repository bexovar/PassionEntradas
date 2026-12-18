-- Seed opcional: 2-3 operaciones de ejemplo para probar la UI.
-- Ejecutá esto después de aplicar todas las migraciones.

insert into public.operaciones (code, evento, comprador_alias, vendedor_alias, monto, fee, moneda, status)
values
  ('BX-7F3K9Q2M', 'River vs Boca — Superclásico', 'compra_marce', 'vende_lucho', 85000, 6000, 'ARS', 'esperando_entrada'),
  ('BX-4H8N2W5P', 'Tan Biónica — Movistar Arena', 'compra_juli', 'vende_dani', 120000, 8000, 'ARS', 'entrada_recibida'),
  ('BX-9K3M6Z1T', 'Duki — Estadio Vélez', 'compra_flor', 'vende_nico', 65000, 5000, 'ARS', 'confirmada')
on conflict (code) do nothing;
