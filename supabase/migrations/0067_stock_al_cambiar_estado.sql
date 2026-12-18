-- Aplicar antes de desplegar. La API anterior puede emitir una toma tardía.
-- Mantenemos la firma de 0039 para correcciones de cantidad y cotizaciones.
create or replace function public.stock_operacion(p_op uuid, p_tomar boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_cancelada boolean;
  v_tomado jsonb;
  v_res jsonb := '[]'::jsonb;
  v_linea record;
  v_stock integer;
  v_sacar integer;
  v_el jsonb;
begin
  select stock_descontado, status = 'cancelada' into v_tomado, v_cancelada from public.operaciones where id = p_op for update;
  if not found then
    return null;
  end if;

  if p_tomar then
    if v_cancelada then return '[]'::jsonb; end if;
    if jsonb_array_length(v_tomado) > 0 then
      return v_tomado; -- ya descontado
    end if;
    for v_linea in
      select ticket_id, sum(cantidad)::integer as cant
      from (
        select i.ticket_id, i.cantidad
          from public.operacion_items i
         where i.operacion_id = p_op
        union all
        -- Operaciones viejas o cargadas a mano: sin líneas, el ticket y la
        -- cantidad están en la operación.
        select o.ticket_id, coalesce(o.cantidad, 1)
          from public.operaciones o
         where o.id = p_op
           and not exists (select 1 from public.operacion_items i where i.operacion_id = p_op)
      ) l
      where ticket_id like 'manual::%'
      group by ticket_id order by ticket_id
    loop
      select stock into v_stock from public.tickets
       where id = v_linea.ticket_id and source = 'manual'
       for update;
      if not found then
        continue;
      end if;
      -- Nunca negativo: si queda menos de lo pedido se descuenta lo que hay y
      -- se registra lo pedido, para que el panel avise la sobreventa.
      v_sacar := least(greatest(coalesce(v_stock, 0), 0), v_linea.cant);
      update public.tickets
         set stock = coalesce(stock, 0) - v_sacar,
             disponible = (coalesce(stock, 0) - v_sacar) > 0,
             updated_at = now()
       where id = v_linea.ticket_id;
      v_res := v_res || jsonb_build_object(
        'ticket_id', v_linea.ticket_id, 'cantidad', v_sacar, 'pedido', v_linea.cant);
    end loop;
    -- Solo se escribe la operación si hubo algo que registrar: una operación
    -- sin entradas propias (portal) no se toca. Además hay operaciones viejas
    -- con monto 0 que no pasan la regla monto > 0 y no admiten ningún UPDATE.
    if jsonb_array_length(v_res) > 0 then
      update public.operaciones set stock_descontado = v_res where id = p_op;
    end if;
    return v_res;
  end if;

  -- Devolver exactamente lo que se tomó.
  if jsonb_array_length(v_tomado) = 0 then
    return '[]'::jsonb;
  end if;
  for v_el in select * from jsonb_array_elements(v_tomado) loop
    update public.tickets
       set stock = coalesce(stock, 0) + (v_el->>'cantidad')::integer,
           disponible = (coalesce(stock, 0) + (v_el->>'cantidad')::integer) > 0,
           updated_at = now()
     where id = v_el->>'ticket_id' and source = 'manual';
  end loop;
  update public.operaciones set stock_descontado = '[]'::jsonb where id = p_op;
  return '[]'::jsonb;
end;
$$;

revoke all on function public.stock_operacion(uuid, boolean) from public, anon, authenticated;
grant execute on function public.stock_operacion(uuid, boolean) to service_role;

-- AFTER permite leer la fila nueva y conservar el bloqueo hasta el commit.
-- La escritura de stock_descontado no vuelve a disparar este trigger.
create or replace function public.sincronizar_reserva()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelada' then
    if old.status <> 'cancelada' then perform public.stock_operacion(new.id, false); end if;
  elsif (old.status = 'cancelada' and (new.confirmada_at is not null or new.pago_confirmado_at is not null))
     or (old.confirmada_at is null and new.confirmada_at is not null)
     or (old.pago_confirmado_at is null and new.pago_confirmado_at is not null) then
    perform public.stock_operacion(new.id, true);
  elsif old.pago_confirmado_at is not null and new.pago_confirmado_at is null and new.confirmada_at is null then
    perform public.stock_operacion(new.id, false);
  end if;
  return new;
end;
$$;
revoke execute on function public.sincronizar_reserva() from public, anon, authenticated;
grant execute on function public.sincronizar_reserva() to service_role;
drop trigger if exists sincronizar_reserva on public.operaciones;
create trigger sincronizar_reserva after update of status, confirmada_at, pago_confirmado_at
on public.operaciones for each row execute function public.sincronizar_reserva();
