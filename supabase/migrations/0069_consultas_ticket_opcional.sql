-- Las consultas conservan evento, sector, cantidad y precio aunque se retire el ticket.
-- La referencia de operaciones ya tiene la misma política (0003).
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.consultas'::regclass
                 and conname='consultas_ticket_id_fkey') then
    alter table public.consultas add constraint consultas_ticket_id_fkey
      foreign key(ticket_id) references public.tickets(id) on delete set null not valid;
  end if;
end $$;
update public.consultas c set ticket_id=null where c.ticket_id is not null
  and not exists (select 1 from public.tickets t where t.id=c.ticket_id);
alter table public.consultas validate constraint consultas_ticket_id_fkey;
create index if not exists consultas_ticket_id_idx on public.consultas(ticket_id) where ticket_id is not null;
