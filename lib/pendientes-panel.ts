// No perder una deuda o un pago al proveedor cuando sale de la página inicial.
export function incluirPendientes<T extends { id: string; created_at: string }>(recientes: T[], pendientes: T[]): T[] {
  const porId = new Map(recientes.map(o => [o.id, o]));
  for (const op of pendientes) porId.set(op.id, op);
  return Array.from(porId.values()).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}
