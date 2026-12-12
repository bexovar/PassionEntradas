-- TKT-32: corregir o eliminar una venta manual cargada con error, cada cosa
-- en una sola transacción.
--
-- corregir_venta(): cambia cantidad, total, comisión y moneda. Las reglas se
-- chequean con la operación bloqueada (antes se leía, se chequeaba en Node y
-- después se escribía: si en el medio alguien la confirmaba, la cantidad
-- cambiaba con el stock ya tomado). Si la venta ya tomó stock y cambia la
-- cantidad, devuelve lo tomado, guarda y vuelve a tomar por la cantidad nueva
-- (stock_operacion, migración 0039), así el stock nunca queda desfasado y una
-- venta confirmada también se puede corregir.
-- Con el proveedor ya pago (desde TKT-31 puede pasar antes de que pague el
-- cliente) solo se puede cambiar la comisión: el costo, la cantidad y la
-- moneda ya se le pagaron así.
--
-- eliminar_venta(): borra una venta manual cancelada y "limpia". Con la fila
-- bloqueada: chequea las reglas y que no tenga factura, devuelve el stock si
-- al cancelarla no se pudo devolver, guarda en Actividad la fila completa con
-- su historial de estados y sus líneas (el borrado se los lleva por ON DELETE
-- CASCADE), y borra. Si algo falla, no se borra nada ni queda un registro
-- de algo que no pasó.
--
-- Aditiva: solo crea funciones. El código nuevo las llama: va aplicada ANTES
-- del deploy.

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
  if o.cerrada_at is not null then return jsonb_build_object('error', 'entregada'); end if;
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

-- p_registro: la fila de Actividad armada por la API (actor, resumen, ...).
-- Acá se le suma la copia completa en detalle.
create or replace function public.eliminar_venta(p_op uuid, p_registro jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o public.operaciones;
  v_copia jsonb;
begin
  select * into o from public.operaciones where id = p_op for update;
  if not found then
    return null;
  end if;

  if o.tipo <> 'operacion' then return jsonb_build_object('error', 'no_es_venta'); end if;
  if o.status <> 'cancelada' then return jsonb_build_object('error', 'no_cancelada'); end if;
  if o.pago_informado_at is not null or o.pago_confirmado_at is not null then
    return jsonb_build_object('error', 'con_pago');
  end if;
  if o.pago_proveedor_at is not null then return jsonb_build_object('error', 'proveedor_pago'); end if;
  if o.entrada_recibida_at is not null then return jsonb_build_object('error', 'con_entrada'); end if;
  if o.cerrada_at is not null then return jsonb_build_object('error', 'entregada'); end if;
  if o.reembolso_at is not null or o.reembolsado_at is not null then
    return jsonb_build_object('error', 'reembolso');
  end if;
  if exists (select 1 from public.facturas f where f.operacion_id = p_op) then
    return jsonb_build_object('error', 'con_factura');
  end if;

  -- Cancelada pero con stock tomado = al cancelarla falló la devolución
  -- (la API la hace aparte y no frena). Se devuelve ahora.
  if jsonb_array_length(o.stock_descontado) > 0 then
    perform public.stock_operacion(p_op, false);
    select * into o from public.operaciones where id = p_op;
  end if;

  v_copia := jsonb_build_object(
    'operacion', to_jsonb(o),
    'eventos', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at, e.id)
                           from public.operacion_eventos e where e.operacion_id = p_op), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i) order by i.created_at)
                         from public.operacion_items i where i.operacion_id = p_op), '[]'::jsonb));

  insert into public.actividad
    (actor_id, actor_email, actor_nombre, actor_rol, accion, entidad, entidad_id, codigo, resumen, detalle, origen)
  values (
    nullif(p_registro->>'actor_id', '')::uuid,
    p_registro->>'actor_email',
    p_registro->>'actor_nombre',
    p_registro->>'actor_rol',
    'operacion.eliminar',
    'operacion',
    p_op::text,
    o.code,
    left(coalesce(p_registro->>'resumen', 'Eliminó la venta ' || o.code), 500),
    coalesce(p_registro->'detalle', '{}'::jsonb) || v_copia,
    coalesce(p_registro->>'origen', 'panel'));

  delete from public.operaciones where id = p_op;
  return jsonb_build_object('ok', true, 'code', o.code);
end;
$$;

revoke all on function public.eliminar_venta(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.eliminar_venta(uuid, jsonb) to service_role;
