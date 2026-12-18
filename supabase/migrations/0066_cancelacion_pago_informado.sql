-- Solo el equipo decide la cancelación mientras verifica la transferencia.
create or replace function public.proteger_pago_informado()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'cancelada' and new.cancelada_por = 'cliente'
     and old.status <> 'cancelada'
     and (old.pago_informado_at is not null or new.pago_informado_at is not null) then
    raise exception 'Ya informaste el pago. Contactá al equipo para cancelar.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.proteger_pago_informado() from public, anon, authenticated;
grant execute on function public.proteger_pago_informado() to service_role;
drop trigger if exists proteger_pago_informado on public.operaciones;
create trigger proteger_pago_informado before update of status on public.operaciones
for each row execute function public.proteger_pago_informado();
