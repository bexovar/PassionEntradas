import { beforeEach, describe, expect, it } from "vitest";
import {
  disponiblesDesdeTotal,
  errorBorrarConPedidos,
  errorTotalMenorAVendidas,
  faltantesDeEntrada,
  pedidosAbiertosDeEntrada,
  planDeAjuste,
  sinCubrirPorTicket,
  stockTotal,
  vendidasPorTicket,
  type OpConStock,
} from "./stock";
import {
  mockApplyAction,
  mockBorrarEntradaPropia,
  mockCreateOp,
  mockEditarEntradaPropia,
  mockListManual,
  mockListOps,
  mockStockPropio,
  mockUpdateManual,
} from "./mock-db";

// Guardar solo el stock (el resto de la edición no cambia).
const mockAjustarStockTotal = (id: string, total: number) => {
  const r = mockEditarEntradaPropia(id, total, {});
  if (!r || !r.ok) return r;
  return { ok: true as const, ...r.ajuste };
};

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
  const vendidas = () => mockStockPropio().get(BOCA)?.vendidas ?? 0;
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
    expect(r).toEqual({ ok: false, error: errorTotalMenorAVendidas(v) });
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

  it("guarda datos y stock juntos: si el total no alcanza no cambia ni el precio", () => {
    const op = pedido(3);
    mockApplyAction(op.id, { action: "confirmar" });
    const fila = () => mockListManual().find((t) => t.id === BOCA)!;
    const precio = fila().precio_final;
    const r = mockEditarEntradaPropia(BOCA, vendidas() - 1, { precio_final: 999999 });
    expect(r).toMatchObject({ ok: false });
    expect(fila().precio_final).toBe(precio);
    const ok = mockEditarEntradaPropia(BOCA, vendidas() + 5, { precio_final: 999999 });
    expect(ok).toMatchObject({ ok: true, ajuste: { stock: 5 } });
    expect(fila().precio_final).toBe(999999);
  });

  it("sobreventa: subir el total cubre primero lo que le falta al pedido", () => {
    // Quedan 2 en la tienda y entra un pedido de 5: toma 2, le faltan 3.
    mockUpdateManual(BOCA, { stock: 2 });
    const op = pedido(5);
    mockApplyAction(op.id, { action: "confirmar" });
    expect(stock()).toBe(0);
    expect(mockStockPropio().get(BOCA)?.sin_cubrir).toBe(3);
    const v = vendidas();
    // Llegan 4 entradas más: total = vendidas + 4. Tres van al pedido, una a la tienda.
    const r = mockEditarEntradaPropia(BOCA, v + 4, {});
    expect(r).toMatchObject({
      ok: true,
      ajuste: { stock: 1, vendidas: v + 3, sin_cubrir: 0, cubiertas: [{ op: op.id, cantidad: 3 }] },
    });
    expect(stock()).toBe(1);
    expect(mockStockPropio().get(BOCA)?.sin_cubrir).toBe(0);
    // Cancelar el pedido ahora devuelve las 5, y el total no cambia.
    const total = stockTotal(stock(), vendidas());
    mockApplyAction(op.id, { action: "cancelar" });
    expect(stock()).toBe(6);
    expect(stockTotal(stock(), vendidas())).toBe(total);
  });

  it("sobreventa: si el total nuevo no alcanza, cubre lo que puede y no deja nada en la tienda", () => {
    mockUpdateManual(BOCA, { stock: 0 });
    const op = pedido(4);
    mockApplyAction(op.id, { action: "confirmar" });
    const v = vendidas();
    const r = mockEditarEntradaPropia(BOCA, v + 1, {});
    expect(r).toMatchObject({ ok: true, ajuste: { stock: 0, sin_cubrir: 3, cubiertas: [{ op: op.id, cantidad: 1 }] } });
  });

  it("no deja borrar una entrada que tiene un pedido abierto; cancelado, sí", () => {
    const op = pedido(1);
    mockApplyAction(op.id, { action: "confirmar" });
    const r = mockBorrarEntradaPropia(BOCA);
    expect(r).toMatchObject({ ok: false });
    expect(mockListManual().some((t) => t.id === BOCA)).toBe(true);
    for (const o of mockListOps()) {
      if (o.status !== "cancelada" && !o.cerrada_at) mockApplyAction(o.id, { action: "cancelar" });
    }
    expect(mockBorrarEntradaPropia(BOCA)).toMatchObject({ ok: true });
    expect(mockListManual().some((t) => t.id === BOCA)).toBe(false);
  });

  it("borrar una que no existe: null", () => {
    expect(mockBorrarEntradaPropia("manual::no-existe")).toBeNull();
  });
});

describe("planDeAjuste y faltantes (sobreventa)", () => {
  const op = (id: string, l: { cantidad: number; pedido: number }, extra: Partial<OpConStock> = {}): OpConStock => ({
    id,
    code: id.toUpperCase(),
    status: "confirmada",
    created_at: `2026-12-0${id.length}T00:00:00Z`,
    stock_descontado: [{ ticket_id: "manual::a", ...l }],
    ...extra,
  });

  it("cubre del pedido más viejo al más nuevo", () => {
    const ops = [
      op("b", { cantidad: 0, pedido: 2 }, { confirmada_at: "2026-12-05T00:00:00Z" }),
      op("a", { cantidad: 1, pedido: 3 }, { confirmada_at: "2026-12-01T00:00:00Z" }),
    ];
    const f = faltantesDeEntrada(ops, "manual::a");
    expect(f.map((x) => [x.op.id, x.falta])).toEqual([["a", 2], ["b", 2]]);
    const plan = planDeAjuste(1 + 3, 1, f);
    expect(plan).toEqual({ ok: true, stock: 0, cubrir: [{ id: "a", cantidad: 2 }, { id: "b", cantidad: 1 }], cubiertas: 3, sinCubrir: 1 });
  });

  it("los pedidos cancelados, entregados o en reembolso no cuentan como faltantes", () => {
    const ops = [
      op("c", { cantidad: 0, pedido: 2 }, { status: "cancelada" }),
      op("e", { cantidad: 0, pedido: 2 }, { cerrada_at: "2026-12-01" }),
      op("r", { cantidad: 0, pedido: 2 }, { reembolso_at: "2026-12-01" }),
    ];
    expect(faltantesDeEntrada(ops, "manual::a")).toEqual([]);
    expect(sinCubrirPorTicket(ops).size).toBe(0);
    expect(planDeAjuste(5, 0, [])).toMatchObject({ ok: true, stock: 5, cubiertas: 0 });
  });

  it("sin faltantes es lo mismo que disponiblesDesdeTotal", () => {
    expect(planDeAjuste(10, 4, [])).toEqual({ ok: true, stock: 6, cubrir: [], cubiertas: 0, sinCubrir: 0 });
    expect(planDeAjuste(3, 4, [])).toEqual({ ok: false, error: errorTotalMenorAVendidas(4) });
  });

  it("pedidos abiertos de una entrada: también los que no alcanzaron a tomar nada", () => {
    const ops = [op("x", { cantidad: 0, pedido: 2 }), op("y", { cantidad: 1, pedido: 1 }, { status: "cancelada" })];
    expect(pedidosAbiertosDeEntrada(ops, "manual::a").map((o) => o.id)).toEqual(["x"]);
    expect(errorBorrarConPedidos([{ code: "X" }])).toContain("un pedido abierto");
    expect(errorBorrarConPedidos([{ code: "X" }, { code: "Y" }])).toContain("2 pedidos abiertos con esta entrada (X, Y)");
  });
});
