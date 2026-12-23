import { NextResponse } from "next/server";
import { getAdminDashboardStats } from "@/lib/data/admin";
import { logger } from "@/lib/logger";

// GET /api/admin/dashboard/summary
// Devuelve métricas consolidadas para el panel admin (usuarios, asistencias hoy, etc.).
export async function GET() {
  try {
    const stats = await getAdminDashboardStats();
    return NextResponse.json({ stats });
  } catch (error) {
    logger.error("Error fetching dashboard summary", error);
    return NextResponse.json(
      { error: "Error fetching dashboard summary" },
      { status: 500 }
    );
  }
}
