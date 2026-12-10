// Stock de entradas propias: cuándo se descuenta y cuándo se devuelve.
//
// Se descuenta cuando el pedido queda CONFIRMADO (el admin lo confirma, marca
// cualquier paso, o nace confirmado al aceptar una cotización) y por la
// cantidad real de cada línea. Antes era recién al pagar: entre la
// confirmación y el pago la tienda seguía ofreciendo esas entradas. Se
// devuelve al cancelar (el admin o el cliente). El movimiento en sí lo hace la
// función de la base `stock_operacion` (migración 0039), que deja registrado
// en la operación cuánto descontó: devolver devuelve exactamente eso, y tomar
// dos veces no descuenta dos veces. Acá solo se decide QUÉ hacer según la
// acción del panel.

import type { StatusAction } from "@/lib/operaciones";

export type MovimientoStock = "tomar" | "devolver" | null;

type Estado = { status: string; pago_confirmado_at: string | null; confirmada_at?: string | null };

export function movimientoDeStock(action: StatusAction, antes: Estado, despues: Estado): MovimientoStock {
  switch (action.action) {
    case "confirmar":
      return "tomar";
    case "cancelar":
      // Cancelar libera lo que se había tomado.
      return "devolver";
    case "reabrir":
      // Reabrir una confirmada (o paga) vuelve a tomar su stock.
      return despues.confirmada_at || despues.pago_confirmado_at ? "tomar" : null;
    case "pago":
      // Pagar toma si todavía no se había tomado (pedidos confirmados antes
      // de este cambio). Desmarcar el pago de uno confirmado no devuelve:
      // sigue confirmado.
      if (action.done) return "tomar";
      return despues.confirmada_at ? null : "devolver";
    // TKT-21: pedir el pago, el aviso del cliente y el reembolso no mueven
    // stock (el reembolso es justamente que el proveedor no tenía).
    case "pedir_pago":
    case "informar":
    case "reembolso":
    case "reembolsado":
      return null;
    default:
      // Marcar un paso confirma el pedido si no lo estaba: ahí se toma.
      return action.done && !antes.confirmada_at && despues.confirmada_at ? "tomar" : null;
  }
}

export type LineaDescontada = { ticket_id: string; cantidad: number; pedido: number };

// Sobreventa: se pidió más de lo que había. La base nunca deja el stock en
// negativo, así que descuenta lo que hay; el panel avisa con este texto.
export function avisoDeSobreventa(lineas: LineaDescontada[] | null | undefined): string | null {
  const cortas = (lineas ?? []).filter((l) => l.cantidad < l.pedido);
  if (cortas.length === 0) return null;
  const faltan = cortas.reduce((a, l) => a + (l.pedido - l.cantidad), 0);
  return `Ojo: no alcanzaba el stock de la tienda (faltaron ${faltan} ${
    faltan === 1 ? "entrada" : "entradas"
  }). Revisá la disponibilidad antes de confirmar con el cliente.`;
}

// ---- Ajuste de stock desde Editar (TKT-33) ---------------------------------
//
// `tickets.stock` es lo DISPONIBLE: cada pedido confirmado le resta lo que
// toma. Editar no carga ese número sino el TOTAL (disponibles + vendidas), y
// lo disponible se recalcula al guardar contra las vendidas del momento. El
// total no cambia cuando se vende o se cancela, así que un formulario abierto
// hace rato no devuelve a la tienda lo que se vendió mientras tanto (antes sí:
// pisaba el disponible con la foto vieja). En la base lo hace la función
// `ajustar_stock_propio` (migración 0062); esto es la misma regla, para el
// formulario, la demo y los tests.

// Vendidas por entrada = lo que los pedidos tienen tomado. Un pedido
// cancelado ya lo devolvió (su stock_descontado queda vacío).
export function vendidasPorTicket(
  ops: { stock_descontado?: LineaDescontada[] | null }[]
): Map<string, number> {
  const res = new Map<string, number>();
  for (const op of ops) {
    for (const l of op.stock_descontado ?? []) {
      if (!l?.ticket_id || !(l.cantidad > 0)) continue;
      res.set(l.ticket_id, (res.get(l.ticket_id) ?? 0) + l.cantidad);
    }
  }
  return res;
}

export function stockTotal(stock: number | null | undefined, vendidas: number | null | undefined): number {
  return Math.max(0, stock ?? 0) + Math.max(0, vendidas ?? 0);
}

export function errorTotalMenorAVendidas(vendidas: number): string {
  return `El stock total no puede ser menor a lo vendido (${vendidas} ${
    vendidas === 1 ? "vendida" : "vendidas"
  })`;
}

export type AjusteDeStock = { ok: true; stock: number } | { ok: false; error: string };

// Del total que se carga a lo disponible que queda en la tienda.
export function disponiblesDesdeTotal(total: number, vendidas: number): AjusteDeStock {
  if (!Number.isInteger(total) || total < 0) return { ok: false, error: "Stock inválido" };
  const v = Math.max(0, vendidas);
  if (total < v) return { ok: false, error: errorTotalMenorAVendidas(v) };
  return { ok: true, stock: total - v };
}
