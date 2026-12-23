/**
 * Dirección base para los enlaces que se envían por correo.
 * Sin NEXT_PUBLIC_APP_URL se usan las variables que pone Vercel, no la
 * cabecera Host, salvo en local.
 */
export function appUrl(request: Request): string {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;

  const host =
    process.env.VERCEL_ENV === "production"
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL
      : process.env.VERCEL_URL;

  return host ? `https://${host}` : new URL(request.url).origin;
}
