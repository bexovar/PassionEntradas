import { expect, it } from "vitest";
import { cambioDeCatalogo, type EntradaActual } from "./vigencia-carrito";
const t: EntradaActual = { evento: "X", stock: 2, source: "portal", estado: "on_request", disponible: false, precio_final: 20, fecha: null, categoria: null };

it("no confirma como pedido lo que ahora es solo consulta", () => {
  expect(cambioDeCatalogo(t, "pedido")).toBeTruthy();
  expect(cambioDeCatalogo(t, "consulta")).toBeNull();
  expect(cambioDeCatalogo({ ...t, estado: "book", disponible: true }, "pedido")).toBeNull();
  expect(cambioDeCatalogo({ ...t, fecha: "2026-01-01" }, "consulta", "2026-01-02")).toBeTruthy();
});
