// Empaquetado del catálogo para mandarlo del server al navegador.
//
// Como objetos, cada una de las ~2300 filas repite los nombres de los campos y
// los textos del evento (nombre, competición, ciudad, URL del mapa...): ~900 KB
// que el celular tiene que bajar, parsear e hidratar. Empaquetado por columnas,
// con cada valor distinto guardado UNA vez, pesa una fracción. El navegador lo
// desarma con desempacarCatalogo() y obtiene exactamente las mismas filas
// (mismo contenido; lo cubren los tests).
//
// Listas de textos (las fotos de un sector, TKT-38): cada lista viaja como un
// texto JSON y el campo queda anotado en `a` para volver a armarla. Un mismo
// campo no puede mezclar listas con textos sueltos (sería ambiguo).

type Primitivo = string | number | boolean | null;

export type CatalogoCompacto = {
  n: number; // cantidad de filas
  // Por campo: [nombre, valores distintos, índice por fila (-1 = no está)].
  c: [string, Primitivo[], number[]][];
  // Campos que son listas de textos (cada valor no nulo es la lista en JSON).
  a?: string[];
};

export function empacarCatalogo<T extends object>(rows: T[]): CatalogoCompacto {
  const campos: string[] = [];
  const vistos = new Set<string>();
  for (const r of rows)
    for (const k of Object.keys(r))
      if (!vistos.has(k)) {
        vistos.add(k);
        campos.push(k);
      }
  const listas = new Set<string>();
  const c: CatalogoCompacto["c"] = campos.map((campo) => {
    const valores: Primitivo[] = [];
    const indice = new Map<Primitivo, number>();
    const idx = rows.map((r) => {
      const v = (r as Record<string, unknown>)[campo];
      if (v === undefined) return -1;
      let p: Primitivo;
      if (Array.isArray(v) && v.every((x) => typeof x === "string")) {
        listas.add(campo);
        p = JSON.stringify(v);
      } else if (v !== null && typeof v === "object") {
        throw new Error(`empacarCatalogo: el campo ${campo} no es un valor simple`);
      } else {
        p = v as Primitivo;
      }
      let i = indice.get(p);
      if (i === undefined) {
        i = valores.length;
        valores.push(p);
        indice.set(p, i);
      }
      return i;
    });
    return [campo, valores, idx];
  });
  for (const [campo, valores] of c) {
    if (listas.has(campo) && valores.some((v) => v !== null && !String(v).startsWith("["))) {
      throw new Error(`empacarCatalogo: el campo ${campo} mezcla listas con valores sueltos`);
    }
  }
  return listas.size > 0 ? { n: rows.length, c, a: Array.from(listas) } : { n: rows.length, c };
}

export function desempacarCatalogo<T>(cat: CatalogoCompacto): T[] {
  const rows: Record<string, Primitivo | string[]>[] = Array.from({ length: cat.n }, () => ({}));
  const listas = new Set(cat.a ?? []);
  for (const [campo, valores, idx] of cat.c) {
    // Cada lista se arma una vez por valor distinto (se comparten entre filas
    // de solo lectura, igual que los textos).
    const armados = listas.has(campo)
      ? valores.map((v) => (v === null ? null : (JSON.parse(String(v)) as string[])))
      : valores;
    for (let i = 0; i < cat.n; i++) {
      if (idx[i] !== -1) rows[i][campo] = armados[idx[i]];
    }
  }
  return rows as unknown as T[];
}
