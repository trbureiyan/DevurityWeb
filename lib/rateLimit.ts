/**
 * Límite de intentos con contadores en la base: en Vercel cada instancia tiene
 * su propia memoria, así que un Map no frena nada.
 */

import { createHmac } from "node:crypto";
import { logger } from "@/lib/logger";
import {
  countAttempt,
  deleteCounter,
  deleteExpiredCounters,
  releaseAttempt,
} from "@/repositories/rateLimits/rateLimits.repositories";

const MINUTE = 60_000;

// los topes por IP son amplios porque toda la universidad sale por las mismas
export const LIMITS = {
  "login-account": { max: 5, windowMs: 15 * MINUTE },
  "login-ip": { max: 50, windowMs: 15 * MINUTE },
  "register-email": { max: 3, windowMs: 60 * MINUTE },
  "register-ip": { max: 30, windowMs: 60 * MINUTE },
  "recovery-email": { max: 3, windowMs: 60 * MINUTE },
  "recovery-ip": { max: 30, windowMs: 60 * MINUTE },
  "contact-ip": { max: 10, windowMs: 24 * 60 * MINUTE },
} as const;

export type Bucket = keyof typeof LIMITS;
export type Counter = [bucket: Bucket, id: string];

// uno de cada tantos intentos barre lo caducado; no hace falta un cron
const PURGE_CHANCE = 0.02;

function counterKey([bucket, id]: Counter): string {
  const digest = createHmac("sha256", process.env.JWT_SECRET!).update(`${bucket}:${id}`).digest("hex");
  return `${bucket}:${digest}`;
}

/**
 * IP del cliente. Vercel sobrescribe estas cabeceras; las demás las escribe
 * quien hace la petición y no sirven para limitarlo.
 */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  return forwardedFor || request.headers.get("x-real-ip") || "unknown";
}

/** `a+b@dominio` llega al mismo buzón que `a@dominio`: para contar envíos son uno. */
export function mailbox(email: string): string {
  const value = email.trim().toLowerCase();
  // sin regex: llega texto sin validar y una repetición de "+" lo volvería cuadrático
  const at = value.lastIndexOf("@");
  const plus = value.indexOf("+");
  return plus >= 0 && plus < at ? value.slice(0, plus) + value.slice(at) : value;
}

/**
 * Suma un intento a cada contador, en orden, y se detiene en el primero que ya
 * no admite más, para no gastarle cupo a los siguientes.
 *
 * Si la base falla deja pasar: el límite no puede tumbar el acceso.
 *
 * @returns `null` si puede seguir, o cuándo se libera el contador agotado.
 */
export async function consume(...counters: Counter[]): Promise<number | null> {
  try {
    const now = new Date();
    if (Math.random() < PURGE_CHANCE) await deleteExpiredCounters(now);

    for (const counter of counters) {
      const { max, windowMs } = LIMITS[counter[0]];
      const row = await countAttempt(counterKey(counter), new Date(now.getTime() + windowMs), now);
      if (row.count > max) return row.reset_at.getTime();
    }
  } catch (error) {
    logger.error("[rateLimit] no se pudo contar el intento", error);
  }
  return null;
}

/**
 * Tras un ingreso correcto: borra los fallos de esa cuenta y devuelve el intento
 * al cupo de la red. No pone a cero el cupo de la red, o bastaría una cuenta
 * propia para seguir probando las ajenas.
 */
export async function loginSucceeded(account: Counter, network: Counter): Promise<void> {
  try {
    await deleteCounter(counterKey(account));
    await releaseAttempt(counterKey(network));
  } catch (error) {
    logger.error("[rateLimit] no se pudo devolver el intento", error);
  }
}

/** Cabecera y texto para responder 429. */
export function tooManyAttempts(resetTime: number) {
  const seconds = Math.max(1, Math.ceil((resetTime - Date.now()) / 1000));
  return {
    message: `Demasiados intentos. Intenta de nuevo en ${formatResetTime(resetTime)}.`,
    headers: { "Content-Type": "application/json", "Retry-After": String(seconds) },
  };
}

/**
 * Formatea el tiempo restante en un formato legible
 */
export function formatResetTime(resetTime: number): string {
  const diff = resetTime - Date.now();

  if (diff <= 0) return "un momento";

  const minutes = Math.ceil(diff / MINUTE);
  if (minutes < 60) {
    return `${minutes} minuto${minutes !== 1 ? "s" : ""}`;
  }

  const hours = Math.ceil(diff / (60 * MINUTE));
  return `${hours} hora${hours !== 1 ? "s" : ""}`;
}
