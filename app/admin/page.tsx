import { incluirPendientes } from "@/lib/pendientes-panel";
﻿import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createAdminSupabase } from "@/lib/supabase/server";
import { getRol } from "@/lib/auth";
import { computeMetrics, metricasDominantes, type Metrics } from "@/lib/metrics";
import AdminDashboard from "@/components/admin/AdminDashboard";
import AppHeader from "@/components/AppHeader";
import AutoRefresh from "@/components/AutoRefresh";
import BottomNav from "@/components/BottomNav";
import type { Consulta, Operacion, OperacionItem } from "@/lib/operaciones";
import { usuarioVerificado } from "@/lib/usuario-verificado";
import { filtroDeParams } from "@/lib/panel-filtros";
import {
  isMock,
  MOCK_USER,
  mockListConsultas,
  mockListItems,
  mockListOps,
} from "@/lib/mock-db";

export const dynamic = "force-dynamic";

// Deriva la URL base para armar los links públicos.
function getBaseUrl(): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  }
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

// Módulo del administrador: chequea y actualiza los estados.
export default async function AdminPage({
  searchParams,
}: {
  // ?filtro=… viene de las tarjetas de plata de Métricas.
  searchParams?: Record<string, string | string[] | undefined>;
}) {
  let email: string | null | undefined;
  let ops: Operacion[];
  let items: OperacionItem[] = [];
  // Consultas sin cotizar: van en la MISMA lista que las operaciones. Las ya
  // convertidas no se traen — se ven como la operación que originaron.
  let consultas: Consulta[] = [];
  // Comisión y ventas acumuladas para los importes del panel (TKT-22).
  let acumulados: Metrics;

  if (isMock()) {
    email = MOCK_USER.email;
    ops = mockListOps();
    items = ops.flatMap((o) => mockListItems(o.id));
    consultas = mockListConsultas().filter((c) => c.estado === "pendiente" || c.estado === "cotizada");
    acumulados = computeMetrics(mockListOps());
  } else {
    const user = await usuarioVerificado();

    // Refuerzo por si el middleware no corrió (defensa en profundidad).
    if (!user) {
      redirect("/ingresar");
    }
    if (getRol(user) !== "administrador") {
      redirect("/moderador");
    }
    email = user.email;

    // Lectura con service role: la tabla quedó en RLS deny-all (sin policy
    // de select para authenticated), así que la sesión del usuario no ve
    // filas. El rol ya fue validado arriba.
    // Historial reciente más todas las pendientes, incluidas entregas sin pago.
    const admin = createAdminSupabase();
    const columnas = "id, code, evento, comprador_alias, vendedor_alias, monto, moneda, cantidad, fee, cuenta_debitar, status, entrada_recibida_at, pago_confirmado_at, pago_proveedor_at, cerrada_at, entrada_recibida_por, pago_confirmado_por, pago_proveedor_por, cerrada_por, confirmada_at, confirmada_por, cancelada_at, cancelada_por, pago_pedido_at, pago_informado_at, pago_informado_por, reembolso_at, reembolso_por, reembolsado_at, reembolsado_por, fecha_evento, notas, ticket_id, tipo, cliente_id, cliente_email, organizacion_id, sector, envio_id, created_at, updated_at";
    const recientes = await admin.from("operaciones").select(columnas)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1000);
    if (recientes.error) throw new Error("No se pudieron cargar las operaciones");
    const pendientes: Operacion[] = [];
    let cursor: string | null = null;
    for (;;) {
      const consulta = admin.from("operaciones").select(columnas)
        .neq("status", "cancelada").is("reembolsado_at", null)
        .or("pago_confirmado_at.is.null,pago_proveedor_at.is.null,cerrada_at.is.null,entrada_recibida_at.is.null")
        .order("id").limit(500);
      if (cursor) consulta.gt("id", cursor);
      const pagina = await consulta;
      if (pagina.error) throw new Error("No se pudieron cargar las operaciones pendientes");
      const filas = pagina.data as Operacion[];
      pendientes.push(...filas);
      if (filas.length < 500) break;
      cursor = filas[filas.length - 1].id;
    }
    ops = incluirPendientes(recientes.data as Operacion[], pendientes);

    // Acotar el largo de cada URL y paginar también los pedidos multilínea.
    items = [];
    for (let i = 0; i < ops.length; i += 100) {
      const ids = ops.slice(i, i + 100).map(o => o.id);
      for (let desde = 0; ; desde += 500) {
        const detalle = await admin.from("operacion_items")
          .select("id, operacion_id, ticket_id, evento, sector, fecha_evento, cantidad, precio_unitario")
          .in("operacion_id", ids).order("id").range(desde, desde + 499);
        if (detalle.error) throw new Error("No se pudo cargar el detalle de operaciones");
        items.push(...detalle.data as OperacionItem[]);
        if (detalle.data.length < 500) break;
      }
    }

    const { data: cons } = await createAdminSupabase()
      .from("consultas")
      .select(
        "id, code, envio_id, cliente_id, cliente_email, organizacion_id, comprador_alias, ticket_id, evento, sector, fecha_evento, cantidad, moneda, notas, estado, operacion_id, resuelta_por, resuelta_at, created_at, updated_at, cotizacion_monto, cotizacion_fee, cotizacion_version, cotizada_at, cotizada_por, cotizada_por_admin, vence_at"
      )
      .in("estado", ["pendiente", "cotizada"])
      .order("created_at", { ascending: false })
      .limit(500);
    consultas = (cons ?? []) as Consulta[];

    // Mismo RPC que Métricas: suma en la base, todo el historial.
    const { data: agregados } = await createAdminSupabase().rpc("metricas_operaciones");
    acumulados = metricasDominantes((agregados ?? []) as any[]);
  }

  return (
    // pb-24 solo en móvil: aire para que la BottomNav no tape la última card.
    <main className="min-h-svh pb-16 md:pb-10">
      <AppHeader subtitle="Administración" email={email} nav />
      {/* Lista viva: consulta la versión en intervalo y solo refresca el
          server component cuando hubo cambios; el dashboard sincroniza su
          estado local cuando cambia `initial`. */}
      <AutoRefresh intervalMs={15000} versionUrl="/api/operaciones/version" />
      <AdminDashboard
        initial={ops}
        items={items}
        consultas={consultas}
        baseUrl={getBaseUrl()}
        filtroInicial={filtroDeParams(searchParams)}
        busquedaInicial={typeof searchParams?.q === "string" ? searchParams.q.slice(0, 120) : ""}
        acumulados={acumulados}
      />
      <BottomNav />
    </main>
  );
}
