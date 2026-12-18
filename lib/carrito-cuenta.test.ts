import { expect, it } from "vitest";
import { claveCarrito, leerCarrito } from "./carrito-cuenta";

it("no restaura artículos de la cuenta anterior ni de una sesión anónima", () => {
  const storage = { getItem: (key: string) => key === "tm_cart:A" || key === "tm_cart" ? '["A"]' : null };
  expect(leerCarrito(storage, claveCarrito("A"))).toEqual(["A"]);
  expect(leerCarrito(storage, claveCarrito(null))).toEqual([]);
  expect(leerCarrito(storage, claveCarrito("B"))).toEqual([]);
});
