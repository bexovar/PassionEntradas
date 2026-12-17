import { redirect } from "next/navigation";
import { getRol, puedeVerTienda, type Rol } from "@/lib/auth";
import { isMock, MOCK_USER } from "@/lib/mock-db";
import { usuarioVerificado } from "@/lib/usuario-verificado";

// Defensa en profundidad para la tienda (/entradas, /buscar). El middleware
// solo verificó el token (claims, ver lib/claims.ts); acá usuarioVerificado()
// confirma la sesión contra Auth: una cookie forjada, revocada o de alguien
// desactivado rebota igual. Sin sesión con acceso (staff o cliente aprobado)
// -> al login de cliente.
//
// Devuelve el rol (ya verificado) para que la página sepa si mostrar el botón
// "Panel" del staff (lib/ruteo.ts, panelDe). En el modo demo, el del admin
// demo.
//
// Consecuencia: la página que llama a esto se vuelve dinámica (lee cookies).
// Es lo correcto para un área privada; la landing pública (/) no lo usa.
export async function requireAccesoTienda(): Promise<Rol> {
  if (isMock()) return MOCK_USER.rol;
  const user = await usuarioVerificado();
  const rol = user ? getRol(user) : null;
  if (!rol || !puedeVerTienda(rol)) {
    redirect("/ingresar");
  }
  return rol;
}
