// TKT-34: «Entregada sin pago» de punta a punta, contra la base demo (el
// espejo de la API), más lo que lo muestra: el filtro del Panel, Clientes y la
// corrección de la venta.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mockApplyAction, mockClienteInformarPago, mockCreateOp } from "@/lib/mock-db";
import { etapaDe } from "@/lib/etapas";
import { clientePuedeInformarPago, estadoPublicoDe, type Operacion } from "@/lib/operaciones";
import { debe, saldosPorCliente } from "@/lib/deuda";
import { opCoincide } from "@/lib/panel-filtros";
import { agenciasDeClientes } from "@/lib/clientes";
import { codigoNoCorregir, type OpCorregible } from "@/lib/corregir-venta";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

const CLIENTE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const venta = () =>
  mockCreateOp({
    evento: "Adiós Apache",
    comprador_alias: "Grupo 8",
    vendedor_alias: "Nacho",
    monto: 800_000,
    fee: 180_000,
    moneda: "ARS",
    ticket_id: null,
    fecha_evento: "2026-12-20",
    notas: null,
    cuenta_debitar: null,
    tipo: "operacion",
    cliente_id: CLIENTE,
  });

describe("de punta a punta (base demo, mismas reglas que la API)", () => {
  it("solo se entrega sin pago con el proveedor pago y la entrada en mano", () => {
    const op = venta();
    expect(mockApplyAction(op.id, { action: "pedir_pago" }).ok).toBe(true);
    expect(mockApplyAction(op.id, { action: "entregar_sin_pago" })).toMatchObject({
      ok: false,
      status: 409,
      error: "Primero marcá «Pago al proveedor»",
    });
    expect(mockApplyAction(op.id, { action: "proveedor", done: true }).ok).toBe(true);
    expect(mockApplyAction(op.id, { action: "entregar_sin_pago" })).toMatchObject({
      ok: false,
      error: "Primero marcá «Entrada del proveedor»",
    });
    expect(op.cerrada_at).toBeNull();
  });

  it("entrega, el cliente avisa que pagó, se verifica y deja de deber", () => {
    const op = venta();
    mockApplyAction(op.id, { action: "pedir_pago" });
    mockApplyAction(op.id, { action: "proveedor", done: true });
    mockApplyAction(op.id, { action: "entrada", done: true });

    // La entrega normal sigue pidiendo el pago.
    expect(mockApplyAction(op.id, { action: "cerrar", done: true })).toMatchObject({ ok: false, status: 409 });

    expect(mockApplyAction(op.id, { action: "entregar_sin_pago" }).ok).toBe(true);
    expect(op.cerrada_at).not.toBeNull();
    expect(op.pago_confirmado_at).toBeNull();
    expect(etapaDe(op)).toBe("entregada_con_deuda");
    expect(estadoPublicoDe(op)).toBe("entregada_pago_pendiente");
    expect(debe(op)).toBe(true);
    // No se marca dos veces.
    expect(mockApplyAction(op.id, { action: "entregar_sin_pago" }).ok).toBe(false);
    // Entregada no se cancela.
    expect(mockApplyAction(op.id, { action: "cancelar" }).ok).toBe(false);

    // El cliente toca "Ya pagué".
    expect(clientePuedeInformarPago(op)).toBe(true);
    expect(mockClienteInformarPago(op.id, CLIENTE).ok).toBe(true);
    expect(estadoPublicoDe(op)).toBe("entregada_verificando_pago");
    expect(etapaDe(op)).toBe("entregada_con_deuda");
    expect(debe(op)).toBe(true);

    // El equipo lo ve en el banco.
    expect(mockApplyAction(op.id, { action: "pago", done: true }).ok).toBe(true);
    expect(etapaDe(op)).toBe("entregada");
    expect(estadoPublicoDe(op)).toBe("entregada");
    expect(debe(op)).toBe(false);
  });

  it("se deshace desmarcando la entrega: vuelve a esperar el pago", () => {
    const op = venta();
    mockApplyAction(op.id, { action: "pedir_pago" });
    mockApplyAction(op.id, { action: "proveedor", done: true });
    mockApplyAction(op.id, { action: "entrada", done: true });
    mockApplyAction(op.id, { action: "entregar_sin_pago" });
    expect(mockApplyAction(op.id, { action: "cerrar", done: false }).ok).toBe(true);
    expect(op.cerrada_at).toBeNull();
    expect(etapaDe(op)).toBe("esperando_pago");
    expect(debe(op)).toBe(false);
  });
});

describe("dónde se ve en el Panel", () => {
  const base = {
    status: "esperando_entrada",
    tipo: "operacion",
    confirmada_at: "x",
    pago_pedido_at: "2026-12-16T11:00:00Z",
    pago_proveedor_at: "x",
    entrada_recibida_at: "x",
    pago_confirmado_at: null,
    cerrada_at: null,
    monto: 800_000,
    moneda: "ARS",
    comprador_alias: "Grupo 8",
    cliente_id: null,
    cliente_email: null,
  };
  const conDeuda = { ...base, cerrada_at: "x" } as unknown as Operacion;
  const pagada = { ...base, cerrada_at: "x", pago_confirmado_at: "x" } as unknown as Operacion;
  const ahora = new Date("2026-12-16T12:00:00Z");

  it("«Ver entregas sin pago» trae solo las que deben", () => {
    expect(opCoincide(conDeuda, { filtro: "entregada_con_deuda" }, ahora)).toBe(true);
    expect(opCoincide(pagada, { filtro: "entregada_con_deuda" }, ahora)).toBe(false);
    expect(opCoincide(base as unknown as Operacion, { filtro: "entregada_con_deuda" }, ahora)).toBe(false);
  });

  it("con deuda sigue en curso y no está entre las entregadas", () => {
    expect(opCoincide(conDeuda, { filtro: "en_curso" }, ahora)).toBe(true);
    expect(opCoincide(conDeuda, { filtro: "cerradas" }, ahora)).toBe(false);
    expect(opCoincide(pagada, { filtro: "cerradas" }, ahora)).toBe(true);
  });

  it("la tabla por cliente suma lo que debe y lo que pagó", () => {
    const [g8] = saldosPorCliente([conDeuda, { ...pagada, monto: 300_000 } as Operacion]);
    expect(g8).toMatchObject({
      nombre: "Grupo 8",
      saldos: [{ moneda: "ARS", pagado: 300_000, debe: 800_000, operacionesConDeuda: 1 }],
    });
  });
});

describe("Clientes: la agencia y su gente muestran lo que deben", () => {
  const r = agenciasDeClientes({
    orgs: [{ id: "o1", nombre: "Viajes del Sur", tipo: null, cuit: null, fusionada_en: null }],
    miembros: [{ user_id: "u1", organizacion_id: "o1", rol: "admin", nombre: "Ana", email: "ana@x.com" }],
    cuentas: [{ id: "u1", nombre: "Ana", email: "ana@x.com", solicitudId: "s1", revocada: false }],
    ops: [
      { cliente_id: "u1", cliente_email: null, organizacion_id: "o1", monto: 800, moneda: "ARS", status: "esperando_entrada", created_at: "2026-12-01", cerrada_at: "x", pago_confirmado_at: null },
      { cliente_id: "u1", cliente_email: null, organizacion_id: "o1", monto: 50, moneda: "USD", status: "esperando_entrada", created_at: "2026-12-02", cerrada_at: "x", pago_confirmado_at: "x" },
      // Cancelada: no cuenta aunque haya quedado entregada sin pago.
      { cliente_id: "u1", cliente_email: null, organizacion_id: "o1", monto: 999, moneda: "ARS", status: "cancelada", created_at: "2026-12-03", cerrada_at: "x", pago_confirmado_at: null },
    ],
  });

  it("solo lo entregado sin pago", () => {
    expect(r.agencias[0].debe).toEqual([{ moneda: "ARS", total: 800 }]);
    expect(r.agencias[0].personas[0].debe).toEqual([{ moneda: "ARS", total: 800 }]);
  });
});

describe("corregir una venta con deuda (misma regla que la migración 0063)", () => {
  const venta = {
    tipo: "operacion",
    status: "esperando_entrada",
    cantidad: 2,
    monto: 800,
    fee: 100,
    moneda: "ARS",
    pago_proveedor_at: null,
    entrada_recibida_at: "x",
    pago_confirmado_at: null,
    pago_informado_at: null,
    cerrada_at: "x",
  } as unknown as OpCorregible;
  const importes = { cantidad: 2, monto: 900, fee: 100, moneda: "ARS" as const };

  it("se puede mientras no esté paga", () => {
    expect(codigoNoCorregir(venta, 0, importes)).toBeNull();
  });

  it("con un pago registrado, no", () => {
    expect(codigoNoCorregir({ ...venta, pago_confirmado_at: "x" }, 0, importes)).toBe("entregada");
    expect(codigoNoCorregir({ ...venta, pago_informado_at: "x" }, 0, importes)).toBe("entregada");
  });
});
