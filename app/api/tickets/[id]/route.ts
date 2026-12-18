import { NextResponse } from "next/server";
import { mapaPropioValido } from "@/lib/tickets";
import { refrescarTienda } from "@/lib/refrescar-tienda";
import { createServerSupabase, createAdminSupabase } from "@/lib/supabase/server";
import { ERROR_MONEDA, formatFecha, parseMoneda } from "@/lib/operaciones";
import { getRol } from "@/lib/auth";
import {
  isMock,
  mockBorrarEntradaPropia,
  mockEditarEntradaPropia,
  mockListManual,
  mockUpdateManual,
} from "@/lib/mock-db";
import { errorBorrarConPedidos, errorTotalMenorAVendidas } from "@/lib/stock";
import { parsePrecio } from "@/lib/precios";
import { parseDetalleSector } from "@/lib/detalle-sector";
import { actorDe, actorDemo, registrarActividad, type Actor, type NuevaActividad } from "@/lib/actividad";

// PATCH  /api/tickets/[id] — edita una entrada MANUAL (precio, stock, etc.)
//        sin borrar y recrear (el id, y por lo tanto el link, no cambian).
// DELETE /api/tickets/[id] — borra una entrada MANUAL del catálogo.
// Las del portal las gestiona el worker; no se tocan desde acá.

// Corta con 401, o devuelve quién hace la acción (para el registro).
async function requireAdmin(): Promise<{ denied: NextResponse } | { actor: Actor | null }> {
  if (isMock()) return { actor: actorDemo() };
  const supabase = createServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || getRol(user) !== "administrador") {
    return { denied: NextResponse.json({ error: "No autorizado" }, { status: 401 }) };
  }
  return { actor: actorDe(user) };
}

export async function PATCH(
  request: Request,
  { params }: { params: { id: string } }
) {
  const auth = await requireAdmin();
  if ("denied" in auth) return auth.denied;
  const { actor } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  // Misma validación que el alta: la entrada editada también queda completa.
  const t = body.ticket ?? body ?? {};
  const evento = String(t.evento ?? "").trim();
  const competicion = String(t.competicion ?? "").trim();
  const ciudad = String(t.ciudad ?? "").trim();
  const categoria = String(t.categoria ?? "").trim();
  const fecha = String(t.fecha ?? "").trim();
  // TKT-33: se edita el stock TOTAL (disponibles + vendidas), no lo
  // disponible: lo disponible lo calcula la base contra las vendidas del
  // momento. Una pestaña con el panel anterior todavía manda `stock` (lo
  // disponible de su foto, que es justo lo que pisaba las ventas): se frena.
  if (t.stock_total === undefined) {
    return NextResponse.json(
      { error: "El panel se actualizó: recargá la página para editar la entrada" },
      { status: 409 }
    );
  }
  const total = String(t.stock_total ?? "").trim() === "" ? NaN : Number(t.stock_total);
  // Moneda de la entrada: pesos o dólares (el euro es solo de Passion).
  const moneda = parseMoneda(t.moneda);
  if (!moneda) return NextResponse.json({ error: ERROR_MONEDA }, { status: 400 });

  if (!evento) {
    return NextResponse.json({ error: "El evento es obligatorio" }, { status: 400 });
  }
  if (!competicion) {
    return NextResponse.json(
      { error: "La categoría / competición es obligatoria" },
      { status: 400 }
    );
  }
  if (!ciudad) {
    return NextResponse.json(
      { error: "El lugar (ciudad o país) es obligatorio" },
      { status: 400 }
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return NextResponse.json(
      { error: "La fecha del evento es obligatoria" },
      { status: 400 }
    );
  }
  if (!categoria) {
    return NextResponse.json({ error: "El sector es obligatorio" }, { status: 400 });
  }
  // Costo + comisión: se vende por la suma. Se acepta `precio` suelto por
  // compatibilidad con el formato viejo.
  let costo: number | null;
  let precio: number;
  if (t.costo != null || t.comision != null) {
    const p = parsePrecio(t.costo, t.comision);
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
    costo = p.costo;
    precio = p.total;
  } else {
    precio = Number(t.precio);
    if (!Number.isFinite(precio) || precio <= 0) {
      return NextResponse.json(
        { error: "El precio debe ser mayor a 0" },
        { status: 400 }
      );
    }
    costo = null;
  }
  // En edición el total puede ser igual a lo vendido (agotada pero visible
  // "sin cupo"); menor, no (lo valida la base, que sabe cuántas se vendieron).
  if (!Number.isInteger(total) || total < 0) {
    return NextResponse.json({ error: "Stock inválido" }, { status: 400 });
  }

  // Mapa del estadio: undefined = no se tocó; null/"" = se quitó; si viene,
  // tiene que ser uno subido por el panel. Es del EVENTO: se aplica a todos
  // sus sectores propios (si no, al editar un sector quedaban mapas distintos).
  const tocaMapa = t.imagen_url !== undefined;
  const imagen_url = t.imagen_url ? mapaPropioValido(t.imagen_url, isMock()) : null;
  if (tocaMapa && t.imagen_url && !imagen_url) {
    return NextResponse.json({ error: "El mapa tiene que subirse desde el panel" }, { status: 400 });
  }

  // TKT-38: qué incluye y fotos de la vista de ESTE sector. Sin las claves =
  // no se tocan (una pestaña con el panel anterior no las manda y no tiene
  // que borrar lo cargado). Van en la misma transacción que el resto.
  const tocaDetalle = t.incluye !== undefined || t.fotos !== undefined;
  const detalle = tocaDetalle ? parseDetalleSector(t.incluye, t.fotos, isMock()) : null;
  if (detalle && !detalle.ok) return NextResponse.json({ error: detalle.error }, { status: 400 });

  const id = decodeURIComponent(params.id);
  const patch = {
    evento,
    competicion,
    ciudad,
    categoria,
    fecha,
    precio_origen: precio,
    precio_final: precio,
    // Solo se pisa el costo si vino en el body: una edición vieja sin el campo
    // no tiene que borrar lo que ya estaba cargado.
    ...(costo != null ? { precio_costo: costo } : {}),
    moneda_origen: moneda,
    moneda_final: moneda,
    ...(detalle?.ok ? { incluye: detalle.incluye, fotos: detalle.fotos } : {}),
    // stock y disponible no van acá: los mueve el ajuste por total (abajo).
  };

  let row: unknown;
  // Valores previos, solo para el registro de actividad.
  let antes: Previa | null = null;
  // Cómo quedó el stock: lo disponible, lo vendido, lo que había antes y los
  // pedidos que habían quedado cortos y ahora se cubrieron.
  let ajuste: AjusteHecho;
  if (isMock()) {
    const res = mockEditarEntradaPropia(id, total, patch);
    if (!res) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
    antes = res.antes;
    ajuste = res.ajuste;
    row = { ...res.fila };
  } else {
    // Todo en una transacción (migración 0060): los pedidos y la fila
    // bloqueados, las vendidas del momento, las faltantes cubiertas y los
    // datos y el stock en el mismo UPDATE. Si el total no alcanza para lo
    // vendido, no se guarda nada.
    const admin = createAdminSupabase();
    const { data, error } = await admin.rpc("editar_entrada_propia", {
      p_id: id,
      p_total: total,
      p_campos: patch,
    });
    if (error) {
      return NextResponse.json({ error: `No se pudo guardar la entrada: ${error.message}` }, { status: 500 });
    }
    const r = data as RespuestaEdicion | null;
    if (!r) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    if ("error" in r) {
      return NextResponse.json(
        {
          error:
            r.error === "menor_a_vendidas" ? errorTotalMenorAVendidas(r.vendidas ?? 0) : "Stock inválido",
        },
        { status: 400 }
      );
    }
    antes = r.antes;
    ajuste = {
      stock_antes: r.stock_antes,
      stock: r.stock,
      vendidas: r.vendidas,
      cubiertas: r.cubiertas ?? [],
      sin_cubrir: r.sin_cubrir ?? 0,
    };
    row = r.fila;
  }
  // El panel muestra las vendidas y las pedidas sin cubrir junto al total.
  row = { ...(row as object), vendidas: ajuste.vendidas, sin_cubrir: ajuste.sin_cubrir };

  // Lo que queda guardado, para comparar con el antes en el registro.
  const nuevo: Nuevo = {
    evento,
    competicion,
    ciudad,
    categoria,
    fecha,
    precio,
    moneda,
    costo,
    stock: ajuste.stock,
    stock_antes: ajuste.stock_antes,
    total,
    vendidas: ajuste.vendidas,
    cubiertas: ajuste.cubiertas,
    sin_cubrir: ajuste.sin_cubrir,
    ...(detalle?.ok ? { incluye: detalle.incluye, fotos: detalle.fotos } : {}),
  };

  // El mapa es del evento: se aplica a todos sus sectores propios.
  if (tocaMapa) {
    const r = row as { evento: string; competicion: string | null; fecha: string | null };
    if (isMock()) {
      for (const m of mockListManual()) {
        if (m.evento === r.evento && m.competicion === r.competicion && m.fecha === r.fecha) {
          mockUpdateManual(m.id, { imagen_url });
        }
      }
      row = { ...(row as object), imagen_url };
    } else {
      let q = createAdminSupabase()
        .from("tickets")
        .update({ imagen_url })
        .eq("source", "manual")
        .eq("evento", r.evento);
      q = r.competicion == null ? q.is("competicion", null) : q.eq("competicion", r.competicion);
      q = r.fecha == null ? q.is("fecha", null) : q.eq("fecha", r.fecha);
      const { error: errMapa } = await q;
      if (errMapa) {
        return NextResponse.json({ error: `Se guardó el sector pero no el mapa: ${errMapa.message}` }, { status: 500 });
      }
      row = { ...(row as object), imagen_url };
    }
  }

  refrescarTienda();

  const registro = actividadEdicion(id, antes, nuevo, { toca: tocaMapa, url: imagen_url }, actor);
  if (registro) await registrarActividad(isMock() ? null : createAdminSupabase(), registro);

  return NextResponse.json({ ok: true, row });
}
export async function DELETE(
  _request: Request,
  { params }: { params: { id: string } }
) {
  let actor: Actor | null = isMock() ? actorDemo() : null;
  if (!isMock()) {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user || getRol(user) !== "administrador") {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    actor = actorDe(user);
  }

  const id = decodeURIComponent(params.id);

  // Qué se borró, para el registro. undefined = no se pudo leer (se registra
  // igual); null = no había una propia con ese id (no se borró nada).
  let borrada: Previa | null | undefined;
  if (isMock()) {
    const res = mockBorrarEntradaPropia(id);
    if (!res) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    if (!res.ok) return NextResponse.json({ error: errorBorrarConPedidos(res.pedidos) }, { status: 409 });
    borrada = res.borrada;
  } else {
    // En la base (migración 0060): no se borra si algún pedido abierto la
    // tiene tomada; cancelarlo después devolvía stock a una fila inexistente.
    const { data, error } = await createAdminSupabase().rpc("borrar_entrada_propia", { p_id: id });
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const r = data as { borrada: Previa } | { error: "con_pedidos"; codigos: string[] } | null;
    if (!r) return NextResponse.json({ error: "No encontrada" }, { status: 404 });
    if ("error" in r) {
      return NextResponse.json(
        { error: errorBorrarConPedidos((r.codigos ?? []).map((code) => ({ code }))) },
        { status: 409 }
      );
    }
    borrada = r.borrada;
  }

  refrescarTienda();

  if (borrada !== null) {
    await registrarActividad(isMock() ? null : createAdminSupabase(), {
      actor,
      accion: "ticket.borrar",
      entidad: "ticket",
      entidad_id: id,
      codigo: null,
      resumen: borrada
        ? `Borró la entrada ${nombreEntrada(borrada)} (${monto(borrada.precio_final, borrada.moneda_final)}, stock ${borrada.stock ?? 0})`
        : "Borró una entrada propia (sin sus datos: no se pudieron leer antes de borrarla)",
      detalle: borrada
        ? {
            evento: borrada.evento ?? null,
            competicion: borrada.competicion ?? null,
            ciudad: borrada.ciudad ?? null,
            fecha: borrada.fecha ?? null,
            sector: borrada.categoria ?? null,
            moneda: borrada.moneda_final ?? null,
            precio: borrada.precio_final ?? null,
            costo: borrada.precio_costo ?? null,
            stock: borrada.stock ?? null,
            proveedor: borrada.proveedor ?? null,
          }
        : { sin_antes: true },
      origen: "panel",
    });
  }

  return NextResponse.json({ ok: true });
}

// ---- registro de actividad --------------------------------------------------

type Previa = {
  evento?: string | null;
  competicion?: string | null;
  ciudad?: string | null;
  categoria?: string | null;
  fecha?: string | null;
  precio_final?: number | null;
  precio_costo?: number | null;
  moneda_final?: string | null;
  stock?: number | null;
  imagen_url?: string | null;
  proveedor?: string | null;
  incluye?: string | null;
  fotos?: string[] | null;
};

type Nuevo = {
  evento: string;
  competicion: string;
  ciudad: string;
  categoria: string;
  fecha: string;
  precio: number;
  moneda: string;
  // null = no vino en el body: el costo guardado no se tocó.
  costo: number | null;
  // Disponible que quedó, el que había (leído con la fila bloqueada), el
  // total cargado y las vendidas del momento (TKT-33).
  stock: number;
  stock_antes: number | null;
  total: number;
  vendidas: number;
  // Pedidos que habían quedado cortos (sobreventa) y este stock cubrió, y lo
  // que todavía les falta.
  cubiertas: Cubierta[];
  sin_cubrir: number;
  // TKT-38. Ausentes = no vinieron en el body: no se tocaron.
  incluye?: string | null;
  fotos?: string[];
};

type Cubierta = { op: string; code: string | null; cantidad: number };

// Lo que devuelve editar_entrada_propia (migración 0060).
type RespuestaEdicion =
  | {
      antes: Previa;
      fila: Record<string, unknown>;
      stock_antes: number | null;
      stock: number;
      vendidas: number;
      cubiertas: Cubierta[] | null;
      sin_cubrir: number | null;
    }
  | { error: "menor_a_vendidas" | "total_invalido"; vendidas?: number };

type AjusteHecho = {
  stock_antes: number | null;
  stock: number;
  vendidas: number;
  cubiertas: Cubierta[];
  sin_cubrir: number;
};

function monto(n: number | null | undefined, moneda: string | null | undefined): string {
  if (n == null) return "sin cargar";
  return `${moneda ?? "USD"} ${new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(Number(n))}`;
}

// La columna es timestamptz: la base la devuelve con hora ("2026-08-15T00:00:00+00:00").
function dia(f: string | null | undefined): string | null {
  return f ? f.slice(0, 10) : null;
}

// "Boca vs River (15 ago 2026) · Platea".
function nombreEntrada(t: { evento?: string | null; fecha?: string | null; categoria?: string | null }): string {
  const d = dia(t.fecha);
  return [`${t.evento || "Entrada"}${d ? ` (${formatFecha(d)})` : ""}`, t.categoria].filter(Boolean).join(" · ");
}

// "cubrió 2 que faltaban de P-0042"
function textoCubiertas(cs: Cubierta[]): string {
  return cs
    .map((c) => `cubrió ${c.cantidad} ${c.cantidad === 1 ? "que faltaba" : "que faltaban"} de ${c.code ?? "un pedido"}`)
    .join(", ");
}

// "16 (2 vendidas, 14 disponibles)"; sin ventas, solo el total.
function detalleStock(n: { total: number; vendidas: number; stock: number }): string {
  if (n.vendidas <= 0) return String(n.total);
  return `${n.total} (${n.vendidas} ${n.vendidas === 1 ? "vendida" : "vendidas"}, ${n.stock} ${
    n.stock === 1 ? "disponible" : "disponibles"
  })`;
}

// En la demo el mapa es una data URL enorme: no aporta en el detalle.
function urlMapa(u: string | null | undefined): string | null {
  if (!u) return null;
  return u.startsWith("data:") ? "[imagen de la demo]" : u;
}

// "Editó la entrada Boca vs River (15 ago 2026) · Platea: precio USD 250 → 300, stock 4 → 2".
// Sin cambios reales (se guardó lo mismo) no hay nada que registrar.
function actividadEdicion(
  id: string,
  antes: Previa | null,
  nuevo: Nuevo,
  mapa: { toca: boolean; url?: string | null },
  actor: Actor | null
): NuevaActividad | null {
  const base = {
    actor,
    accion: "ticket.editar",
    entidad: "ticket",
    entidad_id: id,
    codigo: null,
    origen: "panel" as const,
  };
  const nombre = nombreEntrada(nuevo);
  // El mapa se aplica a todos los sectores del evento, no solo a este.
  const notas = mapa.toca ? { mapa_en_todo_el_evento: true } : {};

  // Sin el "antes" no se puede decir qué cambió: queda cómo quedó.
  if (!antes) {
    return {
      ...base,
      resumen: `Editó la entrada ${nombre}: ${monto(nuevo.precio, nuevo.moneda)}, stock total ${detalleStock(nuevo)}`,
      detalle: { despues: nuevo, ...(mapa.toca ? { mapa: urlMapa(mapa.url) } : {}), sin_antes: true, ...notas },
    };
  }

  const cambios: Record<string, { antes: unknown; despues: unknown }> = {};
  const partes: string[] = [];
  const textos = [
    ["evento", "evento"],
    ["competicion", "competición"],
    ["ciudad", "lugar"],
    ["categoria", "sector"],
  ] as const;
  for (const [campo, etiqueta] of textos) {
    const previo = antes[campo] ?? "";
    if (previo === nuevo[campo]) continue;
    cambios[campo] = { antes: previo || null, despues: nuevo[campo] };
    partes.push(`${etiqueta} ${previo || "—"} → ${nuevo[campo]}`);
  }
  const fechaAntes = dia(antes.fecha);
  if (fechaAntes !== nuevo.fecha) {
    cambios.fecha = { antes: fechaAntes, despues: nuevo.fecha };
    partes.push(`fecha ${fechaAntes ? formatFecha(fechaAntes) : "sin fecha"} → ${formatFecha(nuevo.fecha)}`);
  }
  const monedaAntes = antes.moneda_final ?? "USD";
  const precioAntes = antes.precio_final == null ? null : Number(antes.precio_final);
  if (precioAntes !== nuevo.precio || monedaAntes !== nuevo.moneda) {
    cambios.precio = { antes: precioAntes, despues: nuevo.precio };
    if (monedaAntes !== nuevo.moneda) cambios.moneda = { antes: monedaAntes, despues: nuevo.moneda };
    partes.push(`precio ${monto(precioAntes, monedaAntes)} → ${monto(nuevo.precio, nuevo.moneda)}`);
  }
  if (nuevo.costo != null) {
    const costoAntes = antes.precio_costo == null ? null : Number(antes.precio_costo);
    if (costoAntes !== nuevo.costo) {
      cambios.costo = { antes: costoAntes, despues: nuevo.costo };
      partes.push(`costo ${monto(costoAntes, monedaAntes)} → ${monto(nuevo.costo, nuevo.moneda)}`);
    }
  }
  // El total de antes = lo disponible de ese momento + las vendidas de ese
  // momento (las de ahora menos las que este ajuste les dio a pedidos
  // cortos). Si no cambió, lo disponible tampoco (las ventas mueven las dos
  // cosas juntas).
  const cubiertas = nuevo.cubiertas.reduce((a, c) => a + c.cantidad, 0);
  const totalAntes = nuevo.stock_antes == null ? null : nuevo.stock_antes + nuevo.vendidas - cubiertas;
  if (totalAntes !== nuevo.total) {
    cambios.stock = { antes: nuevo.stock_antes, despues: nuevo.stock };
    cambios.stock_total = { antes: totalAntes, despues: nuevo.total };
    partes.push(`stock total ${totalAntes ?? "—"} → ${detalleStock(nuevo)}`);
  }
  if (nuevo.cubiertas.length > 0) {
    cambios.cubiertas = { antes: null, despues: nuevo.cubiertas };
    partes.push(textoCubiertas(nuevo.cubiertas));
  }
  if (nuevo.incluye !== undefined && (antes.incluye ?? null) !== nuevo.incluye) {
    cambios.incluye = { antes: antes.incluye ?? null, despues: nuevo.incluye };
    partes.push(!antes.incluye ? "detalle nuevo" : !nuevo.incluye ? "detalle quitado" : "detalle cambiado");
  }
  if (nuevo.fotos !== undefined) {
    const previas = antes.fotos ?? [];
    if (previas.join("\n") !== nuevo.fotos.join("\n")) {
      cambios.fotos = { antes: previas.length, despues: nuevo.fotos.length };
      partes.push(`fotos ${previas.length} → ${nuevo.fotos.length}`);
    }
  }
  if (mapa.toca && (antes.imagen_url ?? null) !== (mapa.url ?? null)) {
    cambios.mapa = { antes: urlMapa(antes.imagen_url), despues: urlMapa(mapa.url) };
    partes.push(`${!antes.imagen_url ? "mapa nuevo" : !mapa.url ? "mapa quitado" : "mapa cambiado"} (todo el evento)`);
  }
  if (partes.length === 0) return null;
  return {
    ...base,
    resumen: `Editó la entrada ${nombre}: ${partes.join(", ")}`,
    detalle: { cambios, ...notas },
  };
}
