import { NextResponse } from "next/server";
import { createServerSupabase, createAdminSupabase } from "@/lib/supabase/server";
import { getRol, nombreDe } from "@/lib/auth";
import { generarPassword, mensajeCredenciales } from "@/lib/acceso";
import { emailConfigurado, enviarEmail } from "@/lib/email";
import { isMock, MOCK_USER, mockDecidirSolicitud } from "@/lib/mock-db";
import { planAlAprobar, type EleccionOrganizacion } from "@/lib/organizaciones";
import { asignarOrganizacion, coincidenciasDeCuit } from "@/lib/organizaciones-db";
import { actorDe, actorDemo, registrarActividad, type Actor, type NuevaActividad } from "@/lib/actividad";

// Aleatoriedad de calidad para la contraseña (no Math.random).
function randomCrypto(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
}

function urlIngreso(request: Request): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL
    ? process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "")
    : new URL(request.url).origin;
  return `${base}/ingresar`;
}

// Línea del registro de actividad. NUNCA la contraseña ni el mensaje con las
// credenciales: solo a quién se le dio (o negó) el acceso.
function actividadDecision(
  actor: Actor | null,
  sol: { id: string; nombre: string; email: string },
  aprobada: boolean,
  extra: { usuarioId?: string | null; emailEnviado?: boolean } = {}
): NuevaActividad {
  const quien = `${sol.nombre} (${sol.email})`;
  return {
    actor,
    accion: aprobada ? "acceso.aprobar" : "acceso.rechazar",
    entidad: "solicitud",
    entidad_id: sol.id,
    codigo: null,
    resumen: aprobada
      ? `Aprobó el acceso de ${quien}${extra.emailEnviado ? " y le mandó las credenciales por email" : ""}`
      : `Rechazó la solicitud de acceso de ${quien}`,
    detalle: {
      nombre: sol.nombre,
      email: sol.email,
      ...(aprobada ? { usuario_id: extra.usuarioId ?? null } : {}),
      ...(extra.emailEnviado !== undefined ? { email_enviado: extra.emailEnviado } : {}),
    },
    origen: "panel",
  };
}

// POST /api/acceso/[id]/decidir — SOLO administrador. Aprueba o rechaza una
// solicitud de acceso. Al aprobar crea el usuario cliente (Supabase Auth,
// rol 'cliente' en app_metadata) y devuelve las credenciales UNA sola vez
// para que el admin las mande (mensaje para copiar y/o email).
export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  const id = params.id;

  let decididaPor = MOCK_USER.email;
  let actor: Actor | null = isMock() ? actorDemo() : null;
  if (!isMock()) {
    const supabase = createServerSupabase();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    if (getRol(user) !== "administrador") {
      return NextResponse.json(
        { error: "Solo un administrador puede resolver solicitudes" },
        { status: 403 }
      );
    }
    decididaPor = nombreDe(user) ?? user.email ?? "admin";
    actor = actorDe(user);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const accion = body?.accion;
  if (accion !== "aprobar" && accion !== "rechazar") {
    return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  }
  // TKT-10: a qué organización va. { unirse: id } o { nueva: true }; sin
  // nada, se crea una nueva salvo que haya otra con el mismo CUIT.
  const o = body?.organizacion;
  const eleccion: EleccionOrganizacion | null =
    o && typeof o.unirse === "string" ? { unirse: o.unirse } : o && o.nueva === true ? { nueva: true } : null;

  // --- Mock -----------------------------------------------------------------
  if (isMock()) {
    const r = mockDecidirSolicitud(id, accion, decididaPor, eleccion);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    await registrarActividad(
      null,
      actividadDecision(actor, r.solicitud, r.solicitud.estado === "aprobada", { usuarioId: r.solicitud.user_id })
    );
    if (accion === "rechazar" || !r.credenciales) {
      return NextResponse.json({ estado: "rechazada" });
    }
    const mensaje = mensajeCredenciales({
      nombre: r.solicitud.nombre,
      email: r.credenciales.email,
      password: r.credenciales.password,
      urlIngreso: urlIngreso(request),
    });
    return NextResponse.json({
      estado: "aprobada",
      credenciales: r.credenciales,
      mensaje,
      emailConfigurado: emailConfigurado(),
      organizacion: r.organizacion,
    });
  }

  // --- Real -----------------------------------------------------------------
  const admin = createAdminSupabase();

  const { data: sol, error: solErr } = await admin
    .from("solicitudes_acceso")
    .select("id, nombre, email, telefono, legajo, direccion, estado, organizacion, tipo_organizacion")
    .eq("id", id)
    .single();
  if (solErr || !sol) {
    return NextResponse.json({ error: "Solicitud no encontrada" }, { status: 404 });
  }
  if (sol.estado !== "pendiente") {
    return NextResponse.json({ error: "La solicitud ya fue resuelta" }, { status: 409 });
  }

  const decididaAt = new Date().toISOString();

  const disponible = "reserva_hasta.is.null,reserva_hasta.lte." + decididaAt;
  const conflicto = () => NextResponse.json(
    { error: "Otro administrador ya resolvió o está procesando la solicitud" }, { status: 409 }
  );
  if (accion === "rechazar") {
    const { data: rechazadas, error } = await admin
      .from("solicitudes_acceso")
      .update({ estado: "rechazada", decidida_por: decididaPor, decidida_at: decididaAt })
      .eq("id", id)
      .eq("estado", "pendiente")
      .or(disponible)
      .select("id");
    if (error) {
      return NextResponse.json({ error: "No se pudo rechazar la solicitud" }, { status: 500 });
    }
    if (!rechazadas?.length) return conflicto();
    await registrarActividad(admin, actividadDecision(actor, sol, false));
    return NextResponse.json({ estado: "rechazada" });
  }

  // Aprobar: primero se decide la organización (TKT-10), así un error acá no
  // deja un usuario creado a medias.
  const plan = planAlAprobar(sol as any, await coincidenciasDeCuit(admin, sol.legajo), eleccion);
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 409 });

  // Reserva corta y exclusiva (0073) mientras se llama a Auth: mientras dura,
  // nadie más puede rechazarla ni aprobarla. Si la llamada se corta, vence sola.
  const reserva = crypto.randomUUID();
  const { data: tomada, error: errorReserva } = await admin.from("solicitudes_acceso")
    .update({
      reserva_decision: reserva,
      reserva_hasta: new Date(Date.now() + 120_000).toISOString(),
      reserva_por: decididaPor,
    })
    .eq("id", id).eq("estado", "pendiente").or(disponible)
    .select("id").maybeSingle();
  if (errorReserva) return NextResponse.json({ error: "No se pudo reservar la solicitud" }, { status: 500 });
  if (!tomada) return conflicto();

  const password = generarPassword(randomCrypto);
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email: sol.email,
    password,
    email_confirm: true,
    app_metadata: { role: "cliente" },
    // Precarga el perfil con lo que dejó en la solicitud (editable en /cuenta).
    user_metadata: { nombre: sol.nombre, telefono: sol.telefono, legajo: sol.legajo, direccion: sol.direccion },
  });
  if (createErr || !created?.user) {
    // Liberar solo nuestra reserva, nunca una aprobación ya confirmada.
    await admin.from("solicitudes_acceso")
      .update({ reserva_decision: null, reserva_hasta: null, reserva_por: null })
      .eq("id", id).eq("reserva_decision", reserva).eq("estado", "pendiente");
    const msg = /already been registered|already exists/i.test(createErr?.message ?? "")
      ? "Ya existe un usuario con ese email"
      : `No se pudo crear el usuario: ${createErr?.message ?? "error desconocido"}`;
    return NextResponse.json({ error: msg }, { status: 409 });
  }

  // Se aprueba solo si la reserva sigue siendo nuestra. Si venció y otro admin
  // decidió en el medio, la cuenta recién creada se borra: no queda un acceso
  // sin solicitud aprobada que lo respalde.
  const { data: aprobada, error: errorAprobar } = await admin.from("solicitudes_acceso")
    .update({
      estado: "aprobada",
      user_id: created.user.id,
      decidida_por: decididaPor,
      decidida_at: decididaAt,
      reserva_decision: null,
      reserva_hasta: null,
      reserva_por: null,
    })
    .eq("id", id).eq("estado", "pendiente").eq("reserva_decision", reserva)
    .select("id").maybeSingle();
  if (errorAprobar || !aprobada) {
    const { error: errorBorrar } = await admin.auth.admin.deleteUser(created.user.id);
    if (errorBorrar) {
      console.error("[decidir] no se pudo deshacer el usuario:", errorBorrar.message);
      return NextResponse.json(
        { error: "El usuario se creó pero no se pudo aprobar la solicitud. Revisá la cola antes de reintentar." },
        { status: 500 }
      );
    }
    await admin.from("solicitudes_acceso")
      .update({ reserva_decision: null, reserva_hasta: null, reserva_por: null })
      .eq("id", id).eq("reserva_decision", reserva).eq("estado", "pendiente");
    return errorAprobar
      ? NextResponse.json({ error: "No se pudo aprobar la solicitud. Probá de nuevo." }, { status: 500 })
      : conflicto();
  }

  const asignada = await asignarOrganizacion(admin, {
    userId: created.user.id,
    nombre: sol.nombre,
    email: sol.email,
    solicitudId: sol.id,
    plan: plan.plan,
  });
  if (!asignada.ok) {
    // El acceso ya existe: no se deshace. El usuario queda sin organización
    // (ve solo sus pedidos, como hasta ahora) y el error queda en el log.
    console.error("[decidir] organización:", asignada.error);
  }

  const mensaje = mensajeCredenciales({
    nombre: sol.nombre,
    email: sol.email,
    password,
    urlIngreso: urlIngreso(request),
  });

  // Aviso automático al agente con sus credenciales. Best-effort a propósito:
  // el acceso YA está creado, así que un fallo del proveedor de email no puede
  // tumbar la aprobación ni hacer que el admin la reintente (crearía un 409 por
  // email duplicado). Si falla, el panel conserva el botón para reenviarlo a
  // mano y el mensaje para copiar.
  let emailEnviado = false;
  if (emailConfigurado()) {
    const envio = await enviarEmail({
      to: sol.email,
      subject: "Tu acceso a TicketMirror",
      text: mensaje,
    });
    emailEnviado = envio.ok;
  }

  await registrarActividad(
    admin,
    actividadDecision(actor, sol, true, { usuarioId: created.user.id, emailEnviado })
  );

  return NextResponse.json({
    estado: "aprobada",
    credenciales: { email: sol.email, password },
    mensaje,
    emailConfigurado: emailConfigurado(),
    emailEnviado,
    organizacion: asignada.ok ? { ...asignada.organizacion, rol: plan.plan.rol } : null,
  });
}
