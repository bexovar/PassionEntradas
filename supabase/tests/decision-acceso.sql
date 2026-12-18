-- Ejecutar sobre una base de pruebas después de las migraciones.
-- Reproduce los filtros que usa app/api/acceso/[id]/decidir/route.ts.
begin;
do $$
declare token uuid := gen_random_uuid(); sol uuid;
begin
  insert into solicitudes_acceso(nombre,email,reserva_decision,reserva_por,reserva_hasta)
    values ('Prueba','alta@example.invalid',token,'test',now()+interval '2 min') returning id into sol;
  -- Un rechazo con la reserva vigente no la pisa.
  update solicitudes_acceso set estado='rechazada'
    where id=sol and estado='pendiente' and (reserva_hasta is null or reserva_hasta<=now());
  if found then raise exception 'La reserva no frenó el rechazo'; end if;
  -- Otra reserva tampoco.
  update solicitudes_acceso set reserva_decision=gen_random_uuid()
    where id=sol and estado='pendiente' and (reserva_hasta is null or reserva_hasta<=now());
  if found then raise exception 'La reserva no frenó la segunda aprobación'; end if;
  -- Con la reserva propia, se aprueba.
  update solicitudes_acceso set estado='aprobada', reserva_decision=null, reserva_hasta=null, reserva_por=null
    where id=sol and estado='pendiente' and reserva_decision=token;
  if not found then raise exception 'La aprobación con la reserva propia falló'; end if;
end $$;
rollback;
