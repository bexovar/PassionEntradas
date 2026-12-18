import { expect, it } from "vitest";
import { conStockPropio } from "./stock-panel";
import type { TicketFull } from "./tickets";

it("no habilita editar con una lectura incompleta", () => {
  const t = { stock: 8 } as TicketFull;
  expect(conStockPropio(t).vendidas).toBeUndefined();
  expect(conStockPropio(t, { stock: 8, vendidas: 0, sin_cubrir: 0 }).vendidas).toBe(0);
});
