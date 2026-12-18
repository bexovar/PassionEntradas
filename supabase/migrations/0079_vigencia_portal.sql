-- Vigencia en origen es independiente de que se pueda reservar directamente.
alter table public.tickets add column if not exists vigente boolean not null default true;
grant select (vigente) on public.tickets to anon, authenticated;

create or replace function public.catalogo_tienda(p_hoy date)
returns json
language sql stable security invoker set search_path = public
as $$
  select coalesce(json_agg(t order by t.fecha asc nulls last, t.id asc), '[]'::json)
  from (
    select id, evento, competicion, fecha, ciudad, categoria, precio_final,
           moneda_final, stock, estado, source, disponible, imagen_url, zona_color
    from public.tickets
    where vigente and (fecha is null or fecha >= p_hoy)
      and (estado <> 'book' or disponible)
  ) t
$$;

revoke all on function public.catalogo_tienda(date) from public;
grant execute on function public.catalogo_tienda(date) to anon, authenticated, service_role;
