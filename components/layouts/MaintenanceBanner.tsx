/**
 * Anuncio global que se muestra en la parte superior de todas las páginas.
 *
 * Informa que la plataforma está en mantenimiento y actualización mientras se
 * termina de reducir la deuda técnica y se estabiliza una versión estable.
 * Para retirarlo, basta con quitar su uso en `app/layout.tsx`.
 */
export default function MaintenanceBanner() {
  return (
    <div
      role="status"
      className="w-full border-b border-amber-400/40 bg-amber-500/15 px-4 py-2 text-center text-sm text-amber-100"
    >
      <p className="mx-auto max-w-[1440px] leading-snug">
        <span className="font-bold">Plataforma en mantenimiento.</span>{" "}
        Estamos realizando actualizaciones mientras terminamos de cubrir la
        deuda técnica y estabilizamos una versión estable.
      </p>
    </div>
  );
}
