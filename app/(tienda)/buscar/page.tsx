import { Suspense } from "react";
import { fetchCarrusel, fetchConfigTienda, fetchTickets } from "@/lib/supabase/public";
import { gruposDeTienda } from "@/lib/carrusel";
import { normalizarPrecios } from "@/lib/tickets";
import { empacarCatalogo } from "@/lib/catalogo-compacto";
import { StorefrontCatalog } from "@/components/tienda/Storefront";
import { requireAccesoTienda } from "@/lib/tienda-guard";
import { panelDe } from "@/lib/ruteo";

// Catálogo de la tienda: zona logueada. Igual que /entradas, el acceso se
// reafirma en el servidor (staff o cliente aprobado), así que es dinámica.
export const dynamic = "force-dynamic";

export default async function BuscarPage() {
  const rol = await requireAccesoTienda();

  let rows: Awaited<ReturnType<typeof fetchTickets>> = [];
  let cfg: Awaited<ReturnType<typeof fetchConfigTienda>> = {
    eurUsd: 1.08,
    arsPorUsd: null,
    portalActivo: true,
  };
  // Los grupos del carrusel ("Fútbol" = varias competiciones): el link de la
  // tarjeta trae su id. fetchCarrusel nunca tira.
  const gruposP = fetchCarrusel().then(gruposDeTienda);
  try {
    [rows, cfg] = await Promise.all([fetchTickets(), fetchConfigTienda()]);
  } catch {
    return <div className="splash err">We could not load the listings.</div>;
  }
  // Interruptor del panel: con Passion apagado quedan solo las propias.
  if (!cfg.portalActivo) rows = rows.filter((t) => t.source !== "portal");
  return (
    // useSearchParams exige Suspense en páginas estáticas.
    <Suspense fallback={<div className="splash">Loading the listings…</div>}>
      {/* Todo a USD antes de renderizar: la tienda no vuelve a convertir. */}
      <StorefrontCatalog catalogo={empacarCatalogo(normalizarPrecios(rows, cfg))} grupos={await gruposP}
        panel={panelDe(rol)}
      />
    </Suspense>
  );
}
