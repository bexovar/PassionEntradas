-- Aplicar antes de la API. Reserva corta y exclusiva de una solicitud de acceso
-- mientras el panel crea el usuario en Auth: un rechazo o una segunda
-- aprobación concurrentes no la pisan. Una llamada interrumpida se puede
-- retomar al vencer la reserva (reserva_hasta).
-- No se usa un trigger sobre auth.users: Auth inserta el usuario sin el
-- app_metadata del panel y lo agrega después con un UPDATE, así que un
-- trigger AFTER INSERT no lo vería. La API aprueba condicionada a la reserva.
alter table public.solicitudes_acceso
  add column if not exists reserva_decision uuid,
  add column if not exists reserva_hasta timestamptz,
  add column if not exists reserva_por text;
create unique index if not exists solicitudes_reserva_unica
  on public.solicitudes_acceso(reserva_decision) where reserva_decision is not null;
