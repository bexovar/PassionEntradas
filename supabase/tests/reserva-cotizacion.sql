-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare c uuid; op uuid; es_admin boolean;
begin
  insert into tickets(id,evento,source,stock) values ('manual::r05','Final','manual',5);
  foreach es_admin in array array[false,true] loop
    insert into consultas(code,evento,ticket_id,estado,cotizacion_monto,cotizacion_fee,moneda,vence_at,cotizada_por_admin)
      values ('TEST-05-'||es_admin,'Final','manual::r05','cotizada',40,10,'USD',now()+interval '1 day',es_admin)
      returning id into c;
    select op_id into op from aceptar_con_reserva(c,0,null,'whatsapp','Prueba');
    if not exists(select 1 from operaciones where id=op and (pago_pedido_at is not null)=es_admin
      and (jsonb_array_length(stock_descontado)>0)=es_admin) then raise exception 'Reserva incorrecta'; end if;
  end loop;
  if (select stock from tickets where id='manual::r05') <> 4 then raise exception 'Stock incorrecto'; end if;
end $$;
rollback;
