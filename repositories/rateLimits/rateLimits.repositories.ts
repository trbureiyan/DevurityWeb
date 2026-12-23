import prisma from "@/lib/postgresDriver";

/**
 * Suma un intento y devuelve el contador. Es una sola sentencia para que dos
 * peticiones simultáneas no puedan leer el mismo valor.
 *
 * @param key - Identificador opaco del contador.
 * @param resetAt - Cuándo caduca si la ventana empieza ahora.
 * @param now - Momento del intento.
 */
export async function countAttempt(key: string, resetAt: Date, now: Date) {
  const [row] = await prisma.$queryRaw<{ count: number; reset_at: Date }[]>`
    INSERT INTO rate_limits (key, count, reset_at) VALUES (${key}, 1, ${resetAt})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.reset_at <= ${now} THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= ${now} THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
    RETURNING count, reset_at
  `;
  return row;
}

export async function releaseAttempt(key: string) {
  await prisma.rate_limits.updateMany({
    where: { key, count: { gt: 0 } },
    data: { count: { decrement: 1 } },
  });
}

export async function deleteCounter(key: string) {
  await prisma.rate_limits.deleteMany({ where: { key } });
}

export async function deleteExpiredCounters(now: Date) {
  await prisma.rate_limits.deleteMany({ where: { reset_at: { lte: now } } });
}
