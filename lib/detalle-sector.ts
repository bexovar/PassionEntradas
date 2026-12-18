// Detalle de un sector de una entrada propia (TKT-38): qué incluye y fotos de
// cómo se ve desde ahí. Lo carga el admin en el panel y la tienda lo muestra
// plegado dentro del sector. El plano sigue siendo uno por evento (imagen_url).
//
// Lo valida la API (alta y edición) y lo usa el form para avisar antes de
// mandar. La base además tiene sus checks (migración 0066), por si algo entra
// por otro lado.

import { mapaPropioValido } from "@/lib/tickets";

/** Breve: dos o tres líneas en la tarjeta. */
export const MAX_INCLUYE = 300;
/** "Un par de fotos": hasta 3 por sector, además del plano del evento. */
export const MAX_FOTOS = 3;

export type DetalleSector = { incluye: string | null; fotos: string[] };

/**
 * Normaliza y valida lo que llega del form o de la API. Vacío = sin detalle.
 * Las fotos tienen que ser imágenes subidas por el panel (mismo bucket y misma
 * regla que el plano): una URL cualquiera de afuera no entra.
 */
export function parseDetalleSector(
  incluyeRaw: unknown,
  fotosRaw: unknown,
  demo = false,
  donde = ""
): ({ ok: true } & DetalleSector) | { ok: false; error: string } {
  const incluye = incluyeRaw == null ? "" : String(incluyeRaw).trim();
  if (incluye.length > MAX_INCLUYE) {
    return { ok: false, error: `El detalle de qué incluye tiene hasta ${MAX_INCLUYE} caracteres${donde}` };
  }

  if (fotosRaw != null && !Array.isArray(fotosRaw)) {
    return { ok: false, error: `Fotos inválidas${donde}` };
  }
  const fotos: string[] = [];
  for (const f of (fotosRaw as unknown[] | null) ?? []) {
    const url = typeof f === "string" ? mapaPropioValido(f, demo) : null;
    if (!url) return { ok: false, error: `Las fotos tienen que subirse desde el panel${donde}` };
    // La misma foto dos veces no suma nada.
    if (!fotos.includes(url)) fotos.push(url);
  }
  if (fotos.length > MAX_FOTOS) {
    return { ok: false, error: `Hasta ${MAX_FOTOS} fotos por sector${donde}` };
  }

  return { ok: true, incluye: incluye || null, fotos };
}

/**
 * Las fotos de un sector tal como llegan a la tienda. El catálogo manda null
 * cuando no hay (ver catalogo_tienda en 0066), y una fila vieja puede no traer
 * el campo.
 */
export function fotosDe(t: { fotos?: string[] | null }): string[] {
  return Array.isArray(t.fotos) ? t.fotos.filter((f) => typeof f === "string" && f) : [];
}

/**
 * "Qué incluye" partido en ítems: una línea = un ítem (la tienda los muestra
 * como viñetas si hay más de uno). Se ignoran las líneas vacías y la viñeta
 * que el admin haya escrito a mano ("- ", "• ", "* "), para no duplicarla.
 */
export function itemsIncluye(texto: string | null | undefined): string[] {
  return String(texto ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-•*·–]\s+)?/, "").trim())
    .filter(Boolean);
}

/** Los ítems en una sola línea, para la fila plegada. */
export function resumenIncluye(texto: string | null | undefined): string {
  return itemsIncluye(texto).join(" · ");
}

/** ¿El sector tiene algo para desplegar en la tienda? */
export function tieneDetalle(t: { incluye?: string | null; fotos?: string[] | null }): boolean {
  return !!t.incluye?.trim() || fotosDe(t).length > 0;
}
