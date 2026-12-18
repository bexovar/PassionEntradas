-- Aplicar antes de la API. Reserva corta y exclusiva mientras se llama a Auth.
-- Una llamada interrumpida puede retomarse al vencer la reserva.
alter table public.solicitudes_acceso
  add column if not exists reserva_decision uuid,
  add column if not exists reserva_hasta timestamptz,
  add column if not exists reserva_por text;
create unique index if not exists solicitudes_reserva_unica
  on public.solicitudes_acceso(reserva_decision) where reserva_decision is not null;

-- Este trigger solo interviene en altas del panel con una reserva en app_metadata.
-- Si la solicitud cambió, se revierte también el INSERT de Auth.
create or replace function public.confirmar_alta_reservada()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  update public.solicitudes_acceso
     set estado='aprobada', user_id=new.id, decidida_at=now(), decidida_por=reserva_por,
         reserva_decision=null, reserva_hasta=null, reserva_por=null
   where reserva_decision=(new.raw_app_meta_data->>'tm_reserva')::uuid
     and estado='pendiente' and lower(email)=lower(new.email) and reserva_hasta > now();
  if not found then
    raise exception 'La solicitud cambió o expiró la reserva';
  end if;
  return new;
end $$;
revoke all on function public.confirmar_alta_reservada() from public,anon,authenticated;
grant execute on function public.confirmar_alta_reservada() to service_role;
drop trigger if exists tm_confirmar_alta on auth.users;
create trigger tm_confirmar_alta after insert on auth.users for each row
  when (new.raw_app_meta_data->>'tm_reserva' is not null and new.raw_app_meta_data->>'role'='cliente')
  execute function public.confirmar_alta_reservada();
