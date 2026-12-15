import { beforeEach, describe, expect, it, vi } from "vitest";

// El alta refresca la caché de la tienda: fuera de Next no hay caché.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { POST } from "@/app/api/tickets/route";
import { mockListManual } from "@/lib/mock-db";
import { buildEvents, type Ticket } from "@/lib/tickets";

// Un evento puede tener el mismo sector más de una vez: el mismo sector
// comprado a otro costo o vendido con otra ganancia. Antes el alta lo
// rechazaba con "El sector … está repetido".
const alta = (sectores: unknown[]) =>
  POST(
    new Request("http://localhost/api/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticket: {
          evento: "Final de prueba",
          competicion: "Copa de prueba",
          ciudad: "Buenos Aires",
          fecha: "2027-03-10",
          sectores,
        },
      }),
    })
  );

describe("sectores con el mismo nombre en un evento", () => {
  beforeEach(() => {
    process.env.MOCK_DATA = "1";
    (globalThis as { __passionMockDb?: unknown }).__passionMockDb = undefined;
  });

  it("se publican como entradas separadas, cada una con su costo, ganancia y stock", async () => {
    const res = await alta([
      { categoria: "Platea", moneda: "USD", costo: "100", comision: "50", stock: "4" },
      { categoria: "Platea", moneda: "USD", costo: "120", comision: "40", stock: "2" },
      // Mismo nombre escrito distinto: también vale.
      { categoria: "platea ", moneda: "USD", costo: "120", comision: "30", stock: "1" },
    ]);
    expect(res.status).toBe(201);

    const plateas = mockListManual()
      .filter((t) => t.evento === "Final de prueba")
      .map((t) => [t.categoria, Number(t.precio_costo), Number(t.precio_final), t.stock]);
    expect(plateas).toEqual(
      expect.arrayContaining([
        ["Platea", 100, 150, 4],
        ["Platea", 120, 160, 2],
        ["platea", 120, 150, 1],
      ])
    );
    expect(plateas).toHaveLength(3);
  });

  it("la tienda los lista por separado, del más barato al más caro", async () => {
    await alta([
      { categoria: "Platea", moneda: "USD", costo: "120", comision: "40", stock: "2" },
      { categoria: "Platea", moneda: "USD", costo: "100", comision: "50", stock: "4" },
    ]);
    const filas = mockListManual().filter((t) => t.evento === "Final de prueba");
    const [ev] = buildEvents(filas.map((t) => ({ ...t, estado: "book" }) as unknown as Ticket));
    expect(ev.ubicaciones.map((u) => [u.categoria, Number(u.precio_final)])).toEqual([
      ["Platea", 150],
      ["Platea", 160],
    ]);
    // Dos filas distintas: el carrito y los pedidos van por id, no por nombre.
    expect(new Set(ev.ubicaciones.map((u) => u.id)).size).toBe(2);
  });

  it("un sector vacío sigue sin poder cargarse", async () => {
    const res = await alta([
      { categoria: "Platea", moneda: "USD", costo: "100", comision: "50", stock: "1" },
      { categoria: "  ", moneda: "USD", costo: "100", comision: "50", stock: "1" },
    ]);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("El sector es obligatorio (sector 2)");
  });
});
