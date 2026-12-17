-- TKT-34: «Entregada sin pago». Una venta que el equipo entregó antes de que
-- el cliente pagara se puede corregir mientras no esté paga (lo pidió Nacho:
-- p.ej. el precio estaba mal cargado). Misma función que 0061 con una sola
-- regla cambiada: "entregada" frena solo si además tiene un pago registrado.
--
-- El resto de TKT-34 no toca la base: la entrega sin pago escribe el mismo
-- hito (cerrada_at) y el trigger validar_orden_hitos no exige el pago.
--
-- Solo afloja una regla: el código viejo nunca ofrece corregir una entregada,
-- así que se puede aplicar antes o después del deploy. Va ANTES, como siempre.

create or replace function public.corregir_venta(
  p_op uuid,
  p_cantidad integer,
  p_monto numeric,
  p_fee numeric,
  p_moneda text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o public.operaciones;
  v_cantidad integer;
  v_monto numeric;
  v_fee numeric;
  v_moneda text;
  v_lineas jsonb := null;
  v_retoma boolean;
begin
  select * into o from public.operaciones where id = p_op for update;
  if not found then
    return null;
  end if;

  if o.tipo <> 'operacion' then return jsonb_build_object('error', 'no_es_venta'); end if;
  if o.status = 'cancelada' then return jsonb_build_object('error', 'cancelada'); end if;
  -- TKT-34: entregada sin pago se corrige mientras no esté paga. Con un pago
  -- registrado, la regla de abajo (con_pago) la frena igual que antes.
  if o.cerrada_at is not null
     and (o.pago_informado_at is not null or o.pago_confirmado_at is not null) then
    return jsonb_build_object('error', 'entregada');
  end if;
  if o.pago_informado_at is not null or o.pago_confirmado_at is not null then
    return jsonb_build_object('error', 'con_pago');
  end if;
  if o.reembolso_at is not null or o.reembolsado_at is not null then
    return jsonb_build_object('error', 'reembolso');
  end if;
  if exists (select 1 from public.operacion_items i where i.operacion_id = p_op) then
    return jsonb_build_object('error', 'con_lineas');
  end if;

  v_cantidad := coalesce(p_cantidad, o.cantidad);
  v_monto := round(coalesce(p_monto, o.monto), 2);
  v_fee := round(coalesce(p_fee, o.fee), 2);
  v_moneda := coalesce(p_moneda, o.moneda);

  if v_cantidad < 1 or v_cantidad > 100 then return jsonb_build_object('error', 'cantidad'); end if;
  if v_monto <= 0 then return jsonb_build_object('error', 'monto'); end if;
  if v_fee < 0 or v_fee > v_monto then return jsonb_build_object('error', 'comision'); end if;
  if v_moneda not in ('ARS', 'USD') then return jsonb_build_object('error', 'moneda'); end if;

  if o.pago_proveedor_at is not null
     and (v_cantidad <> o.cantidad or v_moneda <> o.moneda or (v_monto - v_fee) <> (o.monto - o.fee)) then
    return jsonb_build_object('error', 'proveedor_pago');
  end if;

  -- Cambia la cantidad de una venta que ya tomó stock: devolver, guardar y
  -- volver a tomar, todo acá adentro.
  v_retoma := v_cantidad <> o.cantidad and jsonb_array_length(o.stock_descontado) > 0;
  if v_retoma then
    perform public.stock_operacion(p_op, false);
  end if;

  update public.operaciones
     set cantidad = v_cantidad, monto = v_monto, fee = v_fee, moneda = v_moneda
   where id = p_op;

  if v_retoma then
    v_lineas := public.stock_operacion(p_op, true);
  end if;

  return jsonb_build_object(
    'antes', jsonb_build_object('cantidad', o.cantidad, 'monto', o.monto, 'fee', o.fee, 'moneda', o.moneda),
    'despues', jsonb_build_object('cantidad', v_cantidad, 'monto', v_monto, 'fee', v_fee, 'moneda', v_moneda),
    'lineas', v_lineas);
end;
$$;

revoke all on function public.corregir_venta(uuid, integer, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.corregir_venta(uuid, integer, numeric, numeric, text) to service_role;
