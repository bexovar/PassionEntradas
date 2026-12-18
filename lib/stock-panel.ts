import type { TicketFull } from "./tickets";

type StockPropio = { stock: number; vendidas: number; sin_cubrir: number };

// No confundir una fila ausente (paginación o alta concurrente) con cero ventas.
export function conStockPropio(t: TicketFull, s?: StockPropio): TicketFull {
  if (!s) return { ...t, vendidas: undefined, sin_cubrir: undefined };
  return { ...t, stock: s.stock, vendidas: s.vendidas, sin_cubrir: s.sin_cubrir };
}
