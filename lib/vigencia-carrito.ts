import { comprable, eventoPasado, type TicketEstado } from "./tickets";
import type { TicketRef } from "./pedidos";

export type EntradaActual = TicketRef & { estado: TicketEstado; disponible: boolean };

export function cambioDeCatalogo(t: EntradaActual, tipo: string, hoy?: string): string | null {
  if (eventoPasado(t.fecha, hoy)) return "El evento ya pasó. Quitalo del carrito.";
  // Las faltas de stock y de precio se siguen resolviendo con partirPorStock.
  if (tipo === "pedido" && (t.stock == null || t.stock > 0) && Number(t.precio_final) > 0 &&
      (!t.disponible || !comprable(t))) {
    return "Cambió la disponibilidad. Quitá la entrada y volvé a consultar el catálogo.";
  }
  return null;
}
