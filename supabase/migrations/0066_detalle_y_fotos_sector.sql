-- TKT-38: detalle de qué incluye y fotos de la vista, por sector.
--
-- Cada entrada propia (un sector) suma dos datos opcionales que carga el
-- admin: `incluye` (texto breve) y `fotos` (hasta 3 URLs del bucket `mapas`,
-- subidas por el panel igual que el plano). La tienda los muestra plegados
-- dentro del sector. El plano sigue siendo uno por evento (imagen_url).
--
-- Orden de despliegue: va ANTES del código, como siempre, y no rompe el código
-- viejo:
--   - columnas nuevas, nullable / con default: nadie las escribe todavía.
--   - catalogo_tienda devuelve `fotos` como NULL cuando no hay ninguna. El
--     código viejo empaca el catálogo para el navegador y solo acepta valores
--     simples: una lista vacía en cada fila tiraría la tienda. Con NULL no
--     cambia nada hasta que el código nuevo cargue la primera foto.
--   - editar_entrada_propia solo toca las claves nuevas si vienen en p_campos.

alter table public.tickets
  add column if not exists incluye text,
  add column if not exists fotos text[] not null default '{}';

alter table public.tickets
  add constraint tickets_incluye_largo check (incluye is null or char_length(incluye) <= 300),
  add constraint tickets_fotos_max check (cardinality(fotos) <= 3);

-- La tienda anónima lee por columna (0013): las nuevas son públicas, como el
-- plano.
grant select (incluye, fotos) on table public.tickets to anon, authenticated;

-- Catálogo de la tienda (0043) con los dos campos nuevos.
create or replace function public.catalogo_tienda(p_hoy date)
returns json
language sql stable security invoker set search_path = public
as $$
  select coalesce(json_agg(t order by t.fecha asc nulls last, t.id asc), '[]'::json)
  from (
    select id, evento, competicion, fecha, ciudad, categoria, precio_final,
           moneda_final, stock, estado, source, disponible, imagen_url, zona_color,
           incluye, nullif(fotos, '{}') as fotos
    from public.tickets
    where (fecha is null or fecha >= p_hoy)
      and (estado <> 'book' or disponible)
  ) t
$$;

revoke all on function public.catalogo_tienda(date) from public;
grant execute on function public.catalogo_tienda(date) to anon, authenticated, service_role;

-- Edición de una entrada propia (0060): mismo cuerpo, más incluye y fotos.
create or replace function public.editar_entrada_propia(p_id text, p_total integer, p_campos jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_antes public.tickets;
  v_fila public.tickets;
  v_vendidas integer;
  v_libre integer;
  v_dar integer;
  v_cubiertas jsonb := '[]'::jsonb;
  v_sin_cubrir integer := 0;
  v_op record;
  c jsonb := coalesce(p_campos, '{}'::jsonb);
begin
  if p_total is null or p_total < 0 then
    return jsonb_build_object('error', 'total_invalido');
  end if;

  -- 1) Los pedidos que tienen tomada esta entrada (mismo orden de bloqueo que
  --    stock_operacion: operación, después ticket).
  perform 1
     from public.operaciones o
    where o.stock_descontado @> jsonb_build_array(jsonb_build_object('ticket_id', p_id))
    order by o.id
      for update;

  -- 2) La entrada.
  select * into v_antes
    from public.tickets
   where id = p_id and source = 'manual'
     for update;
  if not found then
    return null;
  end if;

  -- 3) Vendidas del momento (otra sentencia: ve lo que ya se confirmó).
  select coalesce(sum((el->>'cantidad')::integer), 0)::integer into v_vendidas
    from public.operaciones o
    cross join lateral jsonb_array_elements(o.stock_descontado) el
   where o.stock_descontado @> jsonb_build_array(jsonb_build_object('ticket_id', p_id))
     and el->>'ticket_id' = p_id;

  if p_total < v_vendidas then
    return jsonb_build_object('error', 'menor_a_vendidas', 'vendidas', v_vendidas);
  end if;
  v_libre := p_total - v_vendidas;

  -- 4) Cubrir faltantes de pedidos abiertos, del más viejo al más nuevo.
  for v_op in
    select o.id, o.code,
           greatest(coalesce((el->>'pedido')::integer, (el->>'cantidad')::integer)
                    - (el->>'cantidad')::integer, 0) as falta
      from public.operaciones o
      cross join lateral jsonb_array_elements(o.stock_descontado) el
     where o.stock_descontado @> jsonb_build_array(jsonb_build_object('ticket_id', p_id))
       and el->>'ticket_id' = p_id
       and public.op_abierta_stock(o)
     order by coalesce(o.confirmada_at, o.created_at), o.id
  loop
    continue when v_op.falta <= 0;
    v_dar := least(v_libre, v_op.falta);
    v_sin_cubrir := v_sin_cubrir + (v_op.falta - v_dar);
    continue when v_dar <= 0;
    update public.operaciones o
       set stock_descontado = (
         select jsonb_agg(
                  case when e->>'ticket_id' = p_id
                       then jsonb_set(e, '{cantidad}', to_jsonb((e->>'cantidad')::integer + v_dar))
                       else e end
                  order by i)
           from jsonb_array_elements(o.stock_descontado) with ordinality as x(e, i))
     where o.id = v_op.id;
    v_libre := v_libre - v_dar;
    v_vendidas := v_vendidas + v_dar;
    v_cubiertas := v_cubiertas || jsonb_build_object('op', v_op.id, 'code', v_op.code, 'cantidad', v_dar);
  end loop;

  -- 5) Datos y stock, en el mismo UPDATE.
  update public.tickets
     set evento        = case when c ? 'evento'        then c->>'evento'                      else evento end,
         competicion   = case when c ? 'competicion'   then c->>'competicion'                 else competicion end,
         ciudad        = case when c ? 'ciudad'        then c->>'ciudad'                      else ciudad end,
         categoria     = case when c ? 'categoria'     then c->>'categoria'                   else categoria end,
         fecha         = case when c ? 'fecha'         then (c->>'fecha')::timestamptz        else fecha end,
         precio_origen = case when c ? 'precio_origen' then (c->>'precio_origen')::numeric    else precio_origen end,
         precio_final  = case when c ? 'precio_final'  then (c->>'precio_final')::numeric     else precio_final end,
         precio_costo  = case when c ? 'precio_costo'  then (c->>'precio_costo')::numeric     else precio_costo end,
         moneda_origen = case when c ? 'moneda_origen' then c->>'moneda_origen'               else moneda_origen end,
         moneda_final  = case when c ? 'moneda_final'  then c->>'moneda_final'                else moneda_final end,
         -- TKT-38: detalle del sector. Vacío = sin detalle; las fotos llegan
         -- como lista JSON (ya validadas por la API).
         incluye       = case when c ? 'incluye'       then nullif(btrim(c->>'incluye'), '')  else incluye end,
         fotos         = case when c ? 'fotos'
                              then coalesce(array(select jsonb_array_elements_text(c->'fotos')), '{}')
                              else fotos end,
         stock         = v_libre,
         disponible    = v_libre > 0,
         updated_at    = now()
   where id = p_id
  returning * into v_fila;

  return jsonb_build_object(
    'antes', to_jsonb(v_antes),
    'fila', to_jsonb(v_fila),
    'stock_antes', v_antes.stock,
    'stock', v_libre,
    'vendidas', v_vendidas,
    'cubiertas', v_cubiertas,
    'sin_cubrir', v_sin_cubrir);
end;
$$;

revoke all on function public.editar_entrada_propia(text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.editar_entrada_propia(text, integer, jsonb) to service_role;
