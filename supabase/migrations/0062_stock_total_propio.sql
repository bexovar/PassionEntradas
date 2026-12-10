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
-- Aditiva: no cambia datos ni columnas. El código nuevo llama a estas
-- funciones, así que va aplicada ANTES del deploy.

-- Vendidas por entrada propia (para mostrarlas en el panel).
create or replace function public.vendidas_propias()
returns table (ticket_id text, vendidas integer)
language sql stable security definer set search_path = public
as $$
  select el->>'ticket_id' as ticket_id,
         sum((el->>'cantidad')::integer)::integer as vendidas
    from public.operaciones o
    cross join lateral jsonb_array_elements(o.stock_descontado) el
   where jsonb_array_length(o.stock_descontado) > 0
     and el->>'ticket_id' like 'manual::%'
   group by el->>'ticket_id'
$$;

revoke all on function public.vendidas_propias() from public, anon, authenticated;
grant execute on function public.vendidas_propias() to service_role;

-- Ajusta el stock de una entrada propia a partir del TOTAL.
-- Devuelve null si no existe; {error:'menor_a_vendidas', vendidas} si el
-- total no alcanza para lo vendido (no toca nada); si no,
-- {stock_antes, stock, vendidas}.
create or replace function public.ajustar_stock_propio(p_id text, p_total integer)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_antes integer;
  v_vendidas integer;
  v_stock integer;
begin
  if p_total is null or p_total < 0 then
    return jsonb_build_object('error', 'total_invalido');
  end if;

  -- Primero se bloquea la fila: stock_operacion también la bloquea antes de
  -- moverla, así que un pedido que se confirma en paralelo espera (o se
  -- espera). Las vendidas se leen DESPUÉS, en otra sentencia, y ven lo que
  -- ese pedido ya dejó confirmado.
  select stock into v_antes
    from public.tickets
   where id = p_id and source = 'manual'
   for update;
  if not found then
    return null;
  end if;

  select coalesce(sum((el->>'cantidad')::integer), 0)::integer into v_vendidas
    from public.operaciones o
    cross join lateral jsonb_array_elements(o.stock_descontado) el
   where jsonb_array_length(o.stock_descontado) > 0
     and el->>'ticket_id' = p_id;

  if p_total < v_vendidas then
    return jsonb_build_object('error', 'menor_a_vendidas', 'vendidas', v_vendidas);
  end if;

  v_stock := p_total - v_vendidas;
  update public.tickets
     set stock = v_stock,
         disponible = v_stock > 0,
         updated_at = now()
   where id = p_id;

  return jsonb_build_object('stock_antes', v_antes, 'stock', v_stock, 'vendidas', v_vendidas);
end;
$$;

revoke all on function public.ajustar_stock_propio(text, integer) from public, anon, authenticated;
grant execute on function public.ajustar_stock_propio(text, integer) to service_role;
