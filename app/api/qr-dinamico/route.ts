import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import prisma from "@/lib/postgresDriver";
import { extractTokenFromCookies } from "@/lib/auth/utils";
import { verifyJwtPayload } from "@/lib/auth/jwt-edge";
import { logger } from "@/lib/logger";

// Tiempo de expiración del QR en minutos (configurable)
const QR_EXPIRATION_MINUTES = 2;

export async function POST(request: NextRequest) {
  try {
    const authToken = extractTokenFromCookies(request);
    const decoded = authToken ? await verifyJwtPayload(authToken) : null;
    if (!decoded) {
      return NextResponse.json({ error: "No autenticado" }, { status: 401 });
    }

    const { userId } = await request.json();

    if (typeof userId !== "string" || !userId) {
      return NextResponse.json(
        { error: "ID de usuario requerido" },
        { status: 400 },
      );
    }

    // Verificar si userId es un número o un username
    const isNumericId = /^\d+$/.test(userId);
    let userIdBigInt: bigint;

    if (decoded.role !== "admin") {
      if (!isNumericId || !/^\d+$/.test(decoded.sub) || BigInt(userId) !== BigInt(decoded.sub)) {
        return NextResponse.json({ error: "No puedes generar el QR de otro usuario" }, { status: 403 });
      }
    }
    
    if (isNumericId) {
      userIdBigInt = BigInt(userId);
    } else {
      // Si no es numérico, buscar por username primero
      const userByUsername = await prisma.users.findUnique({
        where: { username: userId },
        select: { id: true },
      });
      
      if (!userByUsername) {
        return NextResponse.json(
          { error: "Usuario no encontrado" },
          { status: 404 },
        );
      }
      
      userIdBigInt = userByUsername.id;
    }

    // Verificar que el usuario existe
    const usuario = await prisma.users.findUnique({
      where: { id: userIdBigInt },
      select: {
        id: true,
        name: true,
        email: true,
        roles: {
          select: {
            name: true,
          },
        },
      },
    });

    if (!usuario) {
      return NextResponse.json(
        { error: "Usuario no encontrado" },
        { status: 404 },
      );
    }

    if (decoded.role !== "admin" && decoded.sub !== userIdBigInt.toString()) {
      return NextResponse.json({ error: "No puedes generar el QR de otro usuario" }, { status: 403 });
    }

    // Generar timestamp actual y de expiración
    const timestamp = Date.now();
    const expirationTime = timestamp + QR_EXPIRATION_MINUTES * 60 * 1000;

    // Crear un token criptográficamente seguro
    const token = crypto.randomUUID();

    // Generar firma criptográfica para el QR usando el JWT_SECRET existente
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return NextResponse.json({ error: "Configuración del servidor incompleta" }, { status: 500 });
    }
    const cryptoMod = await import("crypto");
    const signature = cryptoMod.default
      .createHmac("sha256", jwtSecret)
      .update(`${usuario.id.toString()}:${timestamp}:${token}:${expirationTime}`)
      .digest("hex");

    // Datos que irán en el QR: userId + timestamp + token + signature
    const qrData = JSON.stringify({
      userId: usuario.id.toString(),
      timestamp: timestamp,
      token: token,
      expiresAt: expirationTime,
      signature: signature,
    });

    // Generar QR con los datos dinámicos
    const qrImage = await QRCode.toDataURL(qrData);

    return NextResponse.json({
      qr: qrImage,
      expiresAt: expirationTime,
      userId: usuario.id.toString(),
      usuario: {
        id: usuario.id.toString(),
        nombre: usuario.name,
        correo: usuario.email,
        role: usuario.roles?.name || "USER",
      },
    });
  } catch (error) {
    logger.error("Error al generar QR dinámico", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 },
    );
  }
}
