import { test, mock } from "node:test";
import { strictEqual } from "node:assert/strict";
import { loginErrorMessage, SERVER_UNAVAILABLE } from "../lib/auth/login-error";
import { bcryptAdapter } from "../lib/bcrypt";

let user: Record<string, unknown> | null = null;

// Mock global prisma antes de importar la ruta
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = { users: { findUnique: async () => user } };
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

async function login(password: string, ip: string) {
  const { POST } = await import("../app/api/auth/login/route");
  return POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: JSON.stringify({ email: "pendiente@usco.edu.co", password }),
    }),
  );
}

test("the login screen shows the reason the server gave", () => {
  strictEqual(loginErrorMessage(401, { error: "Credenciales inválidas" }), "Credenciales inválidas");
  strictEqual(loginErrorMessage(403, { error: "Cuenta pendiente" }), "Cuenta pendiente");
  strictEqual(loginErrorMessage(429, { error: "Demasiados intentos" }), "Demasiados intentos");
});

test("server failures and non-JSON answers are reported as unavailable", () => {
  strictEqual(loginErrorMessage(500, { error: "Error interno del servidor" }), SERVER_UNAVAILABLE);
  strictEqual(loginErrorMessage(504, null), SERVER_UNAVAILABLE);
  strictEqual(loginErrorMessage(400, {}), SERVER_UNAVAILABLE);
});

test("a pending account is only revealed to whoever knows its password", async () => {
  // La ruta deja un temporizador de 16 minutos por cada intento fallido
  mock.timers.enable({ apis: ["setTimeout"] });
  user = {
    id: 5n,
    email: "pendiente@usco.edu.co",
    name: "P",
    last_name: "Q",
    is_active: false,
    password: await bcryptAdapter.hash("Correcta1!"),
    roles: { name: "user" },
  };
  strictEqual((await login("Mala12345!", "10.0.0.1")).status, 401);
  strictEqual((await login("Correcta1!", "10.0.0.2")).status, 403);
});
