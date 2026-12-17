// TKT-34: «Entregada sin pago». El equipo le manda la entrada a un cliente de
// confianza antes de que pague; queda debiendo hasta que se verifica el pago.
import { describe, expect, it } from "vitest";
import {
  ETAPAS_PANEL,
  etapaDe,
  motivoBloqueo,
  motivoNoEntregarSinPago,
  pasoSiguiente,
  puedeEntregarSinPago,
  puedeMarcar,
  puedePedirPago,
  type OpEtapa,
} from "@/lib/etapas";
import { clientePuedeCancelar, clientePuedeInformarPago, estadoPublicoDe, pasosCliente, semaforoDe } from "@/lib/operaciones";
import { avisoDeCambio } from "@/lib/notificaciones";
import { motivoNoEditarImportes, type OpCorregible } from "@/lib/corregir-venta";
import { debe, deudaDelCliente, deudaTotal, saldos, saldosPorCliente, type OpDeCliente, type OpSaldo } from "@/lib/deuda";
import { movimientoDeStock } from "@/lib/stock";
import { parcheOptimista } from "@/lib/estado-local";
import { fichasDeClientes } from "@/lib/clientes";

const base = {
  status: "esperando_entrada" as const,
  tipo: "operacion" as const,
  confirmada_at: "2026-12-14T10:00:00Z",
  pago_pedido_at: "2026-12-14T10:00:00Z",
  pago_informado_at: null as string | null,
  pago_confirmado_at: null as string | null,
  pago_proveedor_at: null as string | null,
  entrada_recibida_at: null as string | null,
  cerrada_at: null as string | null,
  monto: 800_000,
  moneda: "ARS" as const,
  fecha_evento: "2026-12-20",
};
const conProveedor = { ...base, pago_proveedor_at: "x", entrada_recibida_at: "x" };
const sinPago = { ...conProveedor, cerrada_at: "x" };

describe("marcar «Entregada sin pago»", () => {
  it("se puede con el proveedor pago y la entrada en mano, sin pago verificado", () => {
    expect(puedeEntregarSinPago(conProveedor)).toBe(true);
    expect(motivoNoEntregarSinPago(conProveedor)).toBeNull();
  });

  it("la entrega normal sigue pidiendo el pago verificado", () => {
    expect(puedeMarcar(conProveedor, "cerrar")).toBe(false);
    expect(motivoBloqueo(conProveedor, "cerrar", true)).toBe("Primero marcá «Pago verificado»");
  });

  it("pide lo mismo que la entrega: proveedor pago y entrada", () => {
    expect(motivoNoEntregarSinPago(base)).toBe("Primero marcá «Pago al proveedor»");
    expect(motivoNoEntregarSinPago({ ...base, pago_proveedor_at: "x" })).toBe("Primero marcá «Entrada del proveedor»");
  });

  it("no aplica con el pago ya verificado, ni cancelada, ni en reembolso, ni ya entregada", () => {
    expect(puedeEntregarSinPago({ ...conProveedor, pago_confirmado_at: "x" })).toBe(false);
    expect(puedeEntregarSinPago({ ...conProveedor, status: "cancelada" })).toBe(false);
    expect(puedeEntregarSinPago({ ...conProveedor, reembolso_at: "x" })).toBe(false);
    expect(puedeEntregarSinPago(sinPago)).toBe(false);
  });

  it("un pedido de la tienda sin confirmar no se entrega sin pago", () => {
    const pedido: OpEtapa = { ...conProveedor, tipo: "pedido", confirmada_at: null, entrada_recibida_at: null, pago_proveedor_at: null };
    expect(puedeEntregarSinPago(pedido)).toBe(false);
  });
});

describe("entregada con deuda", () => {
  it("en el panel: «Entregada · cliente debe», fuera de las ocho etapas, y lo que sigue es verificar el pago", () => {
    expect(etapaDe(sinPago)).toBe("entregada_con_deuda");
    expect(ETAPAS_PANEL.some((e) => (e.key as string) === "entregada_con_deuda")).toBe(false);
    expect(pasoSiguiente(sinPago)).toBe("pago");
    // Ya ve que debe: "Pedir el pago" no aplica.
    expect(puedePedirPago(sinPago)).toBe(false);
    expect(etapaDe({ ...sinPago, pago_informado_at: "x" })).toBe("entregada_con_deuda");
  });

  it("el cliente la ve entregada con el pago pendiente y puede tocar «Ya pagué» una vez", () => {
    expect(estadoPublicoDe(sinPago)).toBe("entregada_pago_pendiente");
    expect(pasosCliente("entregada_pago_pendiente")?.map((p) => p.estado)).toEqual(["hecho", "actual", "hecho"]);
    expect(clientePuedeInformarPago(sinPago)).toBe(true);
    // Avisó que pagó: ve que lo estamos verificando; el panel sigue marcando la deuda.
    const informada = { ...sinPago, pago_informado_at: "x" };
    expect(estadoPublicoDe(informada)).toBe("entregada_verificando_pago");
    expect(pasosCliente("entregada_verificando_pago")?.map((p) => `${p.label}:${p.estado}`)).toEqual([
      "Confirmado:hecho",
      "Verificando el pago:actual",
      "Entregada:hecho",
    ]);
    expect(clientePuedeInformarPago(informada)).toBe(false);
    expect(avisoDeCambio(sinPago, informada)).toBeNull();
    expect(debe(informada)).toBe(true);
    expect(clientePuedeCancelar(sinPago)).toBe(false);
  });

  it("le avisa que tiene la entrada, y al pagar no le vuelve a avisar", () => {
    expect(avisoDeCambio(conProveedor, sinPago)).toBe("entregada");
    expect(avisoDeCambio(sinPago, { ...sinPago, pago_confirmado_at: "x" })).toBeNull();
  });

  it("no queda en verde mientras debe", () => {
    expect(semaforoDe(sinPago)).not.toBe("verde");
    expect(semaforoDe({ ...sinPago, pago_confirmado_at: "x" })).toBe("verde");
  });

  it("se puede corregir mientras no esté paga", () => {
    const corregible = { ...sinPago, fee: 0, cantidad: 2 } as unknown as OpCorregible;
    expect(motivoNoEditarImportes(corregible)).toBeNull();
    expect(motivoNoEditarImportes({ ...corregible, pago_confirmado_at: "x" })).toBe("Ya se entregó: no se puede editar");
  });

  it("al verificar el pago pasa a «Entregada» y deja de deber", () => {
    const pagada = { ...sinPago, pago_confirmado_at: "x" };
    expect(etapaDe(pagada)).toBe("entregada");
    expect(estadoPublicoDe(pagada)).toBe("entregada");
    expect(debe(pagada)).toBe(false);
  });
});

describe("saldos", () => {
  it("suma lo pagado y lo adeudado por moneda, sin mezclar pesos y dólares", () => {
    const ops: OpSaldo[] = [
      { ...sinPago },
      { ...sinPago, monto: 500 , moneda: "USD" },
      { ...base, monto: 300_000, pago_confirmado_at: "x", cerrada_at: "x" },
      { ...sinPago, monto: 999, status: "cancelada" },
      { ...base, monto: 777 }, // sin entregar ni pagar: no es deuda
    ];
    expect(saldos(ops)).toEqual([
      { moneda: "ARS", pagado: 300_000, debe: 800_000, operacionesConDeuda: 1 },
      { moneda: "USD", pagado: 0, debe: 500, operacionesConDeuda: 1 },
    ]);
  });
});

describe("por cliente (TKT-34)", () => {
  const venta = (o: Partial<OpDeCliente>): OpDeCliente => ({
    status: "esperando_entrada",
    monto: 100,
    moneda: "ARS",
    pago_confirmado_at: null,
    cerrada_at: null,
    comprador_alias: null,
    cliente_id: null,
    cliente_email: null,
    ...o,
  });

  it("las ventas a mano se agrupan por el nombre, sin mayúsculas, acentos ni espacios de más", () => {
    const r = saldosPorCliente([
      venta({ comprador_alias: "Grupo 8", cerrada_at: "x", monto: 800_000 }),
      venta({ comprador_alias: " grupo  8 ", pago_confirmado_at: "x", monto: 300_000 }),
      venta({ comprador_alias: "Elío", pago_confirmado_at: "x", monto: 50 }),
      venta({ comprador_alias: "Elio", monto: 999 }), // sin pagar ni entregar: no suma
      venta({ comprador_alias: null }), // sin cliente: afuera
    ]);
    expect(r.map((c) => [c.nombre, c.saldos[0].pagado, c.saldos[0].debe])).toEqual([
      ["Grupo 8", 300_000, 800_000],
      ["Elío", 50, 0],
    ]);
  });

  it("con cuenta se agrupa por la cuenta aunque cambie el nombre cargado", () => {
    const r = saldosPorCliente([
      venta({ cliente_id: "u1", comprador_alias: "Ana", cerrada_at: "x" }),
      venta({ cliente_id: "u1", comprador_alias: "Ana Pérez", pago_confirmado_at: "x" }),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ cliente_id: "u1", saldos: [{ moneda: "ARS", pagado: 100, debe: 100 }] });
  });

  it("el total con deuda solo trae las monedas que deben", () => {
    expect(deudaTotal([venta({ cerrada_at: "x", moneda: "USD", monto: 500 }), venta({ pago_confirmado_at: "x" })])).toEqual([
      { moneda: "USD", pagado: 0, debe: 500, operacionesConDeuda: 1 },
    ]);
  });
});

describe("lo que ve el cliente en Mis pedidos (TKT-34)", () => {
  it("solo lo entregado sin pago, por moneda; lo que avisó que pagó no cuenta", () => {
    expect(
      deudaDelCliente([
        { estado: "entregada", monto: 300, moneda: "ARS" },
        { estado: "pago_recibido", monto: 100, moneda: "ARS" },
        { estado: "entregada_pago_pendiente", monto: 800, moneda: "ARS" },
        { estado: "entregada_pago_pendiente", monto: 50, moneda: "USD" },
        { estado: "listo_para_pagar", monto: 70, moneda: "USD" },
        { estado: "entregada_verificando_pago", monto: 999, moneda: "ARS" },
        { estado: "cancelada", monto: 999, moneda: "ARS" },
      ])
    ).toEqual([
      { moneda: "ARS", debe: 800 },
      { moneda: "USD", debe: 50 },
    ]);
  });

  it("si no debe nada, no hay nada que mostrar", () => {
    expect(
      deudaDelCliente([
        { estado: "entregada", monto: 300, moneda: "ARS" },
        { estado: "listo_para_pagar", monto: 70, moneda: "USD" },
      ])
    ).toEqual([]);
  });
});

describe("la acción «entregar_sin_pago» (TKT-34)", () => {
  it("no mueve stock y en pantalla marca la entrega sin tocar el pago", () => {
    const op = { ...conProveedor, confirmada_at: "x" } as never;
    expect(movimientoDeStock({ action: "entregar_sin_pago" }, op, op)).toBeNull();
    expect(parcheOptimista(op, { action: "entregar_sin_pago" }, "t")).toEqual({ cerrada_at: "t", cerrada_por: null });
  });

  it("la ficha de Clientes muestra lo que debe la persona", () => {
    const [f] = fichasDeClientes(
      [{ id: "u1", nombre: "Ana", email: "ana@x.com", solicitudId: "s", revocada: false }],
      [
        { cliente_id: "u1", cliente_email: null, monto: 800, moneda: "ARS", status: "esperando_entrada", created_at: "2026-12-01", cerrada_at: "x", pago_confirmado_at: null },
        { cliente_id: "u1", cliente_email: null, monto: 300, moneda: "ARS", status: "esperando_entrada", created_at: "2026-12-02", cerrada_at: "x", pago_confirmado_at: "x" },
      ]
    );
    expect(f.debe).toEqual([{ moneda: "ARS", total: 800 }]);
  });
});
