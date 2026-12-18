import { expect, it } from "vitest";
import { filtroConsultas } from "./alcance-pedidos";
it("mantiene el alcance de la organización y excluye convertidas y cierres de más de 30 días", () => {
  const filtro = filtroConsultas("cliente_id.eq.a,organizacion_id.eq.b", Date.parse("2026-04-01T00:00:00Z"));
  expect(filtro).toContain("and(or(cliente_id.eq.a,organizacion_id.eq.b),or(");
  expect(filtro).toContain("updated_at.gte.2026-03-02T00:00:00.000Z");
  expect(filtro).not.toContain("convertida");
});
