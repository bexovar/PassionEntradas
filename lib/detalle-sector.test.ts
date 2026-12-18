import { describe, expect, it } from "vitest";
import {
  fotosDe,
  itemsIncluye,
  MAX_INCLUYE,
  parseDetalleSector,
  resumenIncluye,
  tieneDetalle,
} from "./detalle-sector";

const foto = (n: number) => `https://abcd1234.supabase.co/storage/v1/object/public/mapas/propias/${n}.jpg`;

describe("parseDetalleSector (TKT-38)", () => {
  it("vacío = sin detalle", () => {
    expect(parseDetalleSector(undefined, undefined)).toEqual({ ok: true, incluye: null, fotos: [] });
    expect(parseDetalleSector("   ", [])).toEqual({ ok: true, incluye: null, fotos: [] });
  });

  it("recorta el texto y acepta hasta el límite", () => {
    expect(parseDetalleSector("  Incluye catering  ", null)).toEqual({ ok: true, incluye: "Incluye catering", fotos: [] });
    expect(parseDetalleSector("x".repeat(MAX_INCLUYE), null).ok).toBe(true);
    const largo = parseDetalleSector("x".repeat(MAX_INCLUYE + 1), null, false, " (sector 2)");
    expect(largo.ok).toBe(false);
    if (!largo.ok) expect(largo.error).toMatch(/300 caracteres \(sector 2\)$/);
  });

  it("hasta 3 fotos, solo las subidas por el panel, sin repetidas", () => {
    expect(parseDetalleSector(null, [foto(1), foto(2), foto(3)]).ok).toBe(true);
    expect(parseDetalleSector(null, [foto(1), foto(1)])).toEqual({ ok: true, incluye: null, fotos: [foto(1)] });
    const cuatro = parseDetalleSector(null, [foto(1), foto(2), foto(3), foto(4)]);
    expect(cuatro.ok).toBe(false);
    if (!cuatro.ok) expect(cuatro.error).toMatch(/Hasta 3 fotos/);
    expect(parseDetalleSector(null, ["https://evil.example.com/x.jpg"]).ok).toBe(false);
    expect(parseDetalleSector(null, [42]).ok).toBe(false);
    expect(parseDetalleSector(null, "no-es-lista").ok).toBe(false);
  });

  it("data URL solo en el demo", () => {
    expect(parseDetalleSector(null, ["data:image/png;base64,AAA"], true).ok).toBe(true);
    expect(parseDetalleSector(null, ["data:image/png;base64,AAA"], false).ok).toBe(false);
  });
});

describe("itemsIncluye / resumenIncluye (viñetas)", () => {
  it("una línea por ítem, sin vacías ni espacios de más", () => {
    expect(itemsIncluye("Techada\n\n  Pantalla gigante  \r\nViernes a domingo\n")).toEqual([
      "Techada",
      "Pantalla gigante",
      "Viernes a domingo",
    ]);
  });
  it("una sola línea queda como un ítem", () => {
    expect(itemsIncluye("Asiento numerado techado")).toEqual(["Asiento numerado techado"]);
  });
  it("saca la viñeta escrita a mano, pero no un guion del medio", () => {
    expect(itemsIncluye("- Techada\n• Pantalla\n* Paddock\nVista a la S do Senna - curva 1")).toEqual([
      "Techada",
      "Pantalla",
      "Paddock",
      "Vista a la S do Senna - curva 1",
    ]);
  });
  it("un número negativo o un guion pegado no se toman como viñeta", () => {
    expect(itemsIncluye("-5 °C de noche")).toEqual(["-5 °C de noche"]);
  });
  it("vacío o null", () => {
    expect(itemsIncluye(null)).toEqual([]);
    expect(itemsIncluye(" \n ")).toEqual([]);
  });
  it("resumen en una línea para la fila plegada", () => {
    expect(resumenIncluye("Techada\nPantalla gigante")).toBe("Techada · Pantalla gigante");
    expect(resumenIncluye(null)).toBe("");
  });
});

describe("fotosDe / tieneDetalle", () => {
  it("null, ausente o lista", () => {
    expect(fotosDe({})).toEqual([]);
    expect(fotosDe({ fotos: null })).toEqual([]);
    expect(fotosDe({ fotos: [foto(1)] })).toEqual([foto(1)]);
  });
  it("hay detalle con texto o con fotos", () => {
    expect(tieneDetalle({})).toBe(false);
    expect(tieneDetalle({ incluye: "  " })).toBe(false);
    expect(tieneDetalle({ incluye: "Catering" })).toBe(true);
    expect(tieneDetalle({ fotos: [foto(1)] })).toBe(true);
  });
});
