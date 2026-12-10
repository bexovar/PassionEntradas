import { beforeEach, describe, expect, it } from "vitest";
import { disponiblesDesdeTotal, errorTotalMenorAVendidas, stockTotal, vendidasPorTicket } from "./stock";
import {
  mockAjustarStockTotal,
  mockApplyAction,
  mockCreateOp,
  mockListManual,
  mockVendidasManual,
} from "./mock-db";

// TKT-33: Editar carga el stock TOTAL de una entrada propia; lo disponible es
// el total menos lo vendido (lo que tienen tomado los pedidos confirmados).

describe("vendidasPorTicket", () => {
  it("suma lo tomado por entrada; un pedido cancelado (vacío) no cuenta", () => {
    const v = vendidasPorTicket([
      { stock_descontado: [{ ticket_id: "manual::a", cantidad: 2, pedido: 2 }] },
      {
        stock_descontado: [
          { ticket_id: "manual::a", cantidad: 1, pedido: 1 },
          { ticket_id: "manual::b", cantidad: 3, pedido: 3 },
        ],
      },
      { stock_descontado: [] },
      { stock_descontado: null },
      {},
    ]);
    expect(v.get("manual::a")).toBe(3);
    expect(v.get("manual::b")).toBe(3);
    expect(v.has("manual::c")).toBe(false);
  });

  it("en una sobreventa cuenta lo que se tomó, no lo pedido", () => {
    const v = vendidasPorTicket([{ stock_descontado: [{ ticket_id: "manual::a", cantidad: 1, pedido: 4 }] }]);
    expect(v.get("manual::a")).toBe(1);
  });
});

describe("stockTotal y disponiblesDesdeTotal", () => {
  it("el total es disponibles + vendidas", () => {
    expect(stockTotal(14, 2)).toBe(16);
    expect(stockTotal(0, 5)).toBe(5);
    expect(stockTotal(null, undefined)).toBe(0);
  });

  it("lo disponible es el total menos lo vendido", () => {
    expect(disponiblesDesdeTotal(16, 2)).toEqual({ ok: true, stock: 14 });
    expect(disponiblesDesdeTotal(10, 0)).toEqual({ ok: true, stock: 10 });
  });

  it("el total puede igualar lo vendido (queda agotada), no bajar de ahí", () => {
    expect(disponiblesDesdeTotal(2, 2)).toEqual({ ok: true, stock: 0 });
    expect(disponiblesDesdeTotal(1, 2)).toEqual({ ok: false, error: errorTotalMenorAVendidas(2) });
    expect(errorTotalMenorAVendidas(1)).toContain("1 vendida)");
    expect(errorTotalMenorAVendidas(3)).toContain("3 vendidas)");
  });

  it("rechaza totales que no son enteros positivos", () => {
    expect(disponiblesDesdeTotal(-1, 0).ok).toBe(false);
    expect(disponiblesDesdeTotal(2.5, 0).ok).toBe(false);
    expect(disponiblesDesdeTotal(Number.NaN, 0).ok).toBe(false);
  });
});

describe("ajuste por total con ventas en el medio (demo)", () => {
  const CLIENTE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const BOCA = "manual::demo-ars";
  const stock = () => mockListManual().find((t) => t.id === BOCA)!.stock ?? 0;
  const vendidas = () => mockVendidasManual().get(BOCA) ?? 0;
  const pedido = (cantidad: number) =>
    mockCreateOp({
      evento: "Boca vs Vasco da Gama",
      comprador_alias: "Demo",
      vendedor_alias: null,
      monto: 1000 * cantidad,
      fee: 0,
      ticket_id: BOCA,
      fecha_evento: null,
      notas: null,
      cuenta_debitar: null,
      tipo: "pedido",
      cliente_id: CLIENTE,
      cliente_email: "demo@passion.local",
      cantidad,
      moneda: "ARS",
      items: [
        { ticket_id: BOCA, evento: "Boca vs Vasco da Gama", sector: "Platea Baja", fecha_evento: null, cantidad, precio_unitario: 1000 },
      ],
    });

  beforeEach(() => {
    process.env.MOCK_DATA = "1";
    (globalThis as { __passionMockDb?: unknown }).__passionMockDb = undefined;
  });

  it("cargar 16 de total, vender 2 y guardar el form viejo con 16: quedan 14, no 16", () => {
    expect(mockAjustarStockTotal(BOCA, 16 + vendidas())).toMatchObject({ ok: true });
    const base = vendidas();
    // El admin abre Editar: el form muestra el total.
    const totalDelForm = stockTotal(stock(), vendidas());
    // Mientras tanto se confirma un pedido de 2.
    const op = pedido(2);
    mockApplyAction(op.id, { action: "confirmar" });
    expect(vendidas()).toBe(base + 2);
    // Guarda sin tocar el número: antes esto devolvía las 2 a la tienda.
    const r = mockAjustarStockTotal(BOCA, totalDelForm);
    expect(r).toMatchObject({ ok: true, vendidas: base + 2 });
    expect(stock()).toBe(totalDelForm - base - 2);
  });

  it("no deja bajar el total por debajo de lo vendido, y no toca nada", () => {
    const op = pedido(3);
    mockApplyAction(op.id, { action: "confirmar" });
    const v = vendidas();
    const antes = stock();
    const r = mockAjustarStockTotal(BOCA, v - 1);
    expect(r).toEqual({ ok: false, error: errorTotalMenorAVendidas(v), vendidas: v });
    expect(stock()).toBe(antes);
    // Igual a lo vendido: agotada.
    expect(mockAjustarStockTotal(BOCA, v)).toMatchObject({ ok: true, stock: 0 });
    expect(mockListManual().find((t) => t.id === BOCA)!.disponible).toBe(false);
  });

  it("cancelar un pedido devuelve sus entradas y el total sigue igual", () => {
    const op = pedido(2);
    mockApplyAction(op.id, { action: "confirmar" });
    const total = stockTotal(stock(), vendidas());
    mockApplyAction(op.id, { action: "cancelar" });
    expect(stockTotal(stock(), vendidas())).toBe(total);
  });

  it("una entrada que no existe: null", () => {
    expect(mockAjustarStockTotal("manual::no-existe", 5)).toBeNull();
  });
});
