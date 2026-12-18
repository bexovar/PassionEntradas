export function claveCarrito(userId: string | null): string | null {
  return userId ? "tm_cart:" + userId : null;
}

export function leerCarrito<T>(storage: Pick<Storage, "getItem">, clave: string | null): T[] {
  if (!clave) return [];
  try {
    const parsed = JSON.parse(storage.getItem(clave) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
