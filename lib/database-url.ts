/**
 * Neon suspende la base sin uso y tarda en despertar; el plazo por defecto de
 * Prisma para conectar (5 s) se queda corto en ese primer intento. El pool deja
 * de esperar a los 10 s aunque la conexión siga abriéndose, así que su plazo
 * tiene que ser mayor o el de conexión no llega a aplicarse.
 */
export function withConnectTimeout(url: string | undefined): string | undefined {
  if (!url) return url;
  // Prisma lee los nombres ya decodificados (pool%5Ftimeout cuenta). La dirección
  // no se reescribe: lo que falte se añade al final.
  const start = url.indexOf("?");
  const params = new URLSearchParams(start < 0 ? "" : url.slice(start + 1));
  const missing: string[] = [];
  if (!params.has("connect_timeout")) missing.push("connect_timeout=15");
  if (!params.has("pool_timeout")) {
    const connect = Number(params.get("connect_timeout")) || 15;
    missing.push(`pool_timeout=${connect + 5}`);
  }
  if (missing.length === 0) return url;
  return `${url}${start < 0 ? "?" : "&"}${missing.join("&")}`;
}
