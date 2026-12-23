export const SERVER_UNAVAILABLE =
  "No pudimos conectar con el servidor. Intenta de nuevo en un momento.";

/** Texto que ve la persona cuando el inicio de sesión no se completa. */
export function loginErrorMessage(status: number, body: unknown): string {
  const reason = (body as { error?: unknown } | null)?.error;
  return status < 500 && typeof reason === "string" && reason
    ? reason
    : SERVER_UNAVAILABLE;
}
