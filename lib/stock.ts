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
    case "entregar_sin_pago":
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
// `editar_entrada_propia` (migración 0060); esto es la misma regla, para el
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

// ---- Pedidas sin cubrir (sobreventa) ----------------------------------------
//
// Si al confirmar un pedido no alcanzaba el stock, la base toma lo que hay y
// anota lo pedido: `{cantidad: 2, pedido: 4}` = faltan 2 para ese pedido. Esas
// 2 ya están comprometidas con un cliente. Cuando se sube el total desde
// Editar, el stock nuevo cubre primero esas faltantes (del pedido más viejo al
// más nuevo) y recién lo que sobra vuelve a la tienda. Si no, la tienda vendía
// otra vez las entradas que ya se le debían a alguien.
//
// Solo cuentan los pedidos abiertos: uno cancelado ya devolvió lo suyo, uno
// entregado se resolvió por otro lado, y uno en reembolso es justamente el que
// no se va a cubrir.

export type OpConStock = {
  id: string;
  code?: string | null;
  status?: string | null;
  cerrada_at?: string | null;
  reembolso_at?: string | null;
  reembolsado_at?: string | null;
  confirmada_at?: string | null;
  created_at?: string | null;
  stock_descontado?: LineaDescontada[] | null;
};

function abierta(op: OpConStock): boolean {
  return op.status !== "cancelada" && !op.cerrada_at && !op.reembolso_at && !op.reembolsado_at;
}

function lineaDe(op: OpConStock, ticketId: string): LineaDescontada | undefined {
  return (op.stock_descontado ?? []).find((l) => l?.ticket_id === ticketId);
}

/** Faltantes de una entrada, del pedido más viejo al más nuevo. */
export function faltantesDeEntrada(ops: OpConStock[], ticketId: string): { op: OpConStock; falta: number }[] {
  const res: { op: OpConStock; falta: number }[] = [];
  for (const op of ops) {
    if (!abierta(op)) continue;
    const l = lineaDe(op, ticketId);
    const falta = l ? Math.max(0, (l.pedido ?? l.cantidad) - l.cantidad) : 0;
    if (falta > 0) res.push({ op, falta });
  }
  const orden = (o: OpConStock) => o.confirmada_at ?? o.created_at ?? "";
  return res.sort((a, b) => orden(a.op).localeCompare(orden(b.op)) || a.op.id.localeCompare(b.op.id));
}

/** Pedidas sin cubrir por entrada (para el panel). */
export function sinCubrirPorTicket(ops: OpConStock[]): Map<string, number> {
  const res = new Map<string, number>();
  for (const op of ops) {
    if (!abierta(op)) continue;
    for (const l of op.stock_descontado ?? []) {
      const falta = Math.max(0, (l?.pedido ?? l?.cantidad ?? 0) - (l?.cantidad ?? 0));
      if (l?.ticket_id && falta > 0) res.set(l.ticket_id, (res.get(l.ticket_id) ?? 0) + falta);
    }
  }
  return res;
}

export type PlanDeAjuste =
  | { ok: true; stock: number; cubrir: { id: string; cantidad: number }[]; cubiertas: number; sinCubrir: number }
  | { ok: false; error: string };

/**
 * Del total cargado en Editar a lo que pasa: cuánto queda disponible y cuánto
 * se le da a cada pedido que había quedado corto. Misma regla que la función
 * `editar_entrada_propia` de la base (migración 0060).
 */
export function planDeAjuste(
  total: number,
  vendidas: number,
  faltantes: { op: { id: string }; falta: number }[]
): PlanDeAjuste {
  const base = disponiblesDesdeTotal(total, vendidas);
  if (!base.ok) return base;
  let libre = base.stock;
  const cubrir: { id: string; cantidad: number }[] = [];
  let pendiente = 0;
  for (const f of faltantes) {
    const dar = Math.min(libre, f.falta);
    if (dar > 0) cubrir.push({ id: f.op.id, cantidad: dar });
    libre -= dar;
    pendiente += f.falta - dar;
  }
  const cubiertas = cubrir.reduce((a, c) => a + c.cantidad, 0);
  return { ok: true, stock: libre, cubrir, cubiertas, sinCubrir: pendiente };
}

/** Pedidos abiertos que tienen tomada esta entrada: con alguno, no se borra. */
export function pedidosAbiertosDeEntrada(ops: OpConStock[], ticketId: string): OpConStock[] {
  return ops.filter((op) => abierta(op) && (lineaDe(op, ticketId)?.pedido ?? lineaDe(op, ticketId)?.cantidad ?? 0) > 0);
}

export function errorBorrarConPedidos(ops: { code?: string | null }[]): string {
  const codigos = ops.map((o) => o.code).filter(Boolean);
  return `No se puede borrar: hay ${ops.length === 1 ? "un pedido abierto" : `${ops.length} pedidos abiertos`} con esta entrada${
    codigos.length ? ` (${codigos.join(", ")})` : ""
  }. Cancelalos o entregalos primero, o dejala sin stock.`;
}
