/**
 * Neon suspende la base sin uso y tarda en despertar; el plazo por defecto de
 * Prisma para conectar (5 s) se queda corto en ese primer intento. El pool deja
 * de esperar a los 10 s aunque la conexión siga abriéndose, así que su plazo
 * tiene que ser mayor o el de conexión no llega a aplicarse.
 */
export function withConnectTimeout(url: string | undefined): string | undefined {
  if (!url) return url;
  const add = (to: string, param: string) => `${to}${to.includes("?") ? "&" : "?"}${param}`;
  const withConnect = /[?&]connect_timeout=/.test(url) ? url : add(url, "connect_timeout=15");
  if (/[?&]pool_timeout=/.test(withConnect)) return withConnect;
  const connect = Number(withConnect.match(/[?&]connect_timeout=(\d+)/)?.[1]) || 15;
  return add(withConnect, `pool_timeout=${connect + 5}`);
}
