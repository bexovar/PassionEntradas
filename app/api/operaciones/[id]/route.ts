import { NextResponse } from "next/server";
import { createServerSupabase, createAdminSupabase } from "@/lib/supabase/server";
import { getRol } from "@/lib/auth";
import {
  isMock,
  mockDeleteOp,
  mockFacturaDeOperacion,
  mockListItems,
  mockListOps,
  mockUpdateOp,
} from "@/lib/mock-db";
import { formatFecha, formatMonto, type Moneda } from "@/lib/operaciones";
import { actorDe, actorDemo, registrarActividad, type Actor, type NuevaActividad } from "@/lib/actividad";
import {
  actividadEliminacion,
  errorDeImportes,
  motivoNoCambiarCantidad,
  motivoNoEditarImportes,
  motivoNoEliminar,
  parseImportesBody,
  type Importes,
  type OpCorregible,
  type VentaEliminada,
} from "@/lib/corregir-venta";

// Columnas que deciden si una venta se puede corregir (lib/corregir-venta).
const COLUMNAS_CORREGIR =
  "tipo, status, monto, fee, cantidad, moneda, pago_confirmado_at, pago_proveedor_at, entrada_recibida_at, cerrada_at, pago_informado_at, reembolso_at, reembolsado_at, stock_descontado";

// Solo el administrador corrige operaciones. Devuelve el actor (para el
// registro de actividad) o la respuesta de error.
async function soloAdmin(
  accion: string
): Promise<{ actor: Actor | null } | { error: NextResponse }> {
  if (isMock()) return { actor: actorDemo() };
  const supabase = createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  }
  if (getRol(user) !== "administrador") {
    return {
      error: NextResponse.json(
        { error: `Solo el administrador puede ${accion} la operación` },
        { status: 403 }
      ),
    };
  }
  return { actor: actorDe(user) };
}

type Patch = {
  notas?: string | null;
  fecha_evento?: string | null;
  monto?: number;
  fee?: number;
  cantidad?: number;
};

// PATCH /api/operaciones/[id] — edita datos internos de la operación (notas
// del panel y fecha del evento) y, en ventas manuales sin pago, los importes
// cargados con error: cantidad, monto y comisión (TKT-32, reglas en
// lib/corregir-venta). Solo admin; service role.
export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const auth = await soloAdmin("editar");
  if ("error" in auth) return auth.error;
  const actor = auth.actor;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const patch: Patch = {};

  if ("notas" in body) {
    const notas = body.notas == null ? null : String(body.notas).trim().slice(0, 2000);
    patch.notas = notas || null;
  }
  if ("fecha_evento" in body) {
    const fecha = body.fecha_evento ? String(body.fecha_evento) : null;
    if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return NextResponse.json({ error: "Fecha inválida" }, { status: 400 });
    }
    patch.fecha_evento = fecha;
  }
  const importes = parseImportesBody(body);
  if (!importes.ok) {
    return NextResponse.json({ error: importes.error }, { status: 400 });
  }
  Object.assign(patch, importes.patch);
  const tocaImportes = Object.keys(importes.patch).length > 0;

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nada para actualizar" }, { status: 400 });
  }

  if (isMock()) {
    // Valores previos para el registro (mockUpdateOp cambia la fila en el lugar).
    const previa = mockListOps().find((o) => o.id === params.id);
    if (!previa) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
    const antes: Previa = {
      code: previa.code,
      notas: previa.notas,
      fecha_evento: previa.fecha_evento,
      monto: previa.monto,
      fee: previa.fee,
      cantidad: previa.cantidad,
      moneda: previa.moneda,
    };
    if (tocaImportes) {
      const rechazo = chequearImportes(previa, mockListItems(params.id).length, patch);
      if (rechazo) return rechazo;
    }
    const res = mockUpdateOp(params.id, patch);
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    const registro = actividadEdicion(params.id, antes, patch, actor);
    if (registro) await registrarActividad(null, registro);
    return NextResponse.json({
      id: res.op.id,
      notas: res.op.notas,
      fecha_evento: res.op.fecha_evento,
      monto: res.op.monto,
      fee: res.op.fee,
      cantidad: res.op.cantidad,
    });
  }

  const admin = createAdminSupabase();
  // Valores previos: para el registro de actividad y, si se tocan importes,
  // para decidir si se puede. Sin importes, si la lectura falla se registra
  // igual, sin el "antes".
  const { data: antes, error: errAntes } = await admin
    .from("operaciones")
    .select(`code, notas, fecha_evento, ${COLUMNAS_CORREGIR}`)
    .eq("id", params.id)
    .maybeSingle();

  let update = admin.from("operaciones").update(patch).eq("id", params.id);

  if (tocaImportes) {
    if (errAntes) return NextResponse.json({ error: errAntes.message }, { status: 500 });
    if (!antes) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
    const { count, error: errItems } = await admin
      .from("operacion_items")
      .select("id", { count: "exact", head: true })
      .eq("operacion_id", params.id);
    if (errItems) return NextResponse.json({ error: errItems.message }, { status: 500 });
    const rechazo = chequearImportes(antes as unknown as OpCorregible, count ?? 0, patch);
    if (rechazo) return rechazo;
    // Mismas condiciones en el UPDATE: si entre la lectura y acá alguien
    // registró el pago o la canceló, no se pisa.
    update = update
      .eq("tipo", "operacion")
      .neq("status", "cancelada")
      .is("pago_confirmado_at", null)
      .is("pago_informado_at", null)
      .is("cerrada_at", null)
      .is("reembolso_at", null);
  }

  const { data, error } = await update
    .select("id, notas, fecha_evento, monto, fee, cantidad")
    .maybeSingle();

  if (error) {
    // P0001 = RAISE de un trigger (mensaje escrito para humanos); 23514 = check.
    const code = (error as { code?: string }).code;
    if (code === "P0001" || code === "23514") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!data) {
    if (tocaImportes && antes) {
      return NextResponse.json(
        { error: "La operación cambió mientras la editabas; refrescá y probá de nuevo" },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "Operación no encontrada" },
      { status: 404 }
    );
  }

  const registro = actividadEdicion(params.id, (antes as Previa | null) ?? null, patch, actor);
  if (registro) await registrarActividad(admin, registro);

  return NextResponse.json(data);
}

// DELETE /api/operaciones/[id] — elimina una venta manual cancelada que se
// cargó con un error (TKT-32). Borrado real: la operación y lo que cuelga de
// ella (ON DELETE CASCADE). La copia completa queda en Actividad. Solo admin;
// reglas en lib/corregir-venta (motivoNoEliminar).
export async function DELETE(
  _request: Request,
  { params }: { params: { id: string } }
) {
  const auth = await soloAdmin("eliminar");
  if ("error" in auth) return auth.error;
  const actor = auth.actor;

  if (isMock()) {
    const op = mockListOps().find((o) => o.id === params.id);
    if (!op) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
    const motivo = motivoNoEliminar(op as OpCorregible);
    if (motivo) return NextResponse.json({ error: motivo }, { status: 409 });
    if (mockFacturaDeOperacion(params.id)) {
      return NextResponse.json({ error: "Tiene una factura emitida: no se puede eliminar" }, { status: 409 });
    }
    const copia = { ...op };
    mockDeleteOp(params.id);
    await registrarActividad(null, actividadEliminacion(params.id, copia, actor));
    return NextResponse.json({ ok: true, id: params.id });
  }

  const admin = createAdminSupabase();
  const { data: op, error: readErr } = await admin
    .from("operaciones")
    .select(
      `id, code, evento, comprador_alias, vendedor_alias, cliente_id, cliente_email, ticket_id, sector, fecha_evento, notas, cuenta_debitar, created_at, cancelada_at, cancelada_por, ${COLUMNAS_CORREGIR}`
    )
    .eq("id", params.id)
    .maybeSingle();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  if (!op) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });

  const motivo = motivoNoEliminar(op as unknown as OpCorregible);
  if (motivo) return NextResponse.json({ error: motivo }, { status: 409 });

  const { count, error: errFact } = await admin
    .from("facturas")
    .select("id", { count: "exact", head: true })
    .eq("operacion_id", params.id);
  if (errFact) return NextResponse.json({ error: errFact.message }, { status: 500 });
  if ((count ?? 0) > 0) {
    return NextResponse.json({ error: "Tiene una factura emitida: no se puede eliminar" }, { status: 409 });
  }

  // Mismas condiciones en el DELETE: si entre la lectura y acá alguien la
  // reabrió o le registró un pago, no se borra.
  const { data: borradas, error } = await admin
    .from("operaciones")
    .delete()
    .eq("id", params.id)
    .eq("tipo", "operacion")
    .eq("status", "cancelada")
    .is("pago_confirmado_at", null)
    .is("pago_informado_at", null)
    .is("pago_proveedor_at", null)
    .is("entrada_recibida_at", null)
    .is("cerrada_at", null)
    .is("reembolso_at", null)
    .select("id");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!borradas || borradas.length === 0) {
    return NextResponse.json(
      { error: "La operación cambió mientras la eliminabas; refrescá y probá de nuevo" },
      { status: 409 }
    );
  }

  await registrarActividad(admin, actividadEliminacion(params.id, op as unknown as VentaEliminada, actor));
  return NextResponse.json({ ok: true, id: params.id });
}

// Rechazo de una edición de importes: la regla de la operación, las líneas
// (un pedido con varias entradas suma sus líneas; no se edita el total) y que
// la comisión no supere el total.
function chequearImportes(
  op: OpCorregible,
  lineas: number,
  patch: Patch
): NextResponse | null {
  const motivo = motivoNoEditarImportes(op);
  if (motivo) return NextResponse.json({ error: motivo }, { status: 409 });
  if (lineas > 0) {
    return NextResponse.json(
      { error: "Tiene entradas cargadas por línea: no se puede editar el total" },
      { status: 409 }
    );
  }
  const final: Importes = {
    monto: patch.monto ?? Number(op.monto),
    fee: patch.fee ?? Number(op.fee),
    cantidad: patch.cantidad ?? Number(op.cantidad),
  };
  const sinStock = motivoNoCambiarCantidad(op, final.cantidad);
  if (sinStock) return NextResponse.json({ error: sinStock }, { status: 409 });
  const error = errorDeImportes(final);
  return error ? NextResponse.json({ error }, { status: 400 }) : null;
}

type Previa = {
  code: string | null;
  notas: string | null;
  fecha_evento: string | null;
  monto?: number | string | null;
  fee?: number | string | null;
  cantidad?: number | null;
  moneda?: Moneda | null;
};

// "Editó la operación: fecha del evento 12 ago 2026 → 15 ago 2026, notas".
// El texto de las notas va solo en `detalle` (la línea la ve todo el equipo
// en el historial de la tarjeta, y las notas son internas del admin).
// Sin cambios reales (se guardó lo mismo) no hay nada que registrar.
function actividadEdicion(
  id: string,
  antes: Previa | null,
  patch: Patch,
  actor: Actor | null
): NuevaActividad | null {
  const fecha = (f: string | null) => (f ? formatFecha(f) : "sin fecha");
  const moneda = (antes?.moneda ?? "USD") as Moneda;
  const plata = (n: unknown) => (n == null ? "—" : formatMonto(Number(n), moneda));
  const cambios: Record<string, { antes?: unknown; despues: unknown }> = {};
  const partes: string[] = [];
  for (const campo of ["fecha_evento", "notas"] as const) {
    if (!(campo in patch)) continue;
    const previo = antes ? antes[campo] ?? null : null;
    const nuevo = patch[campo] ?? null;
    if (antes && previo === nuevo) continue;
    cambios[campo] = antes ? { antes: previo, despues: nuevo } : { despues: nuevo };
    if (campo === "fecha_evento") {
      partes.push(antes ? `fecha del evento ${fecha(previo)} → ${fecha(nuevo)}` : `fecha del evento → ${fecha(nuevo)}`);
    } else {
      partes.push(!nuevo ? "notas (borradas)" : antes && !previo ? "notas (nuevas)" : "notas");
    }
  }
  // Importes (TKT-32): el antes y el después a la vista, porque es plata.
  const ETIQUETA = { cantidad: "cantidad", monto: "total", fee: "comisión" } as const;
  for (const campo of ["cantidad", "monto", "fee"] as const) {
    if (patch[campo] == null) continue;
    const previo = antes?.[campo] ?? null;
    const nuevo = patch[campo]!;
    if (antes && previo != null && Number(previo) === nuevo) continue;
    cambios[campo] = antes ? { antes: previo == null ? null : Number(previo), despues: nuevo } : { despues: nuevo };
    const txt = campo === "cantidad" ? (n: unknown) => (n == null ? "—" : `×${n}`) : plata;
    partes.push(antes ? `${ETIQUETA[campo]} ${txt(previo)} → ${txt(nuevo)}` : `${ETIQUETA[campo]} → ${txt(nuevo)}`);
  }
  if (partes.length === 0) return null;
  return {
    actor,
    accion: "operacion.editar",
    entidad: "operacion",
    entidad_id: id,
    codigo: antes?.code ?? null,
    resumen: `Editó la operación: ${partes.join(", ")}`,
    detalle: { cambios, ...(antes ? {} : { sin_antes: true }) },
    origen: "panel",
  };
}
