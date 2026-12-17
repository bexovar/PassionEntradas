// Botón "Panel" del header de la tienda, solo para el staff: el admin abre la
// tienda desde el panel y antes no tenía cómo volver (había que tipear la URL
// o buscar la pestaña). El destino lo decide el servidor con el rol ya
// verificado (lib/ruteo.ts, panelDe); null = cliente, no se muestra.
//
// <a> y no <Link>: carga completa, igual que el botón "Tienda" del panel. La
// tienda y el panel tienen estilos distintos (tienda.css vs. Tailwind).
export function PanelLink({ href, label }: { href: string | null | undefined; label: string }) {
  if (!href) return null;
  return (
    <a className="panel-nav" href={href} title={label}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="3" y="3" width="7" height="9" rx="1.5" />
        <rect x="14" y="3" width="7" height="5" rx="1.5" />
        <rect x="14" y="12" width="7" height="9" rx="1.5" />
        <rect x="3" y="16" width="7" height="5" rx="1.5" />
      </svg>
      {label}
    </a>
  );
}
