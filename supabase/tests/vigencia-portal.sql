-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
begin
  insert into tickets(id,evento,estado,disponible,stock,scraped_at)
    values ('test-14','Prueba','on_request',false,2,now()-interval '2 days');
  if not exists(select from json_array_elements(catalogo_tienda(current_date)) j where j->>'id'='test-14')
    then raise exception 'Falta una consulta vigente'; end if;
  update tickets set vigente=false,disponible=false,stock=0
    where id='test-14' and source='portal' and vigente and scraped_at < now();
  if exists(select from json_array_elements(catalogo_tienda(current_date)) j where j->>'id'='test-14')
    then raise exception 'Consulta ausente visible'; end if;
end $$;
rollback;
