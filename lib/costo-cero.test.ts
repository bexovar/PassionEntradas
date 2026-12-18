import { expect, it } from "vitest";
import { reconciliarItem, type ItemPedido, type TicketRef } from "./pedidos";

it.each([[0, 200], [null, 0], [40, 120]] as const)("calcula la comisión para costo %s", (costo, esperado) => {
  const item: ItemPedido = { tipo: "pedido", evento: "X", sector: null, ticket_id: "A", monto: 0, cantidad: 2, fecha_evento: null };
  const ticket: TicketRef = { evento: "X", categoria: null, stock: 2, fecha: null, source: "manual", precio_final: 100, precio_costo: costo };
  expect(reconciliarItem(item, ticket, 1)).toMatchObject({ monto: 200, comision: esperado });
});
