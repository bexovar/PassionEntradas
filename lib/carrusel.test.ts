import { describe, expect, it } from "vitest";
import {
  categoriasDelCatalogo,
  estadoTarjeta,
  fotoCarruselValida,
  linkCategoria,
  MAX_CARRUSEL,
  reordenar,
  tarjetasVisibles,
  validarTarjeta,
  type TarjetaCarrusel,
} from "./carrusel";

// La home es pública: estos tests fijan qué tarjeta entra al carrusel y que lo
// que viaja al navegador no lleva nada de precio, stock ni disponibilidad.
// Desde TKT-27 cada tarjeta es una categoría fija: no vence.

const HOY = "2026-10-31";
const FOTO = "https://abc.supabase.co/storage/v1/object/public/carrusel/x.webp";

function tarjeta(id: string, extra: Partial<TarjetaCarrusel> = {}): TarjetaCarrusel {
  return { id, nombre: null, categoria: `Cat ${id}`, mes: null, imagen_url: FOTO, orden: 0, ...extra };
}

describe("tarjetasVisibles", () => {
  it("van en el orden del panel", () => {
    const r = tarjetasVisibles([tarjeta("b", { orden: 1 }), tarjeta("a", { orden: 0 }), tarjeta("c", { orden: 2 })]);
    expect(r.map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("sin foto no hay tarjeta (nada de placeholders)", () => {
    const r = tarjetasVisibles([tarjeta("a", { imagen_url: null }), tarjeta("b")]);
    expect(r.map((t) => t.id)).toEqual(["b"]);
  });

  it("una foto que no es de nuestro bucket tampoco cuenta", () => {
    expect(tarjetasVisibles([tarjeta("a", { imagen_url: "https://otro.com/x.jpg" })])).toEqual([]);
  });

  it("no vencen: una tarjeta vieja con un mes que ya pasó se sigue mostrando, por su categoría", () => {
    const vieja = tarjeta("vieja", { nombre: "ADIOS APACHE", categoria: "Fútbol", mes: "2026-01-01" });
    const [t] = tarjetasVisibles([vieja]);
    expect(t).toMatchObject({ id: "vieja", categoria: "Fútbol", nombre: null, mes: null });
  });

  it("como mucho 8", () => {
    const muchas = Array.from({ length: 11 }, (_, i) => tarjeta(`t${i}`, { orden: i }));
    expect(tarjetasVisibles(muchas)).toHaveLength(MAX_CARRUSEL);
  });

  it("lo que viaja es solo lo que muestra la tarjeta", () => {
    const [t] = tarjetasVisibles([tarjeta("a", { nombre: "Viejo", mes: "2026-12-01" })]);
    expect(Object.keys(t).sort()).toEqual(["categoria", "id", "imagen_url", "mes", "nombre", "orden"]);
    expect(t.nombre).toBeNull();
    expect(t.mes).toBeNull();
    expect(JSON.stringify(t)).not.toMatch(/precio|stock|dispon/i);
  });
});

describe("estadoTarjeta (lo que ve el panel)", () => {
  it("solo depende de la foto", () => {
    expect(estadoTarjeta(tarjeta("a"))).toBe("visible");
    expect(estadoTarjeta(tarjeta("a", { imagen_url: null }))).toBe("sin_foto");
    expect(estadoTarjeta(tarjeta("a", { mes: "2020-01-01" }))).toBe("visible");
  });
});

describe("fotoCarruselValida", () => {
  it("solo nuestro bucket", () => {
    expect(fotoCarruselValida(FOTO)).toBe(FOTO);
    expect(fotoCarruselValida("https://abc.supabase.co/storage/v1/object/public/mapas/x.webp")).toBeNull();
    expect(fotoCarruselValida("javascript:alert(1)")).toBeNull();
    expect(fotoCarruselValida(null)).toBeNull();
  });

  it("en el demo, también las de muestra", () => {
    expect(fotoCarruselValida("/carrusel-demo/f1.svg", true)).toBe("/carrusel-demo/f1.svg");
    expect(fotoCarruselValida("/carrusel-demo/f1.svg")).toBeNull();
    expect(fotoCarruselValida("/carrusel-demo/../secreto", true)).toBeNull();
  });
});

describe("reordenar", () => {
  const lista = [tarjeta("a", { orden: 0 }), tarjeta("b", { orden: 1 }), tarjeta("c", { orden: 2 })];

  it("sube y baja una tarjeta", () => {
    expect(reordenar(lista, "b", -1)).toEqual([
      { id: "b", orden: 0 },
      { id: "a", orden: 1 },
      { id: "c", orden: 2 },
    ]);
    expect(reordenar(lista, "b", 1)?.map((c) => c.id)).toEqual(["a", "c", "b"]);
  });

  it("no se sale de la lista", () => {
    expect(reordenar(lista, "a", -1)).toBeNull();
    expect(reordenar(lista, "c", 1)).toBeNull();
    expect(reordenar(lista, "zz", 1)).toBeNull();
  });
});

describe("validarTarjeta", () => {
  const categorias = ["Champions League", "Fórmula 1", "Mundial 2026"];
  const tarjetas = [
    tarjeta("ucl", { categoria: "Champions League" }),
    tarjeta("vieja", { categoria: "Fútbol" }), // sin eventos hoy
  ];

  it("una del catálogo, escrita como en el catálogo", () => {
    expect(validarTarjeta({ categoria: "  formula   1 " }, { categorias, tarjetas })).toEqual({
      ok: true,
      value: { categoria: "Fórmula 1" },
    });
  });

  it("no acepta una que no está en el catálogo", () => {
    expect(validarTarjeta({ categoria: "Tenis" }, { categorias, tarjetas })).toEqual({
      ok: false,
      error: "Elegí una categoría del catálogo",
    });
    expect(validarTarjeta({ categoria: "  " }, { categorias, tarjetas })).toMatchObject({ ok: false });
    expect(validarTarjeta({}, { categorias, tarjetas })).toMatchObject({ ok: false });
  });

  it("no repite una categoría que ya tiene tarjeta", () => {
    expect(validarTarjeta({ categoria: "champions league" }, { categorias, tarjetas })).toEqual({
      ok: false,
      error: "Ya hay una tarjeta de «Champions League»",
    });
  });

  it("al editar, la propia sigue valiendo aunque se haya quedado sin eventos", () => {
    expect(validarTarjeta({ categoria: "Fútbol" }, { categorias, tarjetas, id: "vieja" })).toEqual({
      ok: true,
      value: { categoria: "Fútbol" },
    });
    // Pero otra tarjeta no puede pasarse a esa.
    expect(validarTarjeta({ categoria: "Fútbol" }, { categorias, tarjetas, id: "ucl" })).toMatchObject({ ok: false });
    // Y la propia se puede cambiar por otra del catálogo.
    expect(validarTarjeta({ categoria: "Mundial 2026" }, { categorias, tarjetas, id: "vieja" })).toMatchObject({
      ok: true,
    });
  });
});

describe("categoriasDelCatalogo (lo que ofrece el panel)", () => {
  const t = (competicion: string | null, source: "portal" | "manual", fecha: string | null = "2026-12-01") => ({
    competicion,
    fecha,
    source,
  });
  const catalogo = [
    t("LaLiga", "portal"),
    t("Liga Profesional", "manual"),
    t("Premier League", "portal", "2026-01-01"), // pasado
    t("liga profesional", "manual"),
    t(null, "manual"),
    t("Abonos", "manual", null), // sin fecha: sigue vigente
  ];

  it("las competiciones vigentes, A-Z, sin repetir", () => {
    expect(categoriasDelCatalogo(catalogo, true, HOY)).toEqual(["Abonos", "LaLiga", "Liga Profesional"]);
  });

  it("con Passion apagado, solo lo propio (lo mismo que ve la tienda)", () => {
    expect(categoriasDelCatalogo(catalogo, false, HOY)).toEqual(["Abonos", "Liga Profesional"]);
  });
});

describe("linkCategoria", () => {
  it("la tienda filtrada por la categoría", () => {
    expect(linkCategoria("Fórmula 1")).toBe("/buscar?cat=F%C3%B3rmula%201");
  });
});
