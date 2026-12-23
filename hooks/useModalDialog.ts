import { useEffect, useRef, type KeyboardEvent } from "react";

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * Comportamiento común de las ventanas modales: foco atrapado, cierre con Esc,
 * fondo sin scroll y devolución del foco a quien la abrió.
 *
 * @param open - Si la ventana está abierta.
 * @param onClose - Cierra la ventana.
 * @returns `dialogRef` para el contenedor, `triggerRef` para guardar quién la abrió
 * y `onKeyDown` para el contenedor.
 */
export function useModalDialog(open: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const previousPadding = document.body.style.paddingRight;
    // se compensa el ancho de la barra para que el contenido no salte al ocultarla
    const scrollbar = window.innerWidth - root.clientWidth;
    const padding = parseFloat(getComputedStyle(document.body).paddingRight) || 0;

    root.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${padding + scrollbar}px`;
    dialogRef.current?.focus({ preventScroll: true });

    return () => {
      root.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPadding;
      trigger?.focus({ preventScroll: true });
    };
  }, [open]);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") { onClose(); return; }
    const dialog = dialogRef.current;
    if (e.key !== "Tab" || !dialog) return;

    const focusable = dialog.querySelectorAll<HTMLElement>(FOCUSABLE);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;

    // recién abierta, el foco está en el contenedor: hacia atrás también hay que dar la vuelta
    if (e.shiftKey && (active === first || active === dialog)) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first?.focus();
    }
  }

  return { dialogRef, triggerRef, onKeyDown };
}
