-- Ejecutar sobre una base de pruebas después de las migraciones.
begin;
-- Aplicar antes supabase/seed.sql dos veces para verificar idempotencia.
do $$
begin
  if (select count(*) from operaciones where moneda='ARS'
      and code in ('BX-7F3K9Q2M','BX-4H8N2W5P','BX-9K3M6Z1T')) <> 3 then
    raise exception 'Faltan ejemplos en pesos';
  end if;
end $$;
rollback;
