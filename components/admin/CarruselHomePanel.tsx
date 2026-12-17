"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Combo from "@/components/admin/Combo";
import EncuadreFoto from "@/components/admin/EncuadreFoto";
import { MIN_RECORTE } from "@/lib/encuadre";
import { plano, type OpcionCombo } from "@/lib/combo";
import {
  esGrupo,
  estadoTarjeta,
  MAX_CARRUSEL,
  MAX_CATEGORIA,
  MAX_COMPETICIONES,
  MIN_CARRUSEL,
  type EstadoTarjeta,
  type TarjetaCarrusel,
} from "@/lib/carrusel";

// Carrusel de la home pública (TKT-12, TKT-27). Curado a mano: lo que se
// carga acá es lo que se ve al final de la home, en este orden. Cada tarjeta
// es una categoría del catálogo con su foto: no vence, se queda hasta que
// alguien la saque. Cada foto se encuadra a 4:3 antes de subir
// (EncuadreFoto). Los cambios se ven en la home sin desplegar.
//
// Una tarjeta es una categoría del catálogo ("Una categoría") o un grupo con
// nombre propio que junta varias ("Varias juntas": Fútbol = Premier, LaLiga,
// Liga Profesional...).

const ESTADO: Record<EstadoTarjeta, { texto: string; clase: string }> = {
  visible: { texto: "Se muestra", clase: "bg-emerald-50 text-emerald-800" },
  sin_foto: { texto: "Sin foto, no se muestra", clase: "bg-amber-50 text-amber-800" },
};

// Lo que se está cargando o editando. `grupo` elige el modo; las
// competiciones solo cuentan en modo grupo.
type Borrador = { categoria: string; grupo: boolean; competiciones: string[] };
const VACIO: Borrador = { categoria: "", grupo: false, competiciones: [] };
const borradorDe = (t: TarjetaCarrusel): Borrador => ({
  categoria: t.categoria,
  grupo: esGrupo(t),
  competiciones: [...(t.competiciones ?? [])],
});

// Foto elegida que falta encuadrar: para una tarjeta existente (id) o para
// la nueva (id null).
type Encuadrando = { id: string | null; archivo: File; categoria: string };

export default function CarruselHomePanel({
  categorias = [],
}: {
  // Las categorías del catálogo: las únicas que se pueden elegir.
  categorias?: string[];
}) {
  const [tarjetas, setTarjetas] = useState<TarjetaCarrusel[]>([]);
  const [cargando, setCargando] = useState(true);
  // Las fotos de muestra de la demo viven fuera del bucket: en la demo el
  // panel las cuenta como válidas, igual que la home.
  const [demo, setDemo] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; msg: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nueva, setNueva] = useState<Borrador>(VACIO);
  const [fotoNueva, setFotoNueva] = useState<{ blob: Blob; url: string } | null>(null);
  const [editando, setEditando] = useState<({ id: string } & Borrador) | null>(null);
  const [encuadrando, setEncuadrando] = useState<Encuadrando | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const destino = useRef<{ id: string | null; categoria: string } | null>(null);

  useEffect(() => {
    fetch("/api/carrusel")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error);
        setTarjetas(d.tarjetas ?? []);
        setDemo(d.demo === true);
      })
      .catch(() => setAviso({ tipo: "error", msg: "No se pudo cargar el carrusel" }))
      .finally(() => setCargando(false));
  }, []);

  // La vista previa de la foto nueva vive hasta que se usa o se cambia.
  useEffect(
    () => () => {
      if (fotoNueva) URL.revokeObjectURL(fotoNueva.url);
    },
    [fotoNueva]
  );

  // Solo las del catálogo, y sin las que ya tienen tarjeta.
  const conTarjeta = useMemo(() => new Set(tarjetas.map((t) => plano(t.categoria))), [tarjetas]);
  const opcionesPara = (propia: string | null): OpcionCombo<string>[] =>
    categorias
      .filter((c) => !conTarjeta.has(plano(c)) || (propia != null && plano(c) === plano(propia)))
      .map((c) => ({ clave: c, texto: c, valor: c }));
  // Individual: la escrita, si es del catálogo (o la que la tarjeta ya tenía).
  const valida = (c: string, propia: string | null = null) =>
    !!c.trim() &&
    (categorias.some((x) => plano(x) === plano(c)) || (propia != null && plano(propia) === plano(c)));
  // El nombre ya lo usa otra tarjeta.
  const nombreUsado = (c: string, id: string | null) =>
    tarjetas.some((t) => t.id !== id && plano(t.categoria) === plano(c));
  function listo(b: Borrador, propia: TarjetaCarrusel | null): boolean {
    if (!b.grupo) return valida(b.categoria, propia && !esGrupo(propia) ? propia.categoria : null);
    return !!b.categoria.trim() && b.competiciones.length > 0 && !nombreUsado(b.categoria, propia?.id ?? null);
  }
  const datosDe = (b: Borrador) => ({ categoria: b.categoria, competiciones: b.grupo ? b.competiciones : [] });

  const ordenadas = [...tarjetas].sort((a, b) => a.orden - b.orden);
  const estados = new Map(ordenadas.map((t) => [t.id, estadoTarjeta(t, demo)]));
  const visibles = Math.min(MAX_CARRUSEL, ordenadas.filter((t) => estados.get(t.id) === "visible").length);
  const lleno = tarjetas.length >= MAX_CARRUSEL;

  function elegirFoto(d: { id: string | null; categoria: string }) {
    destino.current = d;
    input.current?.click();
  }

  function onArchivo(e: React.ChangeEvent<HTMLInputElement>) {
    const archivo = e.target.files?.[0];
    e.target.value = "";
    const d = destino.current;
    if (archivo && d) setEncuadrando({ ...d, archivo });
  }

  async function pedir(metodo: string, body: BodyInit, json = true): Promise<any | null> {
    setOcupado(true);
    setAviso(null);
    try {
      const res = await fetch("/api/carrusel", {
        method: metodo,
        headers: json ? { "Content-Type": "application/json" } : undefined,
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAviso({ tipo: "error", msg: data.error ?? "No se pudo guardar" });
        return null;
      }
      return data;
    } catch {
      setAviso({ tipo: "error", msg: "Error de red. Probá de nuevo." });
      return null;
    } finally {
      setOcupado(false);
    }
  }

  function archivoDe(blob: Blob): File {
    const ext = blob.type === "image/webp" ? "webp" : "jpg";
    return new File([blob], `carrusel.${ext}`, { type: blob.type });
  }

  async function onEncuadrada(blob: Blob) {
    const e = encuadrando;
    setEncuadrando(null);
    if (!e) return;
    if (e.id == null) {
      setFotoNueva({ blob, url: URL.createObjectURL(blob) });
      return;
    }
    const form = new FormData();
    form.append("id", e.id);
    form.append("archivo", archivoDe(blob));
    const data = await pedir("PUT", form, false);
    if (data?.tarjeta) {
      setTarjetas((prev) => prev.map((t) => (t.id === data.tarjeta.id ? data.tarjeta : t)));
      setAviso({ tipo: "ok", msg: "Foto actualizada. La home se actualiza en unos segundos." });
    }
  }

  async function agregar(ev: React.FormEvent) {
    ev.preventDefault();
    const form = new FormData();
    const datos = datosDe(nueva);
    form.append("categoria", datos.categoria);
    form.append("competiciones", JSON.stringify(datos.competiciones));
    if (fotoNueva) form.append("archivo", archivoDe(fotoNueva.blob));
    const data = await pedir("POST", form, false);
    if (data?.tarjeta) {
      setTarjetas((prev) => [...prev, data.tarjeta]);
      setNueva(VACIO);
      setFotoNueva(null);
      setAviso({
        tipo: "ok",
        msg: fotoNueva
          ? "Tarjeta sumada. La home se actualiza en unos segundos."
          : "Tarjeta sumada. Falta la foto: sin foto no se muestra.",
      });
    }
  }

  async function guardarEdicion(ev: React.FormEvent) {
    ev.preventDefault();
    if (!editando) return;
    const data = await pedir("PATCH", JSON.stringify({ id: editando.id, ...datosDe(editando) }));
    if (data?.tarjeta) {
      setTarjetas((prev) => prev.map((t) => (t.id === data.tarjeta.id ? data.tarjeta : t)));
      setEditando(null);
      setAviso({ tipo: "ok", msg: "Cambios guardados." });
    }
  }

  async function mover(id: string, dir: 1 | -1) {
    const data = await pedir("PATCH", JSON.stringify({ id, dir }));
    if (data?.tarjetas) setTarjetas(data.tarjetas);
  }

  async function sacar(t: TarjetaCarrusel) {
    if (!window.confirm(`¿Sacar «${t.categoria}» del carrusel?`)) return;
    const data = await pedir("DELETE", JSON.stringify({ ids: [t.id] }));
    if (data) {
      setTarjetas((prev) => prev.filter((x) => x.id !== t.id));
      setAviso({ tipo: "ok", msg: "Tarjeta sacada del carrusel." });
    }
  }

  const campo = "h-10 w-full rounded-lg border border-line bg-white px-3 text-sm focus:border-brand focus:outline-none";

  // Funciones de render (no componentes): así los inputs no se remontan al tipear.
  function campos(b: Borrador, set: (b: Borrador) => void, propia: TarjetaCarrusel | null) {
    const modo = (grupo: boolean, texto: string) => (
      <button
        type="button"
        onClick={() => set({ ...b, grupo })}
        aria-pressed={b.grupo === grupo}
        className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
          b.grupo === grupo ? "bg-ink text-white" : "text-[#4A4E5E] hover:bg-canvas"
        }`}
      >
        {texto}
      </button>
    );
    return (
      <div className="space-y-2">
        <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Tipo de tarjeta">
          {modo(false, "Una categoría")}
          {modo(true, "Varias juntas")}
        </div>
        {b.grupo ? campoGrupo(b, set, propia) : campoCategoria(b.categoria, (categoria) => set({ ...b, categoria }), propia && !esGrupo(propia) ? propia.categoria : null)}
      </div>
    );
  }

  function campoCategoria(valor: string, set: (c: string) => void, propia: string | null) {
    return (
      <label className="grid gap-1 text-xs font-medium text-[#4A4E5E]">
        Categoría
        <Combo
          value={valor}
          onChange={set}
          opciones={opcionesPara(propia)}
          inputCls={campo}
          maxLength={MAX_CATEGORIA}
          required
          placeholder={categorias.length ? "Elegí una del catálogo" : "El catálogo no tiene categorías"}
        />
        {valor.trim() && !valida(valor, propia) && (
          <span className="text-[11px] font-normal text-red-700">Elegí una categoría del catálogo.</span>
        )}
      </label>
    );
  }

  // Grupo: nombre libre y las categorías del catálogo que junta (más las que
  // ya tenía, aunque hoy no tengan eventos).
  function campoGrupo(b: Borrador, set: (b: Borrador) => void, propia: TarjetaCarrusel | null) {
    const elegidas = new Set(b.competiciones.map(plano));
    const opciones = [...categorias];
    for (const c of propia?.competiciones ?? []) {
      if (!opciones.some((x) => plano(x) === plano(c))) opciones.push(c);
    }
    opciones.sort((x, y) => x.localeCompare(y, "es"));
    const alternar = (c: string) =>
      set({
        ...b,
        competiciones: elegidas.has(plano(c))
          ? b.competiciones.filter((x) => plano(x) !== plano(c))
          : [...b.competiciones, c],
      });
    return (
      <div className="space-y-2">
        <label className="grid gap-1 text-xs font-medium text-[#4A4E5E]">
          Nombre de la tarjeta
          <input
            className={campo}
            value={b.categoria}
            onChange={(e) => set({ ...b, categoria: e.target.value })}
            maxLength={MAX_CATEGORIA}
            placeholder="Por ejemplo: Fútbol"
            required
          />
          {b.categoria.trim() && nombreUsado(b.categoria, propia?.id ?? null) && (
            <span className="text-[11px] font-normal text-red-700">Ya hay una tarjeta con ese nombre.</span>
          )}
        </label>
        <fieldset className="grid gap-1 text-xs font-medium text-[#4A4E5E]">
          <legend className="mb-1">
            Categorías que junta{" "}
            <span className="font-normal text-muted">
              ({b.competiciones.length} elegida{b.competiciones.length === 1 ? "" : "s"}, hasta {MAX_COMPETICIONES})
            </span>
          </legend>
          {opciones.length === 0 ? (
            <p className="font-normal text-muted">El catálogo no tiene categorías.</p>
          ) : (
            <div className="grid max-h-56 gap-x-4 gap-y-1 overflow-y-auto rounded-lg border border-line p-2 sm:grid-cols-2">
              {opciones.map((c) => {
                const enCatalogo = categorias.some((x) => plano(x) === plano(c));
                return (
                  <label key={c} className="flex items-center gap-2 py-0.5 font-normal text-ink">
                    <input
                      type="checkbox"
                      checked={elegidas.has(plano(c))}
                      onChange={() => alternar(c)}
                      disabled={!elegidas.has(plano(c)) && b.competiciones.length >= MAX_COMPETICIONES}
                    />
                    <span>
                      {c}
                      {!enCatalogo && <span className="text-muted"> (hoy sin eventos)</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>
      </div>
    );
  }

  return (
    <section className="card-shadow mt-6 overflow-hidden rounded-2xl" data-editando={encuadrando || editando ? "" : undefined}>
      <div className="surface-ink punch-b px-5 py-4 text-white">
        <p className="text-[10px] font-medium uppercase tracking-[0.25em] text-white/50">Home pública</p>
        <h2 className="mt-0.5 font-display text-lg font-bold tracking-tight">Carrusel de categorías</h2>
      </div>
      <div className="punch-t bg-white">
        <div className="perf-line-light mx-5" />
        <div className="space-y-4 p-5">
          <p className="text-sm text-[#4A4E5E]">
            Lo que cargues acá es lo que se ve al final de la home, en este orden: entre {MIN_CARRUSEL} y{" "}
            {MAX_CARRUSEL} tarjetas, cada una con su foto. Una tarjeta es una categoría del catálogo o un grupo con
            nombre propio que junta varias (por ejemplo «Fútbol»). No vencen: una tarjeta se queda hasta que la
            saques, aunque se quede sin eventos. Tocarla abre la tienda con los eventos de esa categoría o de todo el
            grupo.{" "}
            <b>Sin foto no se muestra.</b> Los cambios se ven en la home sin desplegar.
          </p>
          <p className="text-xs text-muted">
            Conviene foto genérica (un estadio lleno, una largada, un escenario) antes que escudos o jugadores: esas
            tienen derechos. JPG, PNG o WEBP de al menos {MIN_RECORTE.w}×{MIN_RECORTE.h} px; al subirla elegís qué
            parte se ve.
          </p>

          {!cargando && (
            <p
              className={`rounded-lg px-3 py-2 text-sm font-medium ${
                visibles >= MIN_CARRUSEL ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"
              }`}
            >
              {visibles} de {MAX_CARRUSEL} se muestran en la home
              {visibles < MIN_CARRUSEL && ` — conviene tener al menos ${MIN_CARRUSEL}`}.
            </p>
          )}

          {aviso && (
            <p
              className={`rounded-lg px-3 py-2 text-sm font-medium ${
                aviso.tipo === "ok" ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"
              }`}
              role="status"
            >
              {aviso.msg}
            </p>
          )}

          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onArchivo} />

          {cargando ? (
            <p className="text-sm text-muted">Cargando…</p>
          ) : ordenadas.length === 0 ? (
            <p className="text-sm text-muted">Todavía no hay tarjetas en el carrusel: la home no lo muestra.</p>
          ) : (
            <ol className="divide-y divide-line rounded-xl border border-line">
              {ordenadas.map((t, i) => {
                const estado = estados.get(t.id) ?? "sin_foto";
                const enEdicion = editando?.id === t.id;
                return (
                  <li key={t.id} className="flex flex-wrap items-start gap-3 px-3 py-3 sm:flex-nowrap">
                    <span className="w-5 pt-1 text-center font-mono text-xs text-muted">{i + 1}</span>
                    <button
                      type="button"
                      onClick={() => elegirFoto({ id: t.id, categoria: t.categoria })}
                      disabled={ocupado}
                      title={t.imagen_url ? "Cambiar la foto" : "Agregar foto"}
                      className="relative flex aspect-[4/3] w-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-canvas text-xs font-semibold text-muted hover:border-brand hover:text-brand disabled:opacity-50"
                    >
                      {t.imagen_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={t.imagen_url} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        "+ Foto"
                      )}
                    </button>
                    {enEdicion ? (
                      <form className="min-w-0 flex-1 space-y-2" onSubmit={guardarEdicion}>
                        {campos(editando, (b) => setEditando({ id: t.id, ...b }), t)}
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={ocupado || !listo(editando, t)}
                            className="rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditando(null)}
                            className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold"
                          >
                            Cancelar
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold leading-tight">{t.categoria}</p>
                        {esGrupo(t) && (
                          <p className="mt-0.5 text-xs text-muted">Junta: {t.competiciones.join(" · ")}</p>
                        )}
                        {!(esGrupo(t) ? t.competiciones : [t.categoria]).some((x) =>
                          categorias.some((c) => plano(c) === plano(x))
                        ) && (
                          <p className="mt-0.5 text-xs text-muted">
                            Hoy sin eventos en el catálogo: la tienda va a mostrar «no hay resultados».
                          </p>
                        )}
                        <span
                          className={`mt-1.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${ESTADO[estado].clase}`}
                        >
                          {ESTADO[estado].texto}
                        </span>
                      </div>
                    )}
                    {!enEdicion && (
                      <div className="flex shrink-0 gap-1">
                        <button
                          onClick={() => mover(t.id, -1)}
                          disabled={ocupado || i === 0}
                          aria-label="Subir"
                          className="h-8 w-8 rounded border border-line text-xs hover:bg-canvas disabled:opacity-30"
                        >
                          ↑
                        </button>
                        <button
                          onClick={() => mover(t.id, 1)}
                          disabled={ocupado || i === ordenadas.length - 1}
                          aria-label="Bajar"
                          className="h-8 w-8 rounded border border-line text-xs hover:bg-canvas disabled:opacity-30"
                        >
                          ↓
                        </button>
                        <button
                          onClick={() => setEditando({ id: t.id, ...borradorDe(t) })}
                          disabled={ocupado}
                          className="h-8 rounded border border-line px-2 text-xs hover:bg-canvas disabled:opacity-30"
                        >
                          Editar
                        </button>
                        <button
                          onClick={() => sacar(t)}
                          disabled={ocupado}
                          aria-label="Sacar del carrusel"
                          className="h-8 w-8 rounded border border-line text-xs text-red-700 hover:bg-red-50 disabled:opacity-30"
                        >
                          ✕
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {!cargando &&
            (lleno ? (
              <p className="text-xs text-muted">Ya hay {MAX_CARRUSEL} tarjetas: sacá una para sumar otra.</p>
            ) : (
              <form className="space-y-3 rounded-xl border border-dashed border-line p-4" onSubmit={agregar}>
                <p className="text-sm font-semibold">Sumar una tarjeta</p>
                {campos(nueva, setNueva, null)}
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => elegirFoto({ id: null, categoria: nueva.categoria })}
                    disabled={ocupado}
                    className="relative flex aspect-[4/3] w-28 items-center justify-center overflow-hidden rounded-md border-2 border-dashed border-line text-xs font-semibold text-muted hover:border-brand hover:text-brand disabled:opacity-40"
                  >
                    {fotoNueva ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={fotoNueva.url} alt="" className="h-full w-full object-cover" />
                    ) : (
                      "+ Foto"
                    )}
                  </button>
                  <button
                    type="submit"
                    disabled={ocupado || !listo(nueva, null)}
                    className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Sumar al carrusel
                  </button>
                </div>
              </form>
            ))}
        </div>
      </div>

      {encuadrando && (
        <EncuadreFoto
          archivo={encuadrando.archivo}
          competicion={encuadrando.categoria || "Categoría"}
          evento={null}
          onListo={onEncuadrada}
          onCancelar={() => setEncuadrando(null)}
        />
      )}
    </section>
  );
}
