import { describe, expect, it } from "vitest";
import {
  actividadEliminacion,
  errorDeImportes,
  formDeImportes,
  importesDeForm,
  motivoNoCambiarCantidad,
  motivoNoEditarImportes,
  motivoNoEliminar,
  parseImportesBody,
  type OpCorregible,
} from "./corregir-venta";

// Como BX-2GT9D829: venta manual de ADIOS APACHE, ×13 a $400.000, cancelada
// por un error en el precio, sin pago ni stock.
const cancelada: OpCorregible = {
  tipo: "operacion",
  status: "cancelada",
  monto: 5_200_000,
  fee: 1_040_000,
  cantidad: 13,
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
  it("si hubo plata, entrada, entrega, reembolso o stock de por medio, no", () => {
    const x = "2026-12-09T23:00:00Z";
    expect(motivoNoEliminar({ ...cancelada, pago_informado_at: x })).toMatch(/pago/);
    expect(motivoNoEliminar({ ...cancelada, pago_confirmado_at: x })).toMatch(/pago/);
    expect(motivoNoEliminar({ ...cancelada, pago_proveedor_at: x })).toMatch(/proveedor/);
    expect(motivoNoEliminar({ ...cancelada, entrada_recibida_at: x })).toMatch(/entrada/);
    expect(motivoNoEliminar({ ...cancelada, cerrada_at: x })).toMatch(/entregó/);
    expect(motivoNoEliminar({ ...cancelada, reembolso_at: x })).toMatch(/reembolso/);
    expect(
      motivoNoEliminar({ ...cancelada, stock_descontado: [{ ticket_id: "t", cantidad: 1, pedido: 1 }] })
    ).toMatch(/stock/);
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
    expect(motivoNoEditarImportes({ ...activa, cerrada_at: "x" })).toMatch(/entregó/);
    expect(motivoNoEditarImportes({ ...activa, pago_informado_at: "x" })).toMatch(/pago/);
    expect(motivoNoEditarImportes({ ...activa, pago_confirmado_at: "x" })).toMatch(/pago/);
    expect(motivoNoEditarImportes({ ...activa, reembolso_at: "x" })).toMatch(/reembolso/);
  });
  it("pedidos de la tienda: no", () => {
    expect(motivoNoEditarImportes({ ...activa, tipo: "pedido" })).toMatch(/panel/);
  });
  it("con stock tomado se corrige el precio pero no la cantidad", () => {
    const conStock = { ...activa, stock_descontado: [{ ticket_id: "t", cantidad: 13, pedido: 13 }] };
    expect(motivoNoEditarImportes(conStock)).toBeNull();
    expect(motivoNoCambiarCantidad(conStock, 13)).toBeNull();
    expect(motivoNoCambiarCantidad(conStock, 12)).toMatch(/stock/);
    expect(motivoNoCambiarCantidad(activa, 12)).toBeNull();
  });
});

describe("importes por entrada ↔ totales", () => {
  it("precarga el form con los valores por entrada", () => {
    // $400.000 c/u = $320.000 de costo + $80.000 de comisión.
    expect(formDeImportes(cancelada)).toEqual({ cantidad: "13", costo: "320000", comision: "80000" });
    expect(formDeImportes({ monto: 468.5, fee: 0, cantidad: 2 })).toEqual({
      cantidad: "2",
      costo: "234.25",
      comision: "0",
    });
  });
  it("vuelve a los totales con la misma cuenta que el alta", () => {
    const r = importesDeForm({ cantidad: "13", costo: "300000", comision: "60000" });
    expect(r).toEqual({ ok: true, importes: { cantidad: 13, monto: 4_680_000, fee: 780_000 } });
    // Ida y vuelta sin tocar nada: mismos totales.
    const ida = importesDeForm(formDeImportes(cancelada));
    expect(ida).toEqual({ ok: true, importes: { cantidad: 13, monto: 5_200_000, fee: 1_040_000 } });
  });
  it("rechaza cantidades fuera de rango y totales en cero", () => {
    expect(importesDeForm({ cantidad: "0", costo: "10", comision: "1" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "101", costo: "10", comision: "1" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "1.5", costo: "10", comision: "1" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "2", costo: "0", comision: "" }).ok).toBe(false);
    expect(importesDeForm({ cantidad: "2", costo: "-1", comision: "5" }).ok).toBe(false);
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
    expect(parseImportesBody({ fee: -1 }).ok).toBe(false);
    expect(parseImportesBody({ cantidad: 0 }).ok).toBe(false);
    expect(parseImportesBody({ cantidad: 2.5 }).ok).toBe(false);
  });
  it("la comisión no puede superar el total", () => {
    expect(errorDeImportes({ cantidad: 1, monto: 100, fee: 150 })).toMatch(/comisión/);
    expect(errorDeImportes({ cantidad: 1, monto: 100, fee: 100 })).toBeNull();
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
