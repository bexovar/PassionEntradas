import { expect, it } from "vitest";
import { vi } from "vitest";
import { GET } from "@/app/api/operaciones/export/route";

vi.mock("@/lib/mock-db", () => ({
  isMock: () => true,
  mockListOps: () => [{ code: "A", evento: "-texto", monto: 290000, fee: "-30000", moneda: "ARS" }],
}));

it("exporta la pérdida numérica y mantiene el escape en el texto", async () => {
  const csv = await (await GET()).text();
  const fila = csv.split("\r\n")[1].split(",");
  expect(fila[1]).toBe("'-texto");
  expect(fila[5]).toBe("-30000");
});
