-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare cliente uuid:=gen_random_uuid(); clave uuid:=gen_random_uuid(); envio uuid:=gen_random_uuid();
  pedidos jsonb:='[{"code":"TEST-03","evento":"Final","monto":100,"moneda":"USD","fee":10,"cantidad":1,
    "lineas":[{"evento":"Final","cantidad":1,"monto":100}]}]';
  consultas_test jsonb:='[{"code":"TEST-Q","evento":"X","cantidad":1}]';
  a jsonb; b jsonb;
begin
  begin
    perform guardar_carrito(cliente,clave,'h',envio,null,'Demo','es',pedidos,consultas_test||consultas_test,0);
    raise exception 'Se esperaba una colisión';
  exception when unique_violation then null;
  end;
  if exists(select 1 from operaciones where envio_id=envio) or exists(select 1 from consultas where envio_id=envio)
    then raise exception 'Se guardó parte del carrito'; end if;
  a:=guardar_carrito(cliente,clave,'h',envio,null,'Demo','es',pedidos,consultas_test,0);
  b:=guardar_carrito(cliente,clave,'h',gen_random_uuid(),null,'Demo','es',pedidos,consultas_test,0);
  if a->'respuesta' is distinct from b->'respuesta' or b->>'repetido'<>'true' or a->'respuesta'->>'count'<>'2'
    then raise exception 'No se respetó el recibo'; end if;
end $$;
rollback;
