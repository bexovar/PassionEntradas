-- Carrusel: una tarjeta puede juntar varias categorías (TKT-36).
--
-- `competiciones` vacío = tarjeta individual (una categoría del catálogo,
-- como hasta ahora). Con elementos = grupo: `categoria` pasa a ser el nombre
-- que le puso el equipo ("Fútbol") y la tarjeta lleva a la tienda con los
-- eventos de todas esas competiciones.
--
-- Compatible con la versión anterior de la app: todas las tarjetas existentes
-- quedan individuales (default vacío) y la app vieja no lee la columna. Va
-- ANTES del deploy: la app nueva la lee.

alter table public.carrusel_home
  add column if not exists competiciones text[] not null default '{}'
  check (cardinality(competiciones) <= 40);

comment on column public.carrusel_home.competiciones is
  'Vacío = tarjeta individual (categoria es una competición del catálogo). Con elementos = grupo: categoria es el nombre del grupo y estas son las competiciones que junta.';

-- La home (anon) la necesita para armar el link de la tarjeta.
grant select (competiciones) on public.carrusel_home to anon;
