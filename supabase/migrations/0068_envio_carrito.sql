-- El recibo permite repetir un envío sin volver a crear operaciones ni avisos.
create table if not exists public.recibos_carrito (
  cliente_id uuid not null,
  clave uuid not null,
  huella text not null,
  respuesta jsonb not null,
  created_at timestamptz not null default now(),
  primary key(cliente_id, clave)
);
alter table public.recibos_carrito enable row level security;
revoke all on public.recibos_carrito from public, anon, authenticated;
grant select,insert on public.recibos_carrito to service_role;

create or replace function public.guardar_carrito(
  p_cliente uuid, p_clave uuid, p_huella text, p_envio uuid, p_email text, p_comprador text,
  p_idioma text, p_pedidos jsonb, p_consultas jsonb, p_por_stock integer
) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  previo public.recibos_carrito;
  grupo jsonb;
  fila jsonb;
  op_id uuid;
  consulta_id uuid;
  ops jsonb := '[]';
  consultas_creadas jsonb := '[]';
  cantidad_total integer := 0;
  respuesta jsonb;
begin
  -- Dos requests simultáneos esperan el mismo recibo, incluso si solo hay consultas.
  perform pg_advisory_xact_lock(hashtextextended(p_cliente::text || p_clave::text, 0));
  select * into previo from public.recibos_carrito where cliente_id=p_cliente and clave=p_clave;
  if found then
    if previo.huella <> p_huella then raise exception 'Clave reutilizada' using errcode='P0001'; end if;
    return jsonb_build_object('repetido',true,'respuesta',previo.respuesta);
  end if;

  for grupo in select value from jsonb_array_elements(p_pedidos) loop
    insert into public.operaciones(code,evento,comprador_alias,monto,moneda,cantidad,fee,ticket_id,fecha_evento,
                                    notas,tipo,cliente_id,cliente_email,sector,envio_id,idioma)
    values (grupo->>'code',grupo->>'evento',p_comprador,(grupo->>'monto')::numeric,grupo->>'moneda',
            (grupo->>'cantidad')::integer,(grupo->>'fee')::numeric,grupo->>'ticket_id',(grupo->>'fecha_evento')::date,
            grupo->>'notas','pedido',p_cliente,p_email,grupo->>'sector',p_envio,p_idioma)
    returning id into op_id;
    insert into public.operacion_items(operacion_id,ticket_id,evento,sector,fecha_evento,cantidad,precio_unitario)
      select op_id,l.ticket_id,l.evento,l.sector,l.fecha_evento,l.cantidad,coalesce(l.monto/nullif(l.cantidad,0),0)
        from jsonb_to_recordset(grupo->'lineas') as l(ticket_id text,evento text,sector text,fecha_evento date,cantidad integer,monto numeric);
    if not found then raise exception 'Pedido sin líneas'; end if;
    cantidad_total := cantidad_total + (grupo->>'cantidad')::integer;
    ops := ops || jsonb_build_object('id',op_id,'code',grupo->>'code','moneda',grupo->>'moneda');
  end loop;

  for fila in select value from jsonb_array_elements(p_consultas) loop
    insert into public.consultas(code,envio_id,cliente_id,cliente_email,comprador_alias,ticket_id,evento,sector,
                                 fecha_evento,cantidad,moneda,notas,idioma)
    values (fila->>'code',p_envio,p_cliente,p_email,p_comprador,fila->>'ticket_id',fila->>'evento',fila->>'sector',
            (fila->>'fecha_evento')::date,(fila->>'cantidad')::integer,fila->>'moneda',fila->>'notas',p_idioma)
    returning id into consulta_id;
    cantidad_total := cantidad_total + (fila->>'cantidad')::integer;
    consultas_creadas := consultas_creadas || jsonb_build_object('id',consulta_id,'code',fila->>'code');
  end loop;
  if cantidad_total = 0 then raise exception 'Carrito vacío'; end if;
  respuesta := jsonb_build_object('ok',true,'count',cantidad_total,'operacion',(ops->0)-'moneda',
    'operaciones',ops,'consultas',consultas_creadas,'aConsultaPorStock',p_por_stock);
  insert into public.recibos_carrito(cliente_id,clave,huella,respuesta) values(p_cliente,p_clave,p_huella,respuesta);
  return jsonb_build_object('repetido',false,'respuesta',respuesta);
end $$;
revoke all on function public.guardar_carrito(uuid,uuid,text,uuid,text,text,text,jsonb,jsonb,integer) from public,anon,authenticated;
grant execute on function public.guardar_carrito(uuid,uuid,text,uuid,text,text,text,jsonb,jsonb,integer) to service_role;
