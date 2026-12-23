import { NextRequest, NextResponse } from "next/server";
import { updateUserStatus } from "@/repositories/admin/users.repositories";
import { extractTokenFromCookies, validateAuthToken } from "@/lib/auth/utils";
import { csrfAdapter } from "@/lib/csrf";
import { logger } from "@/lib/logger";

export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        // el middleware ya verifica CSRF; este guard añade rechazo explícito si llega sin token
        const csrfHeader = request.headers.get("x-csrf-token");
        const csrfCookie = request.cookies.get("csrf_token")?.value;
        if (!csrfHeader || !csrfCookie || !csrfAdapter.validateToken(csrfHeader, csrfCookie)) {
            return NextResponse.json({ error: "Token CSRF requerido" }, { status: 403 });
        }

        // Prevent self-deactivation
        const token = extractTokenFromCookies(request);
        if (!token) {
            return NextResponse.json({ error: "No autenticado" }, { status: 401 });
        }

        const decoded = await validateAuthToken(token);
        if (decoded.role !== "admin") {
            return NextResponse.json({ error: "Acceso restringido" }, { status: 403 });
        }
        if (decoded.sub === id) {
            return NextResponse.json({ error: "No puedes desactivar tu propia cuenta" }, { status: 403 });
        }

        const { is_active } = await request.json();

        if (typeof is_active !== "boolean") {
            return NextResponse.json({ error: "Estado inválido" }, { status: 400 });
        }

        const updatedUser = await updateUserStatus(id, is_active);
        return NextResponse.json({ message: "Estado actualizado", user: updatedUser });
    } catch (error) {
        logger.error("Error updating user status", error);
        return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
    }
}
