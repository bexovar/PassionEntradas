import { fetchConfigTienda, fetchTickets } from "@/lib/supabase/public";
import { normalizarPrecios } from "@/lib/tickets";
import { empacarCatalogo } from "@/lib/catalogo-compacto";
import { MapaEventos } from "@/components/tienda/MapaEventos";
import { requireAccesoTienda } from "@/lib/tienda-guard";
import { panelDe } from "@/lib/ruteo";

// Mapa mundial del catálogo: zona logueada, mismo gating que /entradas y
// /buscar (staff o cliente aprobado).
export const dynamic = "force-dynamic";

export default async function MapaPage() {
  const rol = await requireAccesoTienda();

  let rows: Awaited<ReturnType<typeof fetchTickets>> = [];
  let cfg: Awaited<ReturnType<typeof fetchConfigTienda>> = {
    eurUsd: 1.08,
    arsPorUsd: null,
    portalActivo: true,
  };
  try {
    [rows, cfg] = await Promise.all([fetchTickets(), fetchConfigTienda()]);
  } catch {
    return <div className="splash err">We could not load the listings.</div>;
  }
  // Interruptor del panel: con Passion apagado quedan solo las propias.
  if (!cfg.portalActivo) rows = rows.filter((t) => t.source !== "portal");
  return <MapaEventos catalogo={empacarCatalogo(normalizarPrecios(rows, cfg))} panel={panelDe(rol)} />;
}
