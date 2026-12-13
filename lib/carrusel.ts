// Carrusel de la home (/), TKT-12 y TKT-27. Curado a mano desde el panel: no
// sale del inventario. Cada tarjeta es una categoría fija del catálogo
// (Champions League, Fórmula 1, Mundial...) con una foto y un orden. No
// vence: se queda hasta que alguien la saque, aunque su categoría se quede
// sin eventos. Sin foto no se muestra.
//
// La home es pública y la tienda es privada: de acá NUNCA sale un precio, un
// stock ni una disponibilidad. La tarjeta no tiene dónde guardarlos.

import { hoyArgentina, imagenSegura } from "@/lib/tickets";
import { plano } from "@/lib/combo";
import { compararAZ } from "@/lib/orden";

export type TarjetaCarrusel = {
  id: string;
  // Solo las tarjetas de antes de TKT-27 (eventos puntuales); las nuevas, null.
  // La home ya no lo muestra: la tarjeta es la categoría.
  nombre: string | null;
  categoria: string;
  // Idem: el mes de las tarjetas viejas. Ya no vence nada.
  mes: string | null;
  // null = todavía sin foto (no se muestra en la home).
  imagen_url: string | null;
  orden: number;
};

// La home muestra entre 6 y 8. El panel deja cargar hasta MAX_CARRUSEL y
// avisa cuando hay menos de MIN_CARRUSEL listas para mostrarse.
export const MAX_CARRUSEL = 8;
export const MIN_CARRUSEL = 6;

const porOrden = (a: TarjetaCarrusel, b: TarjetaCarrusel) => a.orden - b.orden || a.id.localeCompare(b.id);

export type EstadoTarjeta = "visible" | "sin_foto";

/** Por qué una tarjeta se ve o no en la home (lo que muestra el panel). */
export function estadoTarjeta(t: TarjetaCarrusel, demo = false): EstadoTarjeta {
  return fotoCarruselValida(t.imagen_url, demo) ? "visible" : "sin_foto";
}

/**
 * Lo que llega a la home: en orden, con foto, hasta 8. Solo lo que muestra
 * la tarjeta: la categoría y la foto (nada de nombre ni mes de las viejas).
 */
export function tarjetasVisibles(tarjetas: TarjetaCarrusel[], demo = false): TarjetaCarrusel[] {
  return [...tarjetas]
    .sort(porOrden)
    .filter((t) => estadoTarjeta(t, demo) === "visible")
    .slice(0, MAX_CARRUSEL)
    .map((t) => ({
      id: t.id,
      nombre: null,
      categoria: t.categoria,
      mes: null,
      imagen_url: fotoCarruselValida(t.imagen_url, demo),
      orden: t.orden,
    }));
}

// Foto del carrusel: solo las subidas por el panel a nuestro bucket `carrusel`.
// En el demo también las de muestra (data URL o /carrusel-demo/ en public).
export function fotoCarruselValida(url: string | null | undefined, demo = false): string | null {
  if (demo && typeof url === "string" && /^\/carrusel-demo\/[\w.-]+$/.test(url)) return url;
  const s = imagenSegura(url);
  if (!s) return null;
  if (demo && s.startsWith("data:image/")) return s;
  return /^https:\/\/[a-z0-9-]+\.supabase\.co\/storage\/v1\/object\/public\/carrusel\//i.test(s) ? s : null;
}

// Sube (-1) o baja (+1) una tarjeta. Devuelve el orden nuevo de todas, o null
// si no se mueve.
export function reordenar(tarjetas: TarjetaCarrusel[], id: string, dir: 1 | -1): { id: string; orden: number }[] | null {
  const lista = [...tarjetas].sort(porOrden);
  const i = lista.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= lista.length) return null;
  [lista[i], lista[j]] = [lista[j], lista[i]];
  return lista.map((t, orden) => ({ id: t.id, orden }));
}

export const MAX_CATEGORIA = 80;

export type DatosTarjeta = Pick<TarjetaCarrusel, "categoria">;

const normalizado = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Lo que manda el panel: la categoría, que tiene que ser una del catálogo
 * (se guarda escrita como en el catálogo). Al editar, la categoría que la
 * tarjeta ya tenía se acepta aunque se haya quedado sin eventos: la tarjeta
 * no se borra sola. No puede haber dos tarjetas de la misma categoría.
 */
export function validarTarjeta(
  raw: { categoria?: unknown },
  ctx: { categorias: string[]; tarjetas: TarjetaCarrusel[]; id?: string }
): { ok: true; value: DatosTarjeta } | { ok: false; error: string } {
  const escrita = typeof raw.categoria === "string" ? normalizado(raw.categoria) : "";
  if (!escrita) return { ok: false, error: "Elegí una categoría" };
  if (escrita.length > MAX_CATEGORIA) {
    return { ok: false, error: `La categoría tiene más de ${MAX_CATEGORIA} caracteres` };
  }
  const clave = plano(escrita);
  const propia = ctx.id ? ctx.tarjetas.find((t) => t.id === ctx.id) : undefined;
  const delCatalogo = ctx.categorias.find((c) => plano(c) === clave);
  const categoria = delCatalogo ?? (propia && plano(propia.categoria) === clave ? propia.categoria : null);
  if (!categoria) return { ok: false, error: "Elegí una categoría del catálogo" };
  const repetida = ctx.tarjetas.find((t) => t.id !== ctx.id && plano(t.categoria) === clave);
  if (repetida) return { ok: false, error: `Ya hay una tarjeta de «${repetida.categoria}»` };
  return { ok: true, value: { categoria } };
}

/**
 * Las categorías que ofrece el panel: las competiciones con eventos vigentes
 * (A-Z, sin repetir "Formula 1" / "Fórmula 1"). Con Passion apagado, solo lo
 * propio: lo mismo que ve la tienda.
 */
export function categoriasDelCatalogo(
  catalogo: { competicion: string | null; fecha: string | null; source: string }[],
  portalActivo: boolean,
  hoy = hoyArgentina()
): string[] {
  const visibles = portalActivo ? catalogo : catalogo.filter((t) => t.source !== "portal");
  // Por competición, la primera forma en que aparece en el catálogo.
  const competiciones = new Map<string, string>();
  for (const t of visibles) {
    const c = normalizado(t.competicion ?? "");
    if (!c || (t.fecha && t.fecha.slice(0, 10) < hoy)) continue;
    if (!competiciones.has(plano(c))) competiciones.set(plano(c), c);
  }
  return Array.from(competiciones.values()).sort(compararAZ);
}

/** Link de la tarjeta: la tienda filtrada por su categoría. */
export function linkCategoria(categoria: string): string {
  return `/buscar?cat=${encodeURIComponent(categoria)}`;
}
