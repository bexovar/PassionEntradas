import { expect, it } from "vitest";
import { normalizarPrecios } from "./tickets";
import { precioVenta } from "./pedidos";

it("no multiplica por EUR/USD una fila del portal en pesos", () => {
  const t = { evento: "Test", source: "portal" as const, precio_final: 120000, moneda_final: "ARS", stock: 1, fecha: null, categoria: null };
  expect(normalizarPrecios([t], { eurUsd: 1.08 })[0].precio_final).toBeNull();
  expect(precioVenta(t, 1.08)).toBeNull();
});
