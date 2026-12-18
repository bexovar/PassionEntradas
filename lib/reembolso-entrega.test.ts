import { expect, it } from "vitest";
import { sePuedeFacturar, type Operacion } from "./operaciones";
import { pendienteDeOp } from "./recordatorios";

it.each([null, "2026-12-18"])("no pide entregar ni facturar durante o después del reembolso (%s)", fin => {
  const op = { fecha_evento: "2026-12-19", pago_confirmado_at: "2026-12-17", reembolso_at: "2026-12-18", reembolsado_at: fin } as Operacion;
  expect(pendienteDeOp(op, new Date("2026-12-18T12:00:00Z"))).toBeNull();
  expect(sePuedeFacturar(op)).toBe(false);
});
