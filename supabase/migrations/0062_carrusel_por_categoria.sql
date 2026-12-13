-- Carrusel de la home por categoría (TKT-27).
--
-- Cada tarjeta pasa a ser una categoría fija del catálogo (Champions League,
-- Fórmula 1, Mundial...) con su foto y su orden: ya no es un evento puntual
-- y no vence. Ya no se piden nombre de evento ni mes.
--
-- Las columnas `nombre` y `mes` quedan, pero opcionales: las tarjetas ya
-- cargadas no se pierden (se muestran por su categoría) y las nuevas se
-- guardan sin ellas. Los checks de 0051 siguen valiendo cuando hay valor.
--
-- Compatible con la versión anterior de la app: las filas existentes siguen
-- teniendo nombre y mes, así que se puede aplicar antes del deploy.

alter table public.carrusel_home alter column nombre drop not null;
alter table public.carrusel_home alter column mes drop not null;

comment on column public.carrusel_home.nombre is
  'Solo tarjetas anteriores a TKT-27 (eventos puntuales). Las nuevas son por categoría y lo dejan en null.';
comment on column public.carrusel_home.mes is
  'Solo tarjetas anteriores a TKT-27. Las tarjetas por categoría no vencen y lo dejan en null.';
