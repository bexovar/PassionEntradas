// Corregir una venta manual cargada con un error (TKT-32): eliminarla o
// editar sus importes. Acá viven las reglas; las rutas (DELETE y PATCH de
// /api/operaciones/[id]) las aplican y la tarjeta del panel las usa para
// mostrar o no los botones.
//
// Reglas (las mismas en el panel y en la API):
// - Solo ventas manuales (tipo "operacion"): los pedidos y las consultas de la
//   tienda los ve el cliente en su historial y tienen su propio precio
//   aceptado.
// - Eliminar: solo canceladas y "limpias" (sin plata ni entrada ni stock de
//   por medio). Es un borrado real: la copia queda en Actividad.
// - Editar importes: solo mientras no haya pago informado ni verificado, y no
//   en canceladas, entregadas ni en reembolso. La cantidad, además, no cambia
//   si la venta ya tomó stock de la tienda.

import { totalPrecio, parsePrecio } from "@/lib/precios";
import { formatMonto, type Moneda, type Operacion } from "@/lib/operaciones";
import type { Actor, NuevaActividad } from "@/lib/actividad";

export type OpCorregible = Pick<
  Operacion,
  | "tipo"
  | "status"
  | "monto"
  | "fee"
  | "cantidad"
  | "pago_confirmado_at"
  | "pago_proveedor_at"
  | "entrada_recibida_at"
  | "cerrada_at"
> &
  Partial<Pick<Operacion, "pago_informado_at" | "reembolso_at" | "reembolsado_at">> & {
    // Lo que la operación descontó del stock de la tienda (null o [] = nada).
    // El panel no lo trae: ahí se omite y la API lo vuelve a chequear.
    stock_descontado?: unknown;
  };

function tomoStock(op: OpCorregible): boolean {
  return Array.isArray(op.stock_descontado) && op.stock_descontado.length > 0;
}

/** Motivo por el que NO se puede eliminar, o null si se puede. */
export function motivoNoEliminar(op: OpCorregible): string | null {
  if (op.tipo !== "operacion") return "Solo se eliminan ventas cargadas desde el panel";
  if (op.status !== "cancelada") return "Cancelala primero: solo se eliminan ventas canceladas";
  if (op.pago_informado_at || op.pago_confirmado_at) return "Tiene un pago registrado: no se puede eliminar";
  if (op.pago_proveedor_at) return "Ya se le pagó al proveedor: no se puede eliminar";
  if (op.entrada_recibida_at) return "Ya tiene la entrada: no se puede eliminar";
  if (op.cerrada_at) return "Ya se entregó: no se puede eliminar";
  if (op.reembolso_at || op.reembolsado_at) return "Tiene un reembolso: no se puede eliminar";
  if (tomoStock(op)) return "Todavía tiene stock de la tienda tomado: no se puede eliminar";
  return null;
}

/** Motivo por el que NO se pueden editar los importes, o null si se puede. */
export function motivoNoEditarImportes(op: OpCorregible): string | null {
  if (op.tipo !== "operacion") return "Solo se editan ventas cargadas desde el panel";
  if (op.status === "cancelada") return "Está cancelada: reabrila para editarla";
  if (op.cerrada_at) return "Ya se entregó: no se puede editar";
  if (op.pago_informado_at || op.pago_confirmado_at) return "Ya tiene un pago registrado: no se puede editar el precio";
  if (op.reembolso_at || op.reembolsado_at) return "Está en reembolso: no se puede editar";
  return null;
}

/**
 * Cambiar la cantidad de una venta que ya tomó stock de la tienda dejaría el
 * stock desfasado (devolver devuelve lo que se tomó). El precio sí se puede.
 */
export function motivoNoCambiarCantidad(op: OpCorregible, nueva: number): string | null {
  if (nueva === Number(op.cantidad)) return null;
  if (tomoStock(op)) return "Ya tomó stock de la tienda: no se puede cambiar la cantidad, solo el precio";
  return null;
}

export type ImportesForm = { cantidad: string; costo: string; comision: string };
export type Importes = { cantidad: number; monto: number; fee: number };

/**
 * Valores por entrada para precargar el form de edición. La operación guarda
 * los totales: monto = (costo + comisión) × cantidad y fee = comisión × cantidad.
 */
export function formDeImportes(op: Pick<Operacion, "monto" | "fee" | "cantidad">): ImportesForm {
  const cantidad = op.cantidad > 0 ? op.cantidad : 1;
  const redondo = (n: number) => String(Math.round(n * 100) / 100);
  return {
    cantidad: String(cantidad),
    costo: redondo((Number(op.monto) - Number(op.fee)) / cantidad),
    comision: redondo(Number(op.fee) / cantidad),
  };
}

/** Del form (por entrada) a los totales que se guardan. Misma cuenta que el alta. */
export function importesDeForm(
  form: ImportesForm
): { ok: true; importes: Importes } | { ok: false; error: string } {
  const cantidad = Number(form.cantidad);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 100) {
    return { ok: false, error: "La cantidad tiene que ser de 1 a 100 entradas" };
  }
  const unit = parsePrecio(form.costo, form.comision);
  if (!unit.ok) return unit;
  return {
    ok: true,
    importes: {
      cantidad,
      monto: totalPrecio(unit.total * cantidad, 0),
      fee: totalPrecio(unit.comision * cantidad, 0),
    },
  };
}

/**
 * Valida los importes que llegan a la API (totales, como en el alta).
 * Devuelve solo los campos presentes en el body.
 */
export function parseImportesBody(
  body: Record<string, unknown>
): { ok: true; patch: Partial<Importes> } | { ok: false; error: string } {
  const patch: Partial<Importes> = {};
  if ("cantidad" in body) {
    const c = Number(body.cantidad);
    if (!Number.isInteger(c) || c < 1 || c > 100) {
      return { ok: false, error: "La cantidad tiene que ser de 1 a 100 entradas" };
    }
    patch.cantidad = c;
  }
  if ("monto" in body) {
    const m = Math.round(Number(body.monto) * 100) / 100;
    if (!Number.isFinite(m) || m <= 0) return { ok: false, error: "El monto debe ser mayor a 0" };
    patch.monto = m;
  }
  if ("fee" in body) {
    const f = Math.round(Number(body.fee) * 100) / 100;
    if (!Number.isFinite(f) || f < 0) return { ok: false, error: "Comisión inválida" };
    patch.fee = f;
  }
  return { ok: true, patch };
}

/** La comisión no puede superar el total (el costo quedaría negativo). */
export function errorDeImportes(final: Importes): string | null {
  if (final.fee > final.monto) return "La comisión no puede ser mayor que el total";
  return null;
}

export type VentaEliminada = {
  code: string;
  evento: string;
  comprador_alias: string | null;
  cantidad: number;
  monto: number | string;
  fee: number | string;
  moneda: Moneda;
  cancelada_por?: string | null;
} & Record<string, unknown>;

/**
 * Registro de actividad del borrado: "Eliminó la venta «ADIOS APACHE» ×13
 * por $ 5.200.000 · comprador Elio · cancelada por Ignacio Da Silva".
 * `detalle.operacion` guarda la fila entera: con eso se puede volver a cargar.
 */
export function actividadEliminacion(
  id: string,
  op: VentaEliminada,
  actor: Actor | null
): NuevaActividad {
  const cantidad = Number(op.cantidad);
  return {
    actor,
    accion: "operacion.eliminar",
    entidad: "operacion",
    entidad_id: id,
    codigo: op.code,
    resumen:
      `Eliminó la venta «${op.evento}»${cantidad > 1 ? ` ×${cantidad}` : ""} por ${formatMonto(Number(op.monto), op.moneda)}` +
      (op.comprador_alias ? ` · comprador ${op.comprador_alias}` : "") +
      (op.cancelada_por ? ` · cancelada por ${op.cancelada_por}` : ""),
    detalle: { operacion: op },
    origen: "panel",
  };
}
