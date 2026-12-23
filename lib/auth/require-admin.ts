import { NextRequest, NextResponse } from "next/server";
import { extractTokenFromCookies, validateAuthToken } from "./utils";

/**
 * Exige una sesión de administrador en un route handler.
 *
 * @returns `null` si la petición puede continuar, o la respuesta 401/403 que
 * el handler debe retornar tal cual.
 */
export async function rejectUnlessAdmin(
  request: NextRequest,
): Promise<NextResponse | null> {
  const token = extractTokenFromCookies(request);
  if (!token) {
    return NextResponse.json({ success: false, error: "No autenticado" }, { status: 401 });
  }

  try {
    const { role } = await validateAuthToken(token);
    if (role !== "admin") {
      return NextResponse.json({ success: false, error: "Acceso restringido" }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ success: false, error: "Sesión inválida" }, { status: 401 });
  }

  return null;
}
