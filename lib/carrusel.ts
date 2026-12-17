// Carrusel de la home (/), TKT-12 y TKT-27. Curado a mano desde el panel: no
// sale del inventario. Cada tarjeta es una categoría fija del catálogo
// (Champions League, Fórmula 1, Mundial...) con una foto y un orden. No
// vence: se queda hasta que alguien la saque, aunque su categoría se quede
// sin eventos. Sin foto no se muestra.
//
// Una tarjeta puede ser:
// - individual: una competición del catálogo (competiciones vacío). Lleva a
//   la tienda filtrada por esa competición.
// - grupo: un nombre libre ("Fútbol") que junta varias competiciones del
//   catálogo. Lleva a la tienda con todos los eventos de esas competiciones.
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
  // Lo que dice la tarjeta. Individual: la competición, escrita como en el
  // catálogo. Grupo: el nombre que le puso el equipo.
  categoria: string;
  // Las competiciones que junta un grupo. Vacío = tarjeta individual.
  competiciones: string[];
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
      competiciones: t.competiciones ?? [],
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
// Las competiciones que puede juntar un grupo.
export const MAX_COMPETICIONES = 40;

export type DatosTarjeta = Pick<TarjetaCarrusel, "categoria" | "competiciones">;

export const esGrupo = (t: Pick<TarjetaCarrusel, "competiciones">) => (t.competiciones?.length ?? 0) > 0;

const normalizado = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Lo que manda el panel.
 *
 * Individual (sin competiciones): la categoría tiene que ser una del catálogo
 * y se guarda escrita como en el catálogo.
 *
 * Grupo (con competiciones): la categoría es el nombre que se le pone, libre;
 * cada competición tiene que ser del catálogo. Una competición puede estar en
 * un grupo y también tener su tarjeta individual.
 *
 * Al editar, lo que la tarjeta ya tenía se acepta aunque se haya quedado sin
 * eventos: la tarjeta no se borra sola. Dos tarjetas no pueden llamarse igual.
 */
export function validarTarjeta(
  raw: { categoria?: unknown; competiciones?: unknown },
  ctx: { categorias: string[]; tarjetas: TarjetaCarrusel[]; id?: string }
): { ok: true; value: DatosTarjeta } | { ok: false; error: string } {
  const escrita = typeof raw.categoria === "string" ? normalizado(raw.categoria) : "";
  const propia = ctx.id ? ctx.tarjetas.find((t) => t.id === ctx.id) : undefined;
  if (raw.competiciones != null && !Array.isArray(raw.competiciones)) {
    return { ok: false, error: "Pedido inválido" };
  }
  const pedidas = Array.isArray(raw.competiciones) ? raw.competiciones : [];
  const grupo = pedidas.length > 0;
  if (!escrita) return { ok: false, error: grupo ? "Ponele un nombre al grupo" : "Elegí una categoría" };
  if (escrita.length > MAX_CATEGORIA) {
    return { ok: false, error: `El nombre tiene más de ${MAX_CATEGORIA} caracteres` };
  }
  const clave = plano(escrita);

  let categoria: string;
  const competiciones: string[] = [];
  if (!grupo) {
    const delCatalogo = ctx.categorias.find((c) => plano(c) === clave);
    const suya = propia && !esGrupo(propia) && plano(propia.categoria) === clave ? propia.categoria : null;
    const c = delCatalogo ?? suya;
    if (!c) return { ok: false, error: "Elegí una categoría del catálogo" };
    categoria = c;
  } else {
    categoria = escrita;
    if (pedidas.length > MAX_COMPETICIONES) {
      return { ok: false, error: `Un grupo junta hasta ${MAX_COMPETICIONES} categorías` };
    }
    const vistas = new Set<string>();
    for (const x of pedidas) {
      if (typeof x !== "string") return { ok: false, error: "Pedido inválido" };
      const n = normalizado(x);
      const k = plano(n);
      if (!n || vistas.has(k)) continue;
      const c =
        ctx.categorias.find((y) => plano(y) === k) ??
        propia?.competiciones?.find((y) => plano(y) === k);
      if (!c) return { ok: false, error: `«${n}» no es una categoría del catálogo` };
      vistas.add(k);
      competiciones.push(c);
    }
    if (competiciones.length === 0) return { ok: false, error: "Elegí las categorías del grupo" };
    competiciones.sort(compararAZ);
  }
  const repetida = ctx.tarjetas.find((t) => t.id !== ctx.id && plano(t.categoria) === clave);
  if (repetida) return { ok: false, error: `Ya hay una tarjeta «${repetida.categoria}»` };
  return { ok: true, value: { categoria, competiciones } };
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

/**
 * Link de la tarjeta. Individual: la tienda filtrada por su categoría. Grupo:
 * por el id de la tarjeta, así el link sigue andando si se edita el grupo.
 */
export function linkCategoria(t: Pick<TarjetaCarrusel, "id" | "categoria" | "competiciones">): string {
  if (esGrupo(t)) return `/buscar?grupo=${encodeURIComponent(t.id)}`;
  return `/buscar?cat=${encodeURIComponent(t.categoria)}`;
}

/** Lo que la tienda necesita de un grupo para filtrar. */
export type GrupoTienda = { id: string; nombre: string; competiciones: string[] };

export function gruposDeTienda(tarjetas: TarjetaCarrusel[]): GrupoTienda[] {
  return tarjetas.filter(esGrupo).map((t) => ({ id: t.id, nombre: t.categoria, competiciones: t.competiciones }));
}
