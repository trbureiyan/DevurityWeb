import { errorRequest } from "@/lib/error";
import { generateToken } from "@/lib/jwt";
import { bcryptAdapter } from "@/lib/bcrypt";
import { emailUniversity } from "@/lib/regex";
import { findByEmailWithRole } from "@/repositories/users/users.repositories";
import { logger } from "@/lib/logger";
import { consume, getClientIp, loginSucceeded, tooManyAttempts, type Counter } from "@/lib/rateLimit";

export async function POST(request: Request) {
  try {
    const { email, password } = await request.json();

    // Normalización de datos
    const normalizedEmail = email?.trim().toLowerCase() || "";
    const normalizedPassword = password || "";

    if (!normalizedEmail || !normalizedPassword) {
      return new Response(
        JSON.stringify(errorRequest("", "Email y contraseña son requeridos")),
        {
          status: 422,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    if (!emailUniversity(normalizedEmail)) {
      return new Response(
        JSON.stringify(
          errorRequest("email", "Debe ser un email universitario válido"),
        ),
        {
          status: 422,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    // se cuenta antes de mirar la contraseña: así las peticiones en paralelo no se cuelan
    const ip = getClientIp(request);
    const account: Counter = ["login-account", `${normalizedEmail}|${ip}`];
    const network: Counter = ["login-ip", ip];
    const { blockedUntil, holds } = await consume(network, account);
    if (blockedUntil) {
      const { message, headers } = tooManyAttempts(blockedUntil);
      return new Response(JSON.stringify({ error: message }), { status: 429, headers });
    }

    const user = await findByEmailWithRole(normalizedEmail);

    if (!user) {
      return new Response(
        JSON.stringify({
          error: "Credenciales inválidas",
        }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const isPasswordValid = await bcryptAdapter.compare(
      normalizedPassword,
      user.password,
    );
    if (!isPasswordValid) {
      return new Response(
        JSON.stringify({
          error: "Credenciales inválidas",
        }),
        {
          status: 401,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    await loginSucceeded(...holds);

    // Después de la contraseña: el estado de la cuenta solo se revela a quien la conoce
    if (!user.is_active) {
      return new Response(
        JSON.stringify({
          error: "Tu cuenta está pendiente de aprobación por un administrador",
        }),
        {
          status: 403,
          headers: { "Content-Type": "application/json" },
        },
      );
    }

    const tokenPayload = {
      sub: user.id.toString(),
      role: user.roles.name,
    };

    const token = await generateToken(tokenPayload, 14400);

    let redirectTo = `/profile/${user.id}`;

    if (user.roles.name === "admin") {
      redirectTo = "/admin";
    } else if (user.roles.name === "content_manager") {
      redirectTo = "/content_manager";
    } else if (user.roles.name === "lead_project") {
      redirectTo = "/leader_proyect";
    }

    const cookie = `auth_token=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=14400${
      process.env.NODE_ENV === "production" ? "; Secure" : ""
    }`;

    return new Response(
      JSON.stringify({
        success: true,
        redirectTo,
        user: {
          id: user.id.toString(),
          email: user.email,
          name: user.name,
          last_name: user.last_name,
          role: user.roles.name,
          is_active: user.is_active,
        },
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Set-Cookie": cookie,
        },
      },
    );
  } catch (error) {
    logger.error("Error en login", error);
    return new Response(
      JSON.stringify({
        error: "Error interno del servidor",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
}
