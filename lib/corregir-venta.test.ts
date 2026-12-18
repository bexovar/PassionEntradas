import { beforeEach, describe, expect, it } from "vitest";
import {
  actividadEliminacion,
  codigoNoCorregir,
  codigoNoEliminar,
  errorDeCorregir,
  errorDeEliminar,
  errorDeImportes,
  formDeImportes,
  importesDeForm,
  motivoNoEditarImportes,
  motivoNoEliminar,
  motivoProveedorPago,
  parseImportesBody,
  type OpCorregible,
} from "./corregir-venta";
import {
  mockApplyAction,
  mockCorregirVenta,
  mockCreateOp,
  mockEliminarVenta,
  mockListActividad,
  mockListManual,
  mockListOps,
  mockUpdateManual,
} from "./mock-db";

// Como BX-2GT9D829: venta manual de ADIOS APACHE, ×13 a $400.000, cancelada
// por un error en el precio, sin pago ni stock.
const cancelada: OpCorregible = {
  tipo: "operacion",
  status: "cancelada",
  monto: 5_200_000,
  fee: 1_040_000,
  cantidad: 13,
  moneda: "ARS",
  pago_confirmado_at: null,
  pago_proveedor_at: null,
  entrada_recibida_at: null,
  cerrada_at: null,
  pago_informado_at: null,
  reembolso_at: null,
  reembolsado_at: null,
  stock_descontado: [],
};
const activa: OpCorregible = { ...cancelada, status: "esperando_entrada" };

describe("motivoNoEliminar (TKT-32)", () => {
  it("una venta manual cancelada y limpia se puede eliminar", () => {
    expect(motivoNoEliminar(cancelada)).toBeNull();
    expect(motivoNoEliminar({ ...cancelada, stock_descontado: null })).toBeNull();
    // Sin el dato (el panel no lo trae): decide la API.
    expect(motivoNoEliminar({ ...cancelada, stock_descontado: undefined })).toBeNull();
  });
  it("una activa no: primero se cancela", () => {
    expect(motivoNoEliminar(activa)).toMatch(/Cancelala primero/);
  });
  it("pedidos y consultas de la tienda no se eliminan", () => {
    expect(motivoNoEliminar({ ...cancelada, tipo: "pedido" })).toMatch(/panel/);
    expect(motivoNoEliminar({ ...cancelada, tipo: "consulta" })).toMatch(/panel/);
  });
  it("si hubo plata, entrada, entrega o reembolso de por medio, no", () => {
    const x = "2026-12-09T23:00:00Z";
    expect(motivoNoEliminar({ ...cancelada, pago_informado_at: x })).toMatch(/pago/);
    expect(motivoNoEliminar({ ...cancelada, pago_confirmado_at: x })).toMatch(/pago/);
    expect(motivoNoEliminar({ ...cancelada, pago_proveedor_at: x })).toMatch(/proveedor/);
    expect(motivoNoEliminar({ ...cancelada, entrada_recibida_at: x })).toMatch(/Entrada del proveedor/);
    // Dicen cómo salir: con stock propio se marcan antes del pago (TKT-31).
    expect(motivoNoEliminar({ ...cancelada, pago_proveedor_at: x })).toMatch(/reabrila, desmarcalo/);
    expect(motivoNoEliminar({ ...cancelada, cerrada_at: x })).toMatch(/entregó/);
    expect(motivoNoEliminar({ ...cancelada, reembolso_at: x })).toMatch(/reembolso/);
  });
  it("con stock que quedó tomado (falló la devolución al cancelar) sí: se devuelve al eliminar", () => {
    expect(
      motivoNoEliminar({ ...cancelada, stock_descontado: [{ ticket_id: "t", cantidad: 1, pedido: 1 }] })
    ).toBeNull();
  });
});

describe("motivoNoEditarImportes (TKT-32)", () => {
  it("una venta manual en curso sin pago se puede editar", () => {
    expect(motivoNoEditarImportes(activa)).toBeNull();
    // El pago pedido al cliente todavía no es un pago.
    expect(motivoNoEditarImportes({ ...activa, entrada_recibida_at: "x" })).toBeNull();
  });
  it("cancelada, entregada, con pago informado o verificado, o en reembolso: no", () => {
    expect(motivoNoEditarImportes(cancelada)).toMatch(/reabrila/);
    expect(motivoNoEditarImportes({ ...activa, cerrada_at: "x", pago_confirmado_at: "x" })).toMatch(/entregó/);
    expect(motivoNoEditarImportes({ ...activa, pago_informado_at: "x" })).toMatch(/pago/);
    expect(motivoNoEditarImportes({ ...activa, pago_confirmado_at: "x" })).toMatch(/pago/);
    expect(motivoNoEditarImportes({ ...activa, reembolso_at: "x" })).toMatch(/reembolso/);
  });
  it("pedidos de la tienda: no", () => {
    expect(motivoNoEditarImportes({ ...activa, tipo: "pedido" })).toMatch(/panel/);
  });
  it("con stock tomado se puede corregir todo: la base devuelve y vuelve a tomar", () => {
    const conStock = { ...activa, stock_descontado: [{ ticket_id: "t", cantidad: 13, pedido: 13 }] };
    expect(motivoNoEditarImportes(conStock)).toBeNull();
    expect(codigoNoCorregir(conStock, 0, { cantidad: 12, monto: 4_800_000, fee: 960_000, moneda: "ARS" })).toBeNull();
  });
});

describe("motivoProveedorPago (TKT-31 + TKT-32)", () => {
  const pago = { ...activa, pago_proveedor_at: "2026-12-10T12:00:00Z" };
  const igual = { cantidad: 13, monto: 5_200_000, fee: 1_040_000, moneda: "ARS" as const };
  it("sin pago al proveedor no frena nada", () => {
    expect(motivoProveedorPago(activa, { ...igual, cantidad: 2, moneda: "USD" })).toBeNull();
  });
  it("con el proveedor pago solo cambia la comisión (el costo queda igual)", () => {
    // Comisión +100.000 y total +100.000: el costo (4.160.000) no cambia.
    expect(motivoProveedorPago(pago, { ...igual, monto: 5_300_000, fee: 1_140_000 })).toBeNull();
    expect(motivoProveedorPago(pago, { ...igual, monto: 5_300_000 })).toMatch(/proveedor/);
    expect(motivoProveedorPago(pago, { ...igual, cantidad: 12 })).toMatch(/proveedor/);
    expect(motivoProveedorPago(pago, { ...igual, moneda: "USD" })).toMatch(/proveedor/);
  });
  it("codigoNoCorregir devuelve los códigos de la base, en su orden", () => {
    expect(codigoNoCorregir(pago, 0, { ...igual, cantidad: 12 })).toBe("proveedor_pago");
    expect(codigoNoCorregir(activa, 1, igual)).toBe("con_lineas");
    expect(codigoNoCorregir(cancelada, 0, igual)).toBe("cancelada");
    expect(codigoNoCorregir(activa, 0, { ...igual, fee: 6_000_000 })).toBe("comision");
    expect(codigoNoCorregir(activa, 0, { ...igual, cantidad: 0 })).toBe("cantidad");
    for (const c of ["no_es_venta", "cancelada", "entregada", "con_pago", "reembolso", "con_lineas", "proveedor_pago", "cantidad", "monto", "comision", "moneda"]) {
      expect(errorDeCorregir(c)).not.toBe(errorDeCorregir("otro"));
    }
  });
  it("codigoNoEliminar: también frena con factura", () => {
    expect(codigoNoEliminar(cancelada, false)).toBeNull();
    expect(codigoNoEliminar(cancelada, true)).toBe("con_factura");
    expect(codigoNoEliminar(activa, false)).toBe("no_cancelada");
    for (const c of ["no_es_venta", "no_cancelada", "con_pago", "proveedor_pago", "con_entrada", "entregada", "reembolso", "con_factura"]) {
      expect(errorDeEliminar(c)).not.toBe(errorDeEliminar("otro"));
    }
  });
});

describe("importes por entrada ↔ totales", () => {
  it("precarga el form con los valores por entrada", () => {
    // $400.000 c/u = $320.000 de costo + $80.000 de comisión.
    expect(formDeImportes(cancelada)).toEqual({ cantidad: "13", costo: "320000", comision: "80000", moneda: "ARS" });
    expect(formDeImportes({ monto: 468.5, fee: 0, cantidad: 2, moneda: "USD" })).toEqual({
      cantidad: "2",
      costo: "234.25",
      comision: "0",
      moneda: "USD",
    });
  });
  it("vuelve a los totales con la misma cuenta que el alta", () => {
    const r = importesDeForm({ cantidad: "13", costo: "300000", comision: "60000", moneda: "ARS" });
    expect(r).toEqual({ ok: true, importes: { cantidad: 13, monto: 4_680_000, fee: 780_000, moneda: "ARS" } });
    // Ida y vuelta sin tocar nada: mismos totales.
    const ida = importesDeForm(formDeImportes(cancelada));
    expect(ida).toEqual({ ok: true, importes: { cantidad: 13, monto: 5_200_000, fee: 1_040_000, moneda: "ARS" } });
  });
  it("rechaza cantidades fuera de rango y totales en cero", () => {
    expect(importesDeForm({ cantidad: "0", costo: "10", comision: "1", moneda: "USD" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "101", costo: "10", comision: "1", moneda: "USD" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "1.5", costo: "10", comision: "1", moneda: "USD" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "2", costo: "0", comision: "", moneda: "USD" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "2", costo: "-1", comision: "5", moneda: "USD" }).ok).toBe(false);
  });
});

describe("parseImportesBody (API)", () => {
  it("toma solo lo que viene y redondea a centavos", () => {
    expect(parseImportesBody({ notas: "x" })).toEqual({ ok: true, patch: {} });
    expect(parseImportesBody({ monto: "100.555", fee: 10, cantidad: 2 })).toEqual({
      ok: true,
      patch: { monto: 100.56, fee: 10, cantidad: 2 },
    });
  });
  it("rechaza valores inválidos", () => {
    expect(parseImportesBody({ monto: 0 }).ok).toBe(false);
    expect(parseImportesBody({ monto: "abc" }).ok).toBe(false);
    expect(parseImportesBody({ fee: "abc" }).ok).toBe(false);
    expect(parseImportesBody({ cantidad: 0 }).ok).toBe(false);
    expect(parseImportesBody({ cantidad: 2.5 }).ok).toBe(false);
    expect(parseImportesBody({ moneda: "EUR" }).ok).toBe(false);
  });
  it("moneda: la toma si viene; vacía o null no se toca", () => {
    expect(parseImportesBody({ moneda: "usd" })).toEqual({ ok: true, patch: { moneda: "USD" } });
    expect(parseImportesBody({ moneda: null })).toEqual({ ok: true, patch: {} });
    expect(parseImportesBody({ moneda: "" })).toEqual({ ok: true, patch: {} });
  });
  it("la comisión no puede superar el total", () => {
    expect(errorDeImportes({ cantidad: 1, monto: 100, fee: 150, moneda: "USD" })).toMatch(/comisión/);
    expect(errorDeImportes({ cantidad: 1, monto: 100, fee: 100, moneda: "USD" })).toBeNull();
  });
});

describe("actividadEliminacion", () => {
  it("deja la frase legible y la fila entera en el detalle", () => {
    const fila = {
      ...cancelada,
      code: "BX-2GT9D829",
      evento: "ADIOS APACHE",
      comprador_alias: "Elio",
      moneda: "ARS" as const,
      cancelada_por: "Ignacio Da Silva",
    };
    const a = actividadEliminacion("id-1", fila, null);
    expect(a.accion).toBe("operacion.eliminar");
    expect(a.codigo).toBe("BX-2GT9D829");
    expect(a.entidad_id).toBe("id-1");
    expect(a.resumen).toMatch(/^Eliminó la venta «ADIOS APACHE» ×13 por /);
    expect(a.resumen).toContain("5.200.000");
    expect(a.resumen).toContain("comprador Elio");
    expect(a.resumen).toContain("cancelada por Ignacio Da Silva");
    expect(a.detalle).toEqual({ operacion: fila });
  });
  it("con una sola entrada no muestra ×1", () => {
    const a = actividadEliminacion(
      "id-2",
      { ...cancelada, cantidad: 1, monto: 10, fee: 1, code: "BX-1", evento: "X", comprador_alias: null, moneda: "USD" },
      null
    );
    expect(a.resumen).not.toContain("×");
    expect(a.resumen).not.toContain("comprador");
  });
});

describe("corregir y eliminar en la base demo (espejo de la migración 0061)", () => {
  const BOCA = "manual::demo-ars";
  const stock = () => mockListManual().find((t) => t.id === BOCA)!.stock ?? 0;
  const venta = (cantidad: number) =>
    mockCreateOp({
      evento: "Boca vs Vasco da Gama",
      comprador_alias: "Elio",
      vendedor_alias: null,
      monto: 1000 * cantidad,
      fee: 100 * cantidad,
      ticket_id: BOCA,
      fecha_evento: null,
      notas: null,
      cuenta_debitar: null,
      tipo: "operacion",
      cliente_id: null,
      cliente_email: null,
      cantidad,
      moneda: "ARS",
    });

  beforeEach(() => {
    process.env.MOCK_DATA = "1";
    (globalThis as { __passionMockDb?: unknown }).__passionMockDb = undefined;
  });

  it("corregir la cantidad de una venta confirmada devuelve y vuelve a tomar el stock", () => {
    mockUpdateManual(BOCA, { stock: 20 });
    const antes = stock();
    const op = venta(13);
    mockApplyAction(op.id, { action: "confirmar" });
    expect(stock()).toBe(antes - 13);
    const r = mockCorregirVenta(op.id, { cantidad: 3, monto: 3000, fee: 300 });
    expect(r).toMatchObject({ antes: { cantidad: 13 }, despues: { cantidad: 3, monto: 3000, fee: 300 } });
    expect(r && "lineas" in r && r.lineas).toEqual([{ ticket_id: BOCA, cantidad: 3, pedido: 3 }]);
    expect(stock()).toBe(antes - 3);
    // Cancelar devuelve las 3 que tiene ahora: el stock vuelve al principio.
    mockApplyAction(op.id, { action: "cancelar" });
    expect(stock()).toBe(antes);
  });

  it("solo el precio: no mueve stock", () => {
    const op = venta(2);
    mockApplyAction(op.id, { action: "confirmar" });
    const s = stock();
    const r = mockCorregirVenta(op.id, { monto: 5000, fee: 500 });
    expect(r).toMatchObject({ lineas: null, despues: { cantidad: 2, monto: 5000 } });
    expect(stock()).toBe(s);
  });

  it("con el proveedor pago solo deja cambiar la comisión", () => {
    const op = venta(2);
    const o = mockListOps().find((x) => x.id === op.id)!;
    o.pago_proveedor_at = "2026-12-10T12:00:00Z";
    expect(mockCorregirVenta(op.id, { cantidad: 3 })).toEqual({ error: "proveedor_pago" });
    expect(mockCorregirVenta(op.id, { moneda: "USD" })).toEqual({ error: "proveedor_pago" });
    expect(mockCorregirVenta(op.id, { monto: 2400, fee: 600 })).toMatchObject({ despues: { monto: 2400, fee: 600 } });
  });

  it("una venta con pago o cancelada no se corrige", () => {
    const op = venta(1);
    mockApplyAction(op.id, { action: "cancelar" });
    expect(mockCorregirVenta(op.id, { monto: 10 })).toEqual({ error: "cancelada" });
    expect(mockCorregirVenta("no-existe", { monto: 10 })).toBeNull();
  });

  it("eliminar: devuelve el stock que quedó tomado y deja la copia en Actividad", () => {
    const antes = stock();
    const op = venta(2);
    mockApplyAction(op.id, { action: "confirmar" });
    // Simula que al cancelar falló la devolución: cancelada con stock tomado.
    const o = mockListOps().find((x) => x.id === op.id)! as typeof op & { stock_descontado?: unknown };
    o.status = "cancelada";
    expect(stock()).toBe(antes - 2);
    const registro = actividadEliminacion(op.id, { ...o } as never, null);
    expect(mockEliminarVenta(op.id, registro)).toEqual({ ok: true });
    expect(stock()).toBe(antes);
    expect(mockListOps().some((x) => x.id === op.id)).toBe(false);
    const fila = mockListActividad((a) => a.accion === "operacion.eliminar" && a.entidad_id === op.id)[0];
    expect(fila?.codigo).toBe(op.code);
    expect((fila?.detalle as { operacion: { id: string } }).operacion.id).toBe(op.id);
  });

  it("eliminar una activa no", () => {
    const op = venta(1);
    expect(mockEliminarVenta(op.id, actividadEliminacion(op.id, op as never, null))).toEqual({ error: "no_cancelada" });
    expect(mockListOps().some((x) => x.id === op.id)).toBe(true);
  });

  it("stock propio (TKT-31): proveedor pago antes que el cliente → solo comisión; para eliminar, reabrir y desmarcar", () => {
    const op = venta(2);
    // Esperando pago y ya se marca el pago al proveedor y la entrada.
    expect(mockApplyAction(op.id, { action: "proveedor", done: true })).toMatchObject({ ok: true });
    expect(mockApplyAction(op.id, { action: "entrada", done: true })).toMatchObject({ ok: true });
    const o = () => mockListOps().find((x) => x.id === op.id)!;
    expect(o().pago_confirmado_at).toBeFalsy();
    // Corregir: el costo no (2000 − 200 = 1800 se le pagó), la comisión sí.
    expect(mockCorregirVenta(op.id, { cantidad: 3 })).toEqual({ error: "proveedor_pago" });
    expect(mockCorregirVenta(op.id, { monto: 2400, fee: 400 })).toEqual({ error: "proveedor_pago" });
    expect(mockCorregirVenta(op.id, { monto: 2200, fee: 400 })).toMatchObject({ despues: { monto: 2200, fee: 400 } });
    // Cancelada con el paso marcado: no se elimina, y el mensaje dice cómo.
    mockApplyAction(op.id, { action: "cancelar" });
    const r = mockEliminarVenta(op.id, actividadEliminacion(op.id, o() as never, null));
    expect(r).toEqual({ error: "proveedor_pago" });
    expect(errorDeEliminar("proveedor_pago")).toMatch(/reabrila/);
    // Reabrir, desmarcar los dos pasos, cancelar y eliminar.
    expect(mockApplyAction(op.id, { action: "reabrir" })).toMatchObject({ ok: true });
    expect(mockApplyAction(op.id, { action: "entrada", done: false })).toMatchObject({ ok: true });
    expect(mockApplyAction(op.id, { action: "proveedor", done: false })).toMatchObject({ ok: true });
    mockApplyAction(op.id, { action: "cancelar" });
    expect(mockEliminarVenta(op.id, actividadEliminacion(op.id, o() as never, null))).toEqual({ ok: true });
  });
});

describe("corregir una venta con pérdida (TKT-37)", () => {
  it("el form acepta comisión negativa mientras la venta sea > 0", () => {
    expect(importesDeForm({ cantidad: "2", costo: "320000", comision: "-30000", moneda: "ARS" })).toEqual({
      ok: true,
      importes: { cantidad: 2, monto: 580_000, fee: -60_000, moneda: "ARS" },
    });
    expect(importesDeForm({ cantidad: "1", costo: "100", comision: "-100", moneda: "ARS" }).ok).toBe(false);
  });
  it("precarga el form de una venta con pérdida", () => {
    expect(formDeImportes({ monto: 580_000, fee: -60_000, cantidad: 2, moneda: "ARS" })).toEqual({
      cantidad: "2",
      costo: "320000",
      comision: "-30000",
      moneda: "ARS",
    });
  });
  it("la API y la regla de la base aceptan fee negativo", () => {
    expect(parseImportesBody({ fee: -30000 })).toEqual({ ok: true, patch: { fee: -30000 } });
    expect(codigoNoCorregir(activa, 0, { cantidad: 1, monto: 290_000, fee: -30_000, moneda: "ARS" })).toBeNull();
  });
});
