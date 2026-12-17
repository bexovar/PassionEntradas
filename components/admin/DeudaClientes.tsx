"use client";

import { useMemo, useState } from "react";
import { deudaTotal, saldosPorCliente, type OpDeCliente, type Saldo, type SaldoCliente } from "@/lib/deuda";
import { formatMonto, type Moneda } from "@/lib/operaciones";

// Deuda de clientes (TKT-34), en el Panel. Arriba, el total que está entregado
// sin cobrar; abajo, por cliente, lo que pagó y lo que debe. El cliente
// siempre paga antes: la deuda sale solo de «Entregada sin pago», que marca el
// equipo.

const monto = (n: number, m: Moneda) => formatMonto(n, m, { sinDecimales: true });

function montos(s: Saldo[], campo: "pagado" | "debe"): string {
  const conValor = s.filter((x) => x[campo] > 0);
  if (conValor.length === 0) return "—";
  return conValor.map((x) => monto(x[campo], x.moneda)).join(" + ");
}

export default function DeudaClientes({
  ops,
  activa,
  onVerDeuda,
  onVerCliente,
}: {
  ops: OpDeCliente[];
  // La lista del Panel está filtrada por las entregadas con deuda.
  activa: boolean;
  onVerDeuda: () => void;
  onVerCliente: (c: SaldoCliente) => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const total = useMemo(() => deudaTotal(ops), [ops]);
  const clientes = useMemo(() => saldosPorCliente(ops), [ops]);
  const conDeuda = clientes.filter((c) => c.saldos.some((s) => s.debe > 0)).length;
  const entregas = total.reduce((n, s) => n + s.operacionesConDeuda, 0);
  const debe = entregas > 0;

  return (
    <section
      aria-label="Deuda de clientes"
      className={`card-shadow mb-4 overflow-hidden rounded-2xl bg-white ${debe ? "ring-1 ring-[#B91C1C]/30" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Deuda de clientes</p>
          {debe ? (
            <p className="font-body text-lg font-extrabold leading-tight tabular-nums tracking-tight text-[#B91C1C]">
              {total.map((s) => monto(s.debe, s.moneda)).join(" + ")}
              <span className="block text-[11px] font-medium text-muted">
                {entregas === 1 ? "1 entrega sin pago" : `${entregas} entregas sin pago`} ·{" "}
                {conDeuda === 1 ? "1 cliente" : `${conDeuda} clientes`}
              </span>
            </p>
          ) : (
            <p className="text-sm font-semibold text-ink">
              Nadie debe
              <span className="block text-[11px] font-normal text-muted">No hay entregas sin pago.</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {debe && (
            <button
              type="button"
              onClick={onVerDeuda}
              aria-pressed={activa}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activa
                  ? "bg-[#B91C1C] text-white hover:bg-[#991B1B]"
                  : "border border-[#B91C1C]/40 text-[#B91C1C] hover:bg-[#B91C1C]/5"
              }`}
            >
              {activa ? "Ver todas" : "Ver entregas sin pago"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setAbierta((v) => !v)}
            aria-expanded={abierta}
            aria-controls="saldos-por-cliente"
            className="rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-medium text-[#4A4E5E] transition-colors hover:bg-canvas"
          >
            {abierta ? "Ocultar clientes" : "Por cliente"}
          </button>
        </div>
      </div>

      {abierta && (
        <div id="saldos-por-cliente" className="border-t border-dashed border-line">
          {clientes.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted">Todavía no hay pagos ni deudas para mostrar.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                  <th className="px-4 py-2 font-bold">Cliente</th>
                  <th className="px-2 py-2 text-right font-bold">Pagó</th>
                  <th className="px-2 py-2 text-right font-bold">Debe</th>
                  <th className="px-4 py-2" aria-label="Acciones" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {clientes.map((c) => {
                  const debeAlgo = c.saldos.some((s) => s.debe > 0);
                  return (
                    <tr key={c.clave}>
                      <td className="px-4 py-2 font-medium text-ink [overflow-wrap:anywhere]">
                        {c.nombre}
                        {c.cliente_email && c.cliente_email !== c.nombre && (
                          <span className="block text-[11px] font-normal text-muted">{c.cliente_email}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-[#4A4E5E]">
                        {montos(c.saldos, "pagado")}
                      </td>
                      <td
                        className={`whitespace-nowrap px-2 py-2 text-right tabular-nums ${
                          debeAlgo ? "font-bold text-[#B91C1C]" : "text-muted"
                        }`}
                      >
                        {montos(c.saldos, "debe")}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => onVerCliente(c)}
                          className="whitespace-nowrap text-xs font-semibold text-brand hover:underline"
                        >
                          Ver pedidos
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
