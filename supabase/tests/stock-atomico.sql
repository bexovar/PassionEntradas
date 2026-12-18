-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare op uuid;
begin
  insert into tickets(id,evento,stock,source) values ('manual::r02','Prueba',5,'manual');
  insert into operaciones(code,evento,moneda,monto,cantidad,ticket_id,tipo)
    values ('TEST-02','Prueba','ARS',200,2,'manual::r02','pedido') returning id into op;
  update operaciones set confirmada_at=now() where id=op;
  if (select stock from tickets where id='manual::r02') <> 3 then raise exception 'Sin reserva'; end if;
  update operaciones set status='cancelada' where id=op;
  perform stock_operacion(op,true);
  if (select stock from tickets where id='manual::r02') <> 5 then raise exception 'Reserva tardía'; end if;
  update operaciones set status='esperando_entrada' where id=op;
  update operaciones set pago_confirmado_at=now() where id=op;
  if (select stock from tickets where id='manual::r02') <> 3 then raise exception 'Reserva duplicada'; end if;
end $$;
rollback;
