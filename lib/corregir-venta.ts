// Corregir una venta manual cargada con un error (TKT-32): eliminarla o
// editar sus importes. Acá viven las reglas; las rutas (DELETE y PATCH de
// /api/operaciones/[id]) las aplican y la tarjeta del panel las usa para
// mostrar o no los botones.
//
// Reglas (las mismas en el panel y en la API):
// - Solo ventas manuales (tipo "operacion"): los pedidos y las consultas de la
//   tienda los ve el cliente en su historial y tienen su propio precio
//   aceptado.
// - Eliminar: solo canceladas y "limpias" (sin plata, entrada ni factura).
//   Es un borrado real: la copia completa (fila, historial y líneas) queda en
//   Actividad, en la misma transacción. Si quedó stock tomado, se devuelve.
// - Editar importes (cantidad, total, comisión y moneda): solo mientras no
//   haya pago informado ni verificado, y no en canceladas, entregadas ni en
//   reembolso. Si la venta ya tomó stock y cambia la cantidad, la base
//   devuelve lo tomado y vuelve a tomar por la cantidad nueva (todo en
//   corregir_venta, migración 0061). Con el proveedor ya pago, solo la
//   comisión: el costo, la cantidad y la moneda ya se le pagaron así.

import { totalPrecio, parsePrecio } from "@/lib/precios";
import { ERROR_MONEDA, formatMonto, parseMoneda, type Moneda, type Operacion } from "@/lib/operaciones";
import type { Actor, NuevaActividad } from "@/lib/actividad";

export type OpCorregible = Pick<
  Operacion,
  | "tipo"
  | "status"
  | "monto"
  | "fee"
  | "cantidad"
  | "moneda"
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

/** Motivo por el que NO se puede eliminar, o null si se puede. */
export function motivoNoEliminar(op: OpCorregible): string | null {
  if (op.tipo !== "operacion") return "Solo se eliminan ventas cargadas desde el panel";
  if (op.status !== "cancelada") return "Cancelala primero: solo se eliminan ventas canceladas";
  if (op.pago_informado_at || op.pago_confirmado_at) return "Tiene un pago registrado: no se puede eliminar";
  if (op.pago_proveedor_at) return errorDeEliminar("proveedor_pago");
  if (op.entrada_recibida_at) return errorDeEliminar("con_entrada");
  if (op.cerrada_at) return "Ya se entregó: no se puede eliminar";
  if (op.reembolso_at || op.reembolsado_at) return "Tiene un reembolso: no se puede eliminar";
  // Con stock tomado (al cancelar falló la devolución) sí: eliminar_venta lo
  // devuelve antes de borrar.
  return null;
}

/** Motivo por el que NO se pueden editar los importes, o null si se puede. */
export function motivoNoEditarImportes(op: OpCorregible): string | null {
  if (op.tipo !== "operacion") return "Solo se editan ventas cargadas desde el panel";
  if (op.status === "cancelada") return "Está cancelada: reabrila para editarla";
  // TKT-34: entregada sin pago se puede corregir mientras no esté paga.
  if (op.cerrada_at && (op.pago_informado_at || op.pago_confirmado_at)) return "Ya se entregó: no se puede editar";
  if (op.pago_informado_at || op.pago_confirmado_at) return "Ya tiene un pago registrado: no se puede editar el precio";
  if (op.reembolso_at || op.reembolsado_at) return "Está en reembolso: no se puede editar";
  return null;
}

/**
 * Con el proveedor ya pago solo se cambia la comisión: el costo total, la
 * cantidad y la moneda son los que se le pagaron.
 */
export function motivoProveedorPago(op: OpCorregible, final: Importes): string | null {
  if (!op.pago_proveedor_at) return null;
  const costoAntes = Math.round((Number(op.monto) - Number(op.fee)) * 100);
  const costoNuevo = Math.round((final.monto - final.fee) * 100);
  if (final.cantidad !== Number(op.cantidad) || final.moneda !== op.moneda || costoNuevo !== costoAntes) {
    return "Ya se le pagó al proveedor: solo se puede cambiar la comisión";
  }
  return null;
}

/**
 * Misma regla que corregir_venta (migración 0061), con sus mismos códigos:
 * la usa la base demo. null = se puede.
 */
export function codigoNoCorregir(op: OpCorregible, lineas: number, final: Importes): string | null {
  if (op.tipo !== "operacion") return "no_es_venta";
  if (op.status === "cancelada") return "cancelada";
  if (op.cerrada_at && (op.pago_informado_at || op.pago_confirmado_at)) return "entregada";
  if (op.pago_informado_at || op.pago_confirmado_at) return "con_pago";
  if (op.reembolso_at || op.reembolsado_at) return "reembolso";
  if (lineas > 0) return "con_lineas";
  if (!Number.isInteger(final.cantidad) || final.cantidad < 1 || final.cantidad > 100) return "cantidad";
  if (!(final.monto > 0)) return "monto";
  // TKT-37: la comisión puede ser negativa (venta con pérdida), no mayor al total.
  if (final.fee > final.monto) return "comision";
  if (final.moneda !== "ARS" && final.moneda !== "USD") return "moneda";
  if (motivoProveedorPago(op, final)) return "proveedor_pago";
  return null;
}

/** Misma regla que eliminar_venta (migración 0061), con sus códigos. */
export function codigoNoEliminar(op: OpCorregible, conFactura: boolean): string | null {
  if (op.tipo !== "operacion") return "no_es_venta";
  if (op.status !== "cancelada") return "no_cancelada";
  if (op.pago_informado_at || op.pago_confirmado_at) return "con_pago";
  if (op.pago_proveedor_at) return "proveedor_pago";
  if (op.entrada_recibida_at) return "con_entrada";
  if (op.cerrada_at) return "entregada";
  if (op.reembolso_at || op.reembolsado_at) return "reembolso";
  if (conFactura) return "con_factura";
  return null;
}

/** Qué contesta corregir_venta (migración 0061) cuando no se puede. */
export function errorDeCorregir(codigo: string): string {
  switch (codigo) {
    case "no_es_venta":
      return "Solo se editan ventas cargadas desde el panel";
    case "cancelada":
      return "Está cancelada: reabrila para editarla";
    case "entregada":
      return "Ya se entregó: no se puede editar";
    case "con_pago":
      return "Ya tiene un pago registrado: no se puede editar el precio";
    case "reembolso":
      return "Está en reembolso: no se puede editar";
    case "con_lineas":
      return "Tiene entradas cargadas por línea: no se puede editar el total";
    case "proveedor_pago":
      return "Ya se le pagó al proveedor: solo se puede cambiar la comisión";
    case "cantidad":
      return "La cantidad tiene que ser de 1 a 100 entradas";
    case "monto":
      return "El monto debe ser mayor a 0";
    case "comision":
      return "La comisión no puede ser mayor que el total";
    case "moneda":
      return ERROR_MONEDA;
    default:
      return "No se pudo corregir la venta";
  }
}

/** Qué contesta eliminar_venta (migración 0061) cuando no se puede. */
export function errorDeEliminar(codigo: string): string {
  switch (codigo) {
    case "no_es_venta":
      return "Solo se eliminan ventas cargadas desde el panel";
    case "no_cancelada":
      return "Cancelala primero: solo se eliminan ventas canceladas";
    case "con_pago":
      return "Tiene un pago registrado: no se puede eliminar";
    // Con stock propio estos pasos se marcan antes de que pague el cliente
    // (TKT-31): si fue por error, hay una salida.
    case "proveedor_pago":
      return "Tiene marcado «Pago al proveedor»: si fue un error, reabrila, desmarcalo y volvé a cancelarla";
    case "con_entrada":
      return "Tiene marcada «Entrada del proveedor»: si fue un error, reabrila, desmarcala y volvé a cancelarla";
    case "entregada":
      return "Ya se entregó: no se puede eliminar";
    case "reembolso":
      return "Tiene un reembolso: no se puede eliminar";
    case "con_factura":
      return "Tiene una factura emitida: no se puede eliminar";
    default:
      return "No se pudo eliminar la venta";
  }
}

export type ImportesForm = { cantidad: string; costo: string; comision: string; moneda: Moneda };
export type Importes = { cantidad: number; monto: number; fee: number; moneda: Moneda };

/**
 * Valores por entrada para precargar el form de edición. La operación guarda
 * los totales: monto = (costo + comisión) × cantidad y fee = comisión × cantidad.
 */
export function formDeImportes(op: Pick<Operacion, "monto" | "fee" | "cantidad" | "moneda">): ImportesForm {
  const cantidad = op.cantidad > 0 ? op.cantidad : 1;
  const redondo = (n: number) => String(Math.round(n * 100) / 100);
  return {
    cantidad: String(cantidad),
    costo: redondo((Number(op.monto) - Number(op.fee)) / cantidad),
    comision: redondo(Number(op.fee) / cantidad),
    moneda: op.moneda,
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
  const unit = parsePrecio(form.costo, form.comision, "", { permitirPerdida: true });
  if (!unit.ok) return unit;
  return {
    ok: true,
    importes: {
      cantidad,
      monto: totalPrecio(unit.total * cantidad, 0),
      fee: totalPrecio(unit.comision * cantidad, 0),
      moneda: form.moneda,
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
    // Negativa vale (TKT-37): venta por debajo del costo.
    if (!Number.isFinite(f)) return { ok: false, error: "Comisión inválida" };
    patch.fee = f;
  }
  // Sin valor no se toca (parseMoneda pasaría un vacío a USD sin avisar).
  if (body.moneda != null && body.moneda !== "") {
    const m = parseMoneda(body.moneda);
    if (!m) return { ok: false, error: ERROR_MONEDA };
    patch.moneda = m;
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
