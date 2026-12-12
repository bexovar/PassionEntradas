import { NextResponse } from "next/server";
import { createServerSupabase, createAdminSupabase } from "@/lib/supabase/server";
import { getRol } from "@/lib/auth";
import {
  isMock,
  mockCorregirVenta,
  mockEliminarVenta,
  mockListOps,
  mockUpdateOp,
} from "@/lib/mock-db";
import { refrescarTienda } from "@/lib/refrescar-tienda";
import { avisoDeSobreventa, type LineaDescontada } from "@/lib/stock";
import { formatFecha, formatMonto, type Moneda } from "@/lib/operaciones";
import {
  actorDe,
  actorDemo,
  filaDeActividad,
  registrarActividad,
  type Actor,
  type NuevaActividad,
} from "@/lib/actividad";
import {
  actividadEliminacion,
  errorDeCorregir,
  errorDeEliminar,
  parseImportesBody,
  type VentaEliminada,
} from "@/lib/corregir-venta";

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
  moneda?: Moneda;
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

  // Notas y fecha van por un UPDATE común; los importes, por corregir_venta.
  const internos: Patch = {};
  if ("notas" in patch) internos.notas = patch.notas;
  if ("fecha_evento" in patch) internos.fecha_evento = patch.fecha_evento;
  const tocaInternos = Object.keys(internos).length > 0;
  // Aviso de sobreventa si al cambiar la cantidad no alcanzó el stock.
  let aviso: string | null = null;
  let corregida: Corregida | null = null;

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
      const res = mockCorregirVenta(params.id, importes.patch);
      if (!res) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
      if ("error" in res) return NextResponse.json({ error: errorDeCorregir(res.error) }, { status: 409 });
      corregida = res;
      aviso = avisoDeSobreventa(res.lineas);
    }
    const res = tocaInternos ? mockUpdateOp(params.id, internos) : null;
    if (res && !res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    const op = mockListOps().find((o) => o.id === params.id)!;
    const registro = actividadEdicion(params.id, antes, patch, actor, corregida);
    if (registro) await registrarActividad(null, registro);
    return NextResponse.json({
      id: op.id,
      notas: op.notas,
      fecha_evento: op.fecha_evento,
      monto: op.monto,
      fee: op.fee,
      cantidad: op.cantidad,
      moneda: op.moneda,
      ...(aviso ? { aviso } : {}),
    });
  }

  const admin = createAdminSupabase();
  // Valores previos para el registro de actividad: si la lectura falla se
  // registra igual, sin el "antes". Las reglas de los importes NO salen de
  // acá: las chequea corregir_venta con la operación bloqueada.
  const { data: antes } = await admin
    .from("operaciones")
    .select("code, notas, fecha_evento, monto, fee, cantidad, moneda")
    .eq("id", params.id)
    .maybeSingle();

  if (tocaImportes) {
    // Todo en una transacción (migración 0061): reglas con la fila bloqueada
    // y, si cambia la cantidad de una venta que ya tomó stock, devolver,
    // guardar y volver a tomar.
    const { data: r, error } = await admin.rpc("corregir_venta", {
      p_op: params.id,
      p_cantidad: importes.patch.cantidad ?? null,
      p_monto: importes.patch.monto ?? null,
      p_fee: importes.patch.fee ?? null,
      p_moneda: importes.patch.moneda ?? null,
    });
    if (error) {
      const code = (error as { code?: string }).code;
      // P0001 = RAISE de un trigger (mensaje escrito para humanos); 23514 = check.
      if (code === "P0001" || code === "23514") {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const res = r as Corregida | { error: string } | null;
    if (!res) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
    if ("error" in res) return NextResponse.json({ error: errorDeCorregir(res.error) }, { status: 409 });
    corregida = res;
    aviso = avisoDeSobreventa(res.lineas);
    // La tienda muestra el stock: si se movió, reflejarlo.
    if (res.lineas) refrescarTienda();
  }

  if (tocaInternos) {
    const { data, error } = await admin
      .from("operaciones")
      .update(internos)
      .eq("id", params.id)
      .select("id")
      .maybeSingle();
    if (error) {
      const code = (error as { code?: string }).code;
      if (code === "P0001" || code === "23514") {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!data) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
  }

  const { data: fila, error: errFila } = await admin
    .from("operaciones")
    .select("id, notas, fecha_evento, monto, fee, cantidad, moneda")
    .eq("id", params.id)
    .maybeSingle();
  if (errFila) return NextResponse.json({ error: errFila.message }, { status: 500 });

  const registro = actividadEdicion(params.id, (antes as Previa | null) ?? null, patch, actor, corregida);
  if (registro) await registrarActividad(admin, registro);

  return NextResponse.json({ ...(fila ?? { id: params.id }), ...(aviso ? { aviso } : {}) });
}

// Lo que devuelve corregir_venta (migración 0061).
type Corregida = {
  antes: { cantidad: number; monto: number | string; fee: number | string; moneda: Moneda };
  despues: { cantidad: number; monto: number | string; fee: number | string; moneda: Moneda };
  lineas: LineaDescontada[] | null;
};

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
    const registro = actividadEliminacion(params.id, { ...op } as unknown as VentaEliminada, actor);
    const res = mockEliminarVenta(params.id, registro);
    if (!res) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
    if ("error" in res) return NextResponse.json({ error: errorDeEliminar(res.error) }, { status: 409 });
    return NextResponse.json({ ok: true, id: params.id });
  }

  const admin = createAdminSupabase();
  // Para la frase del registro. Las reglas las chequea eliminar_venta con la
  // operación bloqueada; esto no decide nada.
  const { data: op, error: readErr } = await admin
    .from("operaciones")
    .select("code, evento, comprador_alias, cantidad, monto, fee, moneda, cancelada_por")
    .eq("id", params.id)
    .maybeSingle();
  if (readErr) return NextResponse.json({ error: readErr.message }, { status: 500 });
  if (!op) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });

  // Una sola transacción (migración 0061): reglas, factura, devolver stock si
  // quedó tomado, la copia completa (fila, historial y líneas) en Actividad y
  // el borrado. Si algo falla no pasa nada de eso.
  const registro = actividadEliminacion(params.id, op as unknown as VentaEliminada, actor);
  const { data: r, error } = await admin.rpc("eliminar_venta", {
    p_op: params.id,
    p_registro: filaDeActividad(registro),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const res = r as { ok: true } | { error: string } | null;
  if (!res) return NextResponse.json({ error: "Operación no encontrada" }, { status: 404 });
  if ("error" in res) return NextResponse.json({ error: errorDeEliminar(res.error) }, { status: 409 });

  refrescarTienda();
  return NextResponse.json({ ok: true, id: params.id });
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
  actor: Actor | null,
  // Lo que devolvió corregir_venta: el antes y el después de los importes,
  // leídos con la fila bloqueada (más fiel que la lectura previa).
  corregida: Corregida | null = null
): NuevaActividad | null {
  const fecha = (f: string | null) => (f ? formatFecha(f) : "sin fecha");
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
  if (corregida) {
    const ca = corregida.antes;
    const cd = corregida.despues;
    const plata = (n: unknown, m: Moneda) => formatMonto(Number(n), m);
    if (ca.moneda !== cd.moneda) {
      cambios.moneda = { antes: ca.moneda, despues: cd.moneda };
      partes.push(`moneda ${ca.moneda} → ${cd.moneda}`);
    }
    if (Number(ca.cantidad) !== Number(cd.cantidad)) {
      cambios.cantidad = { antes: Number(ca.cantidad), despues: Number(cd.cantidad) };
      partes.push(`cantidad ×${ca.cantidad} → ×${cd.cantidad}`);
    }
    if (Number(ca.monto) !== Number(cd.monto) || ca.moneda !== cd.moneda) {
      cambios.monto = { antes: Number(ca.monto), despues: Number(cd.monto) };
      partes.push(`total ${plata(ca.monto, ca.moneda)} → ${plata(cd.monto, cd.moneda)}`);
    }
    if (Number(ca.fee) !== Number(cd.fee) || ca.moneda !== cd.moneda) {
      cambios.fee = { antes: Number(ca.fee), despues: Number(cd.fee) };
      partes.push(`comisión ${plata(ca.fee, ca.moneda)} → ${plata(cd.fee, cd.moneda)}`);
    }
    if (corregida.lineas) {
      cambios.stock = { antes: Number(ca.cantidad), despues: corregida.lineas };
      partes.push("stock de la tienda reajustado");
    }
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
