-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
do $$
declare token uuid := gen_random_uuid(); u uuid := gen_random_uuid(); sol uuid;
begin
  insert into solicitudes_acceso(nombre,email,reserva_decision,reserva_por,reserva_hasta)
    values ('Prueba','alta@example.invalid',token,'test',now()+interval '2 min') returning id into sol;
  update solicitudes_acceso set estado='rechazada'
    where id=sol and estado='pendiente' and (reserva_hasta is null or reserva_hasta<=now());
  if found then raise exception 'La reserva no frenó el rechazo'; end if;
  insert into auth.users(id,email,raw_app_meta_data)
    values (u,'alta@example.invalid',jsonb_build_object('role','cliente','tm_reserva',token));
  if not exists(select 1 from solicitudes_acceso where id=sol and estado='aprobada' and user_id=u and reserva_decision is null)
    then raise exception 'La cuenta no quedó vinculada'; end if;
  insert into auth.users(id,email) values (gen_random_uuid(),'otra@example.invalid');
end $$;
rollback;
