-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare c uuid; op uuid;
begin
  insert into tickets(id,evento) values ('test-04','Final');
  insert into consultas(code,evento,ticket_id,estado,cotizacion_monto,cotizacion_fee,moneda,vence_at)
    values ('TEST-04','Final','test-04','cotizada',40,10,'USD',now()+interval '1 day') returning id into c;
  delete from tickets where id='test-04';
  select op_id into op from aceptar_cotizacion(c,0,null,'whatsapp','Prueba');
  if not exists(select 1 from operaciones where id=op and ticket_id is null and monto=40 and evento='Final')
    then raise exception 'No se conservó la cotización'; end if;
end $$;
rollback;
