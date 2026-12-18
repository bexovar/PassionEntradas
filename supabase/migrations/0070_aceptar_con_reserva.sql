-- La operación nace con sus líneas en 0041. Recién entonces se puede tomar stock.
create or replace function public.aceptar_con_reserva(
  p_consulta uuid, p_version integer, p_cliente uuid, p_via text, p_quien text
) returns table(op_id uuid, op_code text, reserva jsonb)
language plpgsql security definer set search_path=public as $$
begin
  select a.op_id, a.op_code into strict op_id, op_code
    from public.aceptar_cotizacion(p_consulta,p_version,p_cliente,p_via,p_quien) a;
  update public.operaciones set pago_pedido_at=confirmada_at
    where id=op_id and confirmada_at is not null;
  if found then
    reserva := public.stock_operacion(op_id,true);
  end if;
  return next;
end $$;
revoke all on function public.aceptar_con_reserva(uuid,integer,uuid,text,text) from public,anon,authenticated;
grant execute on function public.aceptar_con_reserva(uuid,integer,uuid,text,text) to service_role;
