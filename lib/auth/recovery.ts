import { createHmac } from "crypto";

/**
 * Huella de la contraseña vigente, incluida en el enlace de recuperación.
 * Al cambiar la contraseña cambia la huella, así que todos los enlaces
 * emitidos antes dejan de servir sin guardar estado adicional.
 */
export function passwordFingerprint(passwordHash: string): string {
  return createHmac("sha256", process.env.JWT_SECRET!)
    .update(`recovery:${passwordHash}`)
    .digest("base64url")
    .slice(0, 22);
}
