/**
 * Neon suspende la base sin uso y tarda unos segundos en despertar; el plazo
 * por defecto de Prisma (5 s) se queda corto en ese primer intento.
 */
export function withConnectTimeout(url: string | undefined): string | undefined {
  if (!url || url.includes("connect_timeout=")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}connect_timeout=15`;
}
