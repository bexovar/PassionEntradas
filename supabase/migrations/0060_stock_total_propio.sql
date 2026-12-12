-- TKT-33: el ajuste de stock de una entrada propia respeta las ya vendidas.
--
-- Hasta ahora `tickets.stock` es lo DISPONIBLE (stock_operacion le resta lo
-- que toma un pedido confirmado, migración 0039) y Editar lo pisaba con el
-- número del formulario. Ese número salía de la foto que tenía el panel al
-- abrir la edición, así que si en el medio se confirmaba un pedido, guardar
-- devolvía esas entradas a la tienda (pasó el 9/12 con ADIOS APACHE: "stock
-- 14 → 16" y "28 → 30" justo después de confirmar dos pedidos de 2).
--
-- Ahora Editar carga el TOTAL (disponibles + vendidas). Vendidas = lo que los
-- pedidos tienen tomado en `operaciones.stock_descontado` (los cancelados ya
-- lo devolvieron y quedan en []). El total no cambia cuando se vende o se
-- cancela, así que un formulario abierto hace rato sigue mandando el número
-- correcto: lo disponible se recalcula acá, con la fila bloqueada, contra las
-- vendidas del momento.
--
-- Tres funciones, cada una en una sola transacción:
-- - stock_propio(): disponibles, vendidas y pedidas sin cubrir de cada
--   entrada propia, leídas en UNA sentencia (si se leen por separado, un
--   pedido confirmado entre las dos lecturas deja el total corrido).
-- - editar_entrada_propia(): guarda la edición completa (datos + stock). Si
--   algún pedido había quedado corto (sobreventa), el stock nuevo lo cubre
--   primero; lo que sobra vuelve a la tienda.
-- - borrar_entrada_propia(): no deja borrar una entrada que tienen tomada
--   pedidos abiertos (cancelarlos después devolvía stock a una fila que ya no
--   existe).
--
-- Orden de bloqueos: primero operaciones, después el ticket, igual que
-- stock_operacion. Con el orden al revés, un pedido que se confirma justo
-- mientras se guarda podía trabarse con este ajuste (deadlock).
--
-- Aditiva: no cambia datos ni columnas. El código nuevo llama a estas
-- funciones, así que va aplicada ANTES del deploy.

-- Un pedido "abierto" todavía puede devolver o recibir stock.
create or replace function public.op_abierta_stock(o public.operaciones)
returns boolean
language sql immutable
as $$
  select o.status <> 'cancelada'
     and o.cerrada_at is null
     and o.reembolso_at is null
     and o.reembolsado_at is null
$$;

revoke all on function public.op_abierta_stock(public.operaciones) from public, anon, authenticated;
grant execute on function public.op_abierta_stock(public.operaciones) to service_role;

-- Disponibles, vendidas y sin cubrir por entrada propia, en una sola lectura.
create or replace function public.stock_propio()
returns table (ticket_id text, stock integer, vendidas integer, sin_cubrir integer)
language sql stable security definer set search_path = public
as $$
  with lineas as (
    select el->>'ticket_id' as ticket_id,
           (el->>'cantidad')::integer as cantidad,
           case when public.op_abierta_stock(o)
                then greatest(coalesce((el->>'pedido')::integer, (el->>'cantidad')::integer)
                              - (el->>'cantidad')::integer, 0)
                else 0 end as falta
      from public.operaciones o
      cross join lateral jsonb_array_elements(o.stock_descontado) el
     where jsonb_array_length(o.stock_descontado) > 0
       and el->>'ticket_id' like 'manual::%'
  )
  select t.id,
         coalesce(t.stock, 0),
         coalesce(sum(l.cantidad), 0)::integer,
         coalesce(sum(l.falta), 0)::integer
    from public.tickets t
    left join lineas l on l.ticket_id = t.id
   where t.source = 'manual'
   group by t.id, t.stock
$$;

revoke all on function public.stock_propio() from public, anon, authenticated;
grant execute on function public.stock_propio() to service_role;

-- Guarda la edición de una entrada propia: los datos de `p_campos` (solo las
-- claves presentes) y el stock a partir del TOTAL.
-- Devuelve null si no existe; {error:'total_invalido'}; {error:
-- 'menor_a_vendidas', vendidas} (no toca nada); si no, {antes, fila,
-- stock_antes, stock, vendidas, cubiertas: [{op, code, cantidad}], sin_cubrir}.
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

-- Borra una entrada propia si ningún pedido abierto la tiene tomada.
-- Devuelve null si no existe; {error:'con_pedidos', codigos:[...]}; si no,
-- {borrada: fila}.
create or replace function public.borrar_entrada_propia(p_id text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_fila public.tickets;
  v_codigos jsonb;
begin
  -- Mismo orden de bloqueo: operaciones, después ticket.
  perform 1
     from public.operaciones o
    where o.stock_descontado @> jsonb_build_array(jsonb_build_object('ticket_id', p_id))
    order by o.id
      for update;

  select * into v_fila from public.tickets where id = p_id and source = 'manual' for update;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(o.code order by o.created_at), '[]'::jsonb) into v_codigos
    from public.operaciones o
   where o.stock_descontado @> jsonb_build_array(jsonb_build_object('ticket_id', p_id))
     and public.op_abierta_stock(o);
  if jsonb_array_length(v_codigos) > 0 then
    return jsonb_build_object('error', 'con_pedidos', 'codigos', v_codigos);
  end if;

  delete from public.tickets where id = p_id;
  return jsonb_build_object('borrada', to_jsonb(v_fila));
end;
$$;

revoke all on function public.borrar_entrada_propia(text) from public, anon, authenticated;
grant execute on function public.borrar_entrada_propia(text) to service_role;
