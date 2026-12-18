import { expect, it } from "vitest";
import { incluirPendientes } from "./pendientes-panel";
import { deudaTotal } from "./deuda";

it("incluye la deuda anterior a las últimas mil y evita duplicados", () => {
  const op = { id: "vieja", status: "esperando_entrada" as const, created_at: "2025", cerrada_at: "2025", pago_confirmado_at: null, monto: 300, moneda: "USD" as const };
  const ultimas = Array.from({ length: 1000 }, (_, i) => ({ ...op, id: String(i), created_at: "2026", pago_confirmado_at: "2026" }));
  const todas = incluirPendientes([op, ...ultimas].slice(1), [op, ultimas[0]]);
  expect(todas).toHaveLength(1001);
  expect(deudaTotal(todas)[0].debe).toBe(300);
});
