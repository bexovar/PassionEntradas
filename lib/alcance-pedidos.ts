export const LIMITE_PEDIDOS = 200;

// Una consulta convertida ya aparece como pedido. Las demás cerradas duran 30 días.
export function filtroConsultas(deQuien: string, ahora = Date.now()): string {
  const haceUnMes = new Date(ahora - 30 * 86400_000).toISOString();
  return `and(or(${deQuien}),or(estado.in.(pendiente,cotizada),and(estado.in.(cancelada,descartada,rechazada),updated_at.gte.${haceUnMes})))`;
}
