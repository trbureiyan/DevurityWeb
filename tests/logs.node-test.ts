import { test } from "node:test";
import { ok, match } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// El logger decide al importarse si esta en produccion
Object.assign(process.env, { NODE_ENV: "production" });
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

const USERNAME = "persona.secreta";
const MARK = "DATO-PERSONAL-EN-EL-MENSAJE";
let failure: Error | null = null;

const user = {
  id: 4242n, email: "persona@usco.edu.co", name: "Nombre", last_name: "Apellido", username: USERNAME,
  is_active: true, roles: { name: "user" }, programs: null, user_skills: [], user_projects: [], user_platforms: [],
};

// Mock global prisma antes de importar las rutas
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  users: {
    findUnique: async () => {
      if (failure) throw failure;
      return { ...user };
    },
  },
  $transaction: async () => {
    if (failure) throw failure;
  },
};

async function captureLogs(fn: () => Promise<unknown>): Promise<string> {
  const original = { log: console.log, warn: console.warn, error: console.error };
  const lines: string[] = [];
  const push = (...args: unknown[]) =>
    void lines.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message}` : JSON.stringify(a))).join(" "));
  Object.assign(console, { log: push, warn: push, error: push });
  try {
    await fn();
  } finally {
    Object.assign(console, original);
  }
  return lines.join("\n");
}

async function profileRequest(method: "GET" | "PUT") {
  const route = await import("../app/api/auth/users/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const token = await generateToken({ sub: "4242", role: "user" });
  const request = new NextRequest(`http://localhost/api/auth/users/${USERNAME}`, {
    method,
    headers: { cookie: `auth_token=${token}` },
    ...(method === "PUT" ? { body: JSON.stringify({ motivation: "x" }) } : {}),
  });
  return route[method](request, { params: Promise.resolve({ id: USERNAME }) });
}

const leaks = (logs: string) => [USERNAME, "4242", MARK].filter((value) => logs.includes(value));

test("reading and saving a profile does not log who it is", async () => {
  const logs = await captureLogs(async () => {
    await profileRequest("GET");
    await profileRequest("PUT");
  });

  ok(leaks(logs).length === 0, logs);
});

test("a failing query is logged by its type and code, not by its message", async () => {
  failure = Object.assign(new Error(MARK), { name: "PrismaClientKnownRequestError", code: "P1001" });
  const logs = await captureLogs(async () => {
    await profileRequest("GET");
    await profileRequest("PUT");
    const { POST: login } = await import("../app/api/auth/login/route");
    await login(new NextRequest("http://localhost/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: "persona@usco.edu.co", password: "Segura123!" }),
    }));
    const { POST: forgot } = await import("../app/api/auth/forgot-password/route");
    await forgot(new Request("http://localhost/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: "persona@usco.edu.co" }),
    }) as NextRequest);
  });
  failure = null;

  ok(leaks(logs).length === 0, logs);
  match(logs, /PrismaClientKnownRequestError \(P1001\)/);
});

test("a rejected CSRF check does not log the path", async () => {
  const { middleware } = await import("../middleware");
  const logs = await captureLogs(() =>
    middleware(new NextRequest(`http://localhost/api/auth/users/${USERNAME}`, {
      method: "PUT",
      headers: { "x-csrf-token": "a".repeat(12), cookie: `csrf_token=${"b".repeat(12)}` },
    })),
  );

  ok(!logs.includes(USERNAME), logs);
});

test("API routes log through the sanitizing logger", () => {
  const files = readdirSync("app/api", { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts"));
  const direct = files.filter((file) => /console\.(log|error|info|debug)\(/.test(readFileSync(join("app/api", file), "utf8")));

  ok(files.length > 20);
  ok(direct.length === 0, direct.join(", "));
});
