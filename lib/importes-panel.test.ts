import { describe, expect, it } from "vitest";
import { avisoSinConfirmar, importesPanel } from "@/lib/importes-panel";
import { computeMetrics, metricasDominantes } from "@/lib/metrics";

const AHORA = new Date("2026-11-18T12:00:00Z");
const op = (o: Record<string, unknown> = {}) => ({
  status: "esperando_entrada" as const,
  tipo: "manual" as const,
  confirmada_at: null,
  pago_pedido_at: "2026-11-18T10:00:00Z",
  entrada_recibida_at: null,
  pago_confirmado_at: null,
  pago_proveedor_at: null,
  cerrada_at: null,
  monto: 1000,
  fee: 100,
  moneda: "USD",
  ...o,
});

describe("TKT-22: importes arriba del panel", () => {
  const ops = [
    op(), // esperando pago
    op({ pago_pedido_at: "2026-11-10T10:00:00Z" }), // vencido: sigue por cobrar
    op({ pago_informado_at: "x" }), // avisó que pagó: falta verificarlo
    op({ pago_confirmado_at: "2026-11-17T10:00:00Z" }), // cobrado, debo al proveedor
    op({ pago_confirmado_at: "2026-11-17T10:00:00Z", pago_proveedor_at: "x" }), // ya pagado
    op({ status: "cancelada" }),
    op({ pago_confirmado_at: "2026-11-17T10:00:00Z", reembolso_at: "x" }), // reembolso: no se le debe
    op({ moneda: "ARS", monto: 900000 }), // otra moneda: no se suma
  ];

  it("por cobrar, a pagar al proveedor (monto − comisión) y acumulados", () => {
    const r = importesPanel(ops as any, computeMetrics(ops as any), AHORA);
    expect(r[0]).toMatchObject({
      moneda: "USD",
      porCobrar: 3000,
      porCobrarOps: 3,
      aPagarProveedor: 900,
      aPagarProveedorOps: 1,
      // El reembolsado no es venta (0059): cuentan los dos cobrados.
      ventas: 2000,
      comision: 200,
    });
  });

  it("los pesos van en su propia fila, sin sumarse a los dólares", () => {
    const r = importesPanel(ops as any, computeMetrics(ops as any), AHORA);
    expect(r.map((i) => i.moneda)).toEqual(["USD", "ARS"]);
    expect(r[1]).toEqual({
      moneda: "ARS",
      porCobrar: 900000,
      porCobrarOps: 1,
      aPagarProveedor: 0,
      aPagarProveedorOps: 0,
      comision: 0,
      ventas: 0,
    });
  });

  it("muestra la comisión y las ventas en pesos que vienen de Métricas", () => {
    // Lo que devuelve hoy metricas_operaciones en producción: dos ventas en
    // pesos y una en dólares, todas cobradas. Antes el panel mostraba solo
    // US$ 336 y US$ 936, y los pesos no aparecían.
    const acumulados = metricasDominantes([
      { moneda: "ARS", plata_movida: 2780000, comision_ganada: 744666, entradas_vendidas: 4, en_juego_monto: 0, en_juego_ops: 0 },
      { moneda: "USD", plata_movida: 936, comision_ganada: 336, entradas_vendidas: 2, en_juego_monto: 0, en_juego_ops: 0 },
    ]);
    const r = importesPanel([], acumulados, AHORA);
    expect(r.map((i) => [i.moneda, i.comision, i.ventas])).toEqual([
      ["USD", 336, 936],
      ["ARS", 744666, 2780000],
    ]);
  });

  it("sin ventas en dólares, los pesos encabezan", () => {
    const soloPesos = [op({ moneda: "ARS", monto: 50000, fee: 5000, pago_confirmado_at: "2026-11-17T10:00:00Z" })];
    const r = importesPanel(soloPesos as any, computeMetrics(soloPesos as any), AHORA);
    expect(r).toEqual([
      {
        moneda: "ARS",
        porCobrar: 0,
        porCobrarOps: 0,
        aPagarProveedor: 45000,
        aPagarProveedorOps: 1,
        comision: 5000,
        ventas: 50000,
      },
    ]);
  });

  it("sin ninguna venta queda una fila en cero", () => {
    const r = importesPanel([], computeMetrics([]), AHORA);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ moneda: "USD", porCobrar: 0, comision: 0, ventas: 0 });
  });

  it("el aviso dice cuántos pedidos faltan confirmar", () => {
    expect(avisoSinConfirmar(0)).toBeNull();
    expect(avisoSinConfirmar(1)).toBe("Tenés 1 pedido sin confirmar");
    expect(avisoSinConfirmar(5)).toBe("Tenés 5 pedidos sin confirmar");
  });
});
