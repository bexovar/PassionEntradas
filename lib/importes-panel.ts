import { etapaDe, type OpEtapa } from "@/lib/etapas";
import type { Metrics } from "@/lib/metrics";
import type { Moneda } from "@/lib/operaciones";

// Los importes arriba del panel (TKT-22): lo que Ignacio necesita para
// decidir, en la misma pantalla donde opera.
//
//  - Por cobrar: le pedimos el pago al cliente y todavía no lo verificamos
//    (esperando pago, vencidos y pago informado).
//  - A pagar al proveedor: cobrado y sin pagarle al proveedor. Lo que va al
//    proveedor es el monto menos nuestra comisión (fee).
//  - Comisión y ventas acumuladas: las de Métricas (RPC metricas_operaciones),
//    todo el historial, no solo lo cargado en el panel.
//
// Por cobrar y a pagar se calculan con las operaciones del panel (las
// abiertas son las recientes, entran en el tope de 1000) para que cambien en
// el momento al marcar un paso.
//
// Una fila por moneda: pesos y dólares nunca se suman ni se convierten, pero
// se ven las dos. Antes el panel mostraba solo la moneda principal de
// Métricas (USD) y las ventas en pesos no aparecían en ningún importe.

type OpImporte = OpEtapa & {
  monto: number;
  fee: number;
  moneda: Moneda | string | null;
};

export type ImportesMoneda = {
  moneda: string;
  porCobrar: number;
  porCobrarOps: number;
  aPagarProveedor: number;
  aPagarProveedorOps: number;
  comision: number;
  ventas: number;
};

/**
 * Los importes del panel, uno por moneda. Va primero la moneda principal de
 * Métricas (USD si tuvo movimiento), después las otras con movimiento y al
 * final cualquier moneda que solo aparezca en las operaciones del panel.
 * Siempre hay al menos una fila: la principal, aunque esté en cero.
 */
export function importesPanel(
  ops: OpImporte[],
  acumulados: Metrics,
  ahora: Date = new Date()
): ImportesMoneda[] {
  const porMoneda = new Map<string, ImportesMoneda>();
  const fila = (moneda: string): ImportesMoneda => {
    let r = porMoneda.get(moneda);
    if (!r) {
      r = {
        moneda,
        porCobrar: 0,
        porCobrarOps: 0,
        aPagarProveedor: 0,
        aPagarProveedorOps: 0,
        comision: 0,
        ventas: 0,
      };
      porMoneda.set(moneda, r);
    }
    return r;
  };

  // El Map guarda el orden de inserción: la principal encabeza.
  for (const m of [acumulados, ...(acumulados.otrasMonedas ?? [])]) {
    const r = fila(m.moneda);
    r.comision = m.comisionGanada;
    r.ventas = m.plataMovida;
  }

  for (const o of ops) {
    const e = etapaDe(o, ahora);
    if (e === "esperando_pago" || e === "vencido" || e === "pago_informado") {
      const r = fila(o.moneda ?? "USD");
      r.porCobrar += Number(o.monto) || 0;
      r.porCobrarOps++;
    } else if (e === "pendiente_pago_proveedor") {
      const r = fila(o.moneda ?? "USD");
      r.aPagarProveedor += Math.max(0, (Number(o.monto) || 0) - (Number(o.fee) || 0));
      r.aPagarProveedorOps++;
    }
  }
  return Array.from(porMoneda.values());
}

/** "Tenés 5 pedidos sin confirmar" (null si no hay ninguno). */
export function avisoSinConfirmar(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? "Tenés 1 pedido sin confirmar" : `Tenés ${n} pedidos sin confirmar`;
}
