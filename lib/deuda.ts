// Deuda de clientes (TKT-34). El cliente siempre paga antes; la excepción es
// «Entregada sin pago», que marca el equipo. Esa operación queda debiendo
// hasta que se verifica el pago. No hay cuenta corriente: la deuda es la suma
// de esas operaciones, por moneda (no se convierte entre pesos y dólares).

import type { Moneda, Operacion } from "./operaciones";

export type OpSaldo = Pick<Operacion, "status" | "monto" | "moneda" | "pago_confirmado_at" | "cerrada_at"> &
  Partial<Pick<Operacion, "reembolso_at" | "reembolsado_at">>;

/** Se le entregó la entrada y todavía no pagó. */
export function debe(op: OpSaldo): boolean {
  return op.status !== "cancelada" && !!op.cerrada_at && !op.pago_confirmado_at && !op.reembolso_at;
}

/** Pagó y la plata no se devolvió. */
function pagada(op: OpSaldo): boolean {
  return op.status !== "cancelada" && !!op.pago_confirmado_at && !op.reembolsado_at;
}

export type Saldo = { moneda: Moneda; pagado: number; debe: number; operacionesConDeuda: number };

/** Lo pagado y lo adeudado, por moneda. Sirve para un cliente o para todos. */
export function saldos(ops: OpSaldo[]): Saldo[] {
  const por = new Map<Moneda, Saldo>();
  for (const op of ops) {
    const moneda = op.moneda || "USD";
    const s = por.get(moneda) ?? { moneda, pagado: 0, debe: 0, operacionesConDeuda: 0 };
    const monto = Number(op.monto || 0);
    if (pagada(op)) s.pagado += monto;
    if (debe(op)) {
      s.debe += monto;
      s.operacionesConDeuda += 1;
    }
    por.set(moneda, s);
  }
  return Array.from(por.values()).filter((s) => s.pagado > 0 || s.debe > 0);
}

// ---- Por cliente ------------------------------------------------------------
// La mayoría de las ventas se cargan a mano para clientes sin cuenta en la web
// (solo tienen el nombre: "Grupo 8", "Elio"). Por eso el cliente se reconoce
// por su cuenta, si tiene; si no, por su email; si no, por el nombre cargado
// (sin mayúsculas, acentos ni espacios de más).

export type OpDeCliente = OpSaldo &
  Pick<Operacion, "comprador_alias" | "cliente_id" | "cliente_email">;

export type SaldoCliente = {
  clave: string;
  nombre: string;
  // Para abrir sus pedidos en el panel.
  cliente_id: string | null;
  cliente_email: string | null;
  saldos: Saldo[];
};

const normalizar = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

export function claveCliente(op: Pick<Operacion, "comprador_alias" | "cliente_id" | "cliente_email">): string | null {
  if (op.cliente_id) return `id:${op.cliente_id}`;
  if (op.cliente_email?.trim()) return `email:${op.cliente_email.trim().toLowerCase()}`;
  if (op.comprador_alias?.trim()) return `nombre:${normalizar(op.comprador_alias)}`;
  return null;
}

/**
 * Lo que pagó y lo que debe cada cliente, por moneda. Solo los que tienen algo
 * pagado o adeudado; primero los que deben más.
 */
export function saldosPorCliente(ops: OpDeCliente[]): SaldoCliente[] {
  const grupos = new Map<string, { nombre: string; id: string | null; email: string | null; ops: OpDeCliente[] }>();
  for (const op of ops) {
    const clave = claveCliente(op);
    if (!clave) continue;
    const g = grupos.get(clave) ?? {
      nombre: op.comprador_alias?.trim() || op.cliente_email || "Cliente",
      id: op.cliente_id ?? null,
      email: op.cliente_email ?? null,
      ops: [],
    };
    g.ops.push(op);
    grupos.set(clave, g);
  }
  const mayorDeuda = (s: Saldo[]) => s.reduce((m, x) => Math.max(m, x.debe), 0);
  const mayorPago = (s: Saldo[]) => s.reduce((m, x) => Math.max(m, x.pagado), 0);
  return Array.from(grupos.entries())
    .map(([clave, g]) => ({
      clave,
      nombre: g.nombre,
      cliente_id: g.id,
      cliente_email: g.email,
      saldos: saldos(g.ops),
    }))
    .filter((c) => c.saldos.length > 0)
    .sort(
      (a, b) =>
        mayorDeuda(b.saldos) - mayorDeuda(a.saldos) ||
        mayorPago(b.saldos) - mayorPago(a.saldos) ||
        a.nombre.localeCompare(b.nombre, "es")
    );
}

/** El total adeudado por moneda, y en cuántas operaciones. */
export function deudaTotal(ops: OpSaldo[]): Saldo[] {
  return saldos(ops).filter((s) => s.debe > 0);
}

// ---- Lo que ve el cliente ----------------------------------------------------
// TKT-34: el cliente ve solo lo que debe: lo que le entregamos sin que pague.
// Si ya avisó que pagó está en verificación y no se cuenta. Sin deuda, vacío
// (y la pantalla no muestra nada).
export function deudaDelCliente(pedidos: { estado: string; monto: number | null; moneda: Moneda | null }[]) {
  const por = new Map<Moneda, number>();
  for (const p of pedidos) {
    if (p.estado !== "entregada_pago_pendiente" || p.monto == null || !p.moneda) continue;
    por.set(p.moneda, (por.get(p.moneda) ?? 0) + p.monto);
  }
  return Array.from(por.entries())
    .filter(([, debe]) => debe > 0)
    .map(([moneda, debe]) => ({ moneda, debe }));
}
