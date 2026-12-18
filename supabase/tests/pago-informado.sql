-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare op uuid;
begin
  insert into operaciones(code, evento, moneda, monto, tipo, confirmada_at, pago_informado_at)
    values ('TEST-PAGO', 'Demo', 'ARS', 100, 'pedido', now(), now()) returning id into op;
  begin
    update operaciones set status='cancelada', cancelada_por='cliente' where id=op;
    raise exception 'Debió rechazar la cancelación' using errcode='23514';
  exception when sqlstate 'P0001' then null;
  end;
  update operaciones set status='cancelada', cancelada_por='equipo' where id=op;
end $$;
rollback;
