import { describe, expect, it } from "vitest";
import {
  categoriasDelCatalogo,
  estadoTarjeta,
  fotoCarruselValida,
  gruposDeTienda,
  linkCategoria,
  MAX_CARRUSEL,
  MAX_COMPETICIONES,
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
  return { id, nombre: null, categoria: `Cat ${id}`, competiciones: [], mes: null, imagen_url: FOTO, orden: 0, ...extra };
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
    expect(Object.keys(t).sort()).toEqual(["categoria", "competiciones", "id", "imagen_url", "mes", "nombre", "orden"]);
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
      value: { categoria: "Fórmula 1", competiciones: [] },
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
      error: "Ya hay una tarjeta «Champions League»",
    });
  });

  it("al editar, la propia sigue valiendo aunque se haya quedado sin eventos", () => {
    expect(validarTarjeta({ categoria: "Fútbol" }, { categorias, tarjetas, id: "vieja" })).toEqual({
      ok: true,
      value: { categoria: "Fútbol", competiciones: [] },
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

describe("validarTarjeta: grupos (varias categorías juntas)", () => {
  const categorias = ["Champions League", "LaLiga", "Liga Profesional Argentina", "Premier League", "F1"];
  const tarjetas = [
    tarjeta("ucl", { categoria: "Champions League" }),
    tarjeta("futbol", { categoria: "Fútbol", competiciones: ["Copa Vieja", "LaLiga"] }),
  ];

  it("nombre libre y categorías del catálogo, escritas como en el catálogo, A-Z y sin repetir", () => {
    expect(
      validarTarjeta(
        { categoria: "  Fútbol   europeo ", competiciones: ["premier league", "LaLiga", "laliga", "champions league"] },
        { categorias, tarjetas }
      )
    ).toEqual({
      ok: true,
      value: { categoria: "Fútbol europeo", competiciones: ["Champions League", "LaLiga", "Premier League"] },
    });
  });

  it("una categoría que ya tiene su tarjeta individual también puede ir en un grupo", () => {
    expect(
      validarTarjeta({ categoria: "Copas", competiciones: ["Champions League"] }, { categorias, tarjetas })
    ).toMatchObject({ ok: true });
  });

  it("no acepta categorías que no están en el catálogo", () => {
    expect(
      validarTarjeta({ categoria: "Deportes", competiciones: ["LaLiga", "Tenis"] }, { categorias, tarjetas })
    ).toEqual({ ok: false, error: "«Tenis» no es una categoría del catálogo" });
  });

  it("pide nombre y no repite el de otra tarjeta", () => {
    expect(validarTarjeta({ categoria: " ", competiciones: ["LaLiga"] }, { categorias, tarjetas })).toEqual({
      ok: false,
      error: "Ponele un nombre al grupo",
    });
    expect(
      validarTarjeta({ categoria: "champions league", competiciones: ["LaLiga"] }, { categorias, tarjetas })
    ).toMatchObject({ ok: false, error: "Ya hay una tarjeta «Champions League»" });
  });

  it("al editar, las categorías que el grupo ya tenía siguen valiendo aunque no tengan eventos", () => {
    const r = validarTarjeta(
      { categoria: "Fútbol", competiciones: ["Copa Vieja", "LaLiga", "Liga Profesional Argentina"] },
      { categorias, tarjetas, id: "futbol" }
    );
    expect(r).toEqual({
      ok: true,
      value: { categoria: "Fútbol", competiciones: ["Copa Vieja", "LaLiga", "Liga Profesional Argentina"] },
    });
    // Otra tarjeta no hereda la que ya no está en el catálogo.
    expect(
      validarTarjeta({ categoria: "Otra", competiciones: ["Copa Vieja"] }, { categorias, tarjetas })
    ).toMatchObject({ ok: false });
  });

  it("un grupo se puede volver individual y al revés", () => {
    expect(validarTarjeta({ categoria: "F1", competiciones: [] }, { categorias, tarjetas, id: "futbol" })).toEqual({
      ok: true,
      value: { categoria: "F1", competiciones: [] },
    });
    // Individual con un nombre que no es del catálogo: no (eso es un grupo).
    expect(validarTarjeta({ categoria: "Fútbol", competiciones: [] }, { categorias, tarjetas, id: "futbol" })).toEqual({
      ok: false,
      error: "Elegí una categoría del catálogo",
    });
  });

  it("tope de categorías y pedidos mal formados", () => {
    const muchas = Array.from({ length: MAX_COMPETICIONES + 1 }, (_, i) => `C${i}`);
    expect(
      validarTarjeta({ categoria: "Todo", competiciones: muchas }, { categorias: muchas, tarjetas })
    ).toMatchObject({ ok: false });
    expect(validarTarjeta({ categoria: "X", competiciones: "LaLiga" }, { categorias, tarjetas })).toMatchObject({
      ok: false,
    });
    expect(validarTarjeta({ categoria: "X", competiciones: [3] }, { categorias, tarjetas })).toMatchObject({ ok: false });
  });
});

describe("linkCategoria", () => {
  it("individual: la tienda filtrada por la categoría", () => {
    expect(linkCategoria(tarjeta("f1", { categoria: "Fórmula 1" }))).toBe("/buscar?cat=F%C3%B3rmula%201");
  });

  it("grupo: por el id de la tarjeta, así sobrevive a que se edite", () => {
    expect(linkCategoria(tarjeta("abc-1", { categoria: "Fútbol", competiciones: ["LaLiga"] }))).toBe(
      "/buscar?grupo=abc-1"
    );
  });
});

describe("gruposDeTienda", () => {
  it("solo los grupos, con su nombre y sus categorías", () => {
    const r = gruposDeTienda([
      tarjeta("a", { categoria: "F1" }),
      tarjeta("b", { categoria: "Fútbol", competiciones: ["LaLiga", "Premier League"] }),
    ]);
    expect(r).toEqual([{ id: "b", nombre: "Fútbol", competiciones: ["LaLiga", "Premier League"] }]);
  });

  it("las tarjetas que viajan a la home llevan sus categorías (sin nada de precio ni stock)", () => {
    const [t] = tarjetasVisibles([tarjeta("b", { categoria: "Fútbol", competiciones: ["LaLiga"] })]);
    expect(t.competiciones).toEqual(["LaLiga"]);
  });
});
