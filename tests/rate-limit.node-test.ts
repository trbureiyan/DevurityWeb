import { test, beforeEach } from "node:test";
import { strictEqual, deepStrictEqual, ok } from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";
import bcrypt from "bcryptjs";

process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";
process.env.ALTCHA_HMAC_SECRET = "altcha-test-secret";

// se generan en cada corrida: no hay credenciales escritas en el repositorio
const PASSWORD = randomBytes(18).toString("base64url");
const WRONG = `${PASSWORD}x`;
const VICTIM = "victima@usco.edu.co";
const OWN = "propia@usco.edu.co";
const PENDING = "pendiente@usco.edu.co";
// coste mínimo: aquí se prueban los topes, no el hash
const hash = bcrypt.hash(PASSWORD, 4);

// Imita en memoria lo que hace la tabla rate_limits; el SQL real se comprobó aparte contra Postgres
const rows = new Map<string, { count: number; reset_at: Date }>();
let limiterDown = false;
let releaseDown = false;
let deleteDown = false;
// corre una vez mientras el ingreso está autenticando, entre el conteo y la devolución
let whileAuthenticating: (() => Promise<void>) | null = null;
// para fijar el orden entre peticiones simultáneas: avisos por cada cuenta de red y freno a las devoluciones
const onNetworkCount = new Map<number, () => void>();
let refundGate: Promise<void> | null = null;
const networkCountReaches = (count: number) => new Promise<void>((resolve) => onNetworkCount.set(count, resolve));
const down = () => {
  if (limiterDown) throw new Error("rate_limits no disponible");
};

const sameWindow = (row: { reset_at: Date }, resetAt?: Date) => !resetAt || row.reset_at.getTime() === resetAt.getTime();
const countOf = (bucket: string) => [...rows].find(([key]) => key.startsWith(`${bucket}:`))?.[1].count ?? 0;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  $queryRaw: async (_sql: TemplateStringsArray, key: string, resetAt: Date, now: Date) => {
    down();
    const row = rows.get(key);
    const next =
      !row || row.reset_at <= now ? { count: 1, reset_at: resetAt } : { count: row.count + 1, reset_at: row.reset_at };
    rows.set(key, next);
    if (key.startsWith("login-ip:")) onNetworkCount.get(next.count)?.();
    return [{ ...next }];
  },
  rate_limits: {
    updateMany: async ({ where }: { where: { key: string; reset_at?: Date } }) => {
      down();
      if (releaseDown) throw new Error("no se pudo devolver");
      await refundGate;
      const row = rows.get(where.key);
      if (row && row.count > 0 && sameWindow(row, where.reset_at)) row.count -= 1;
    },
    deleteMany: async ({ where }: { where: { key?: string; reset_at?: Date | { lte: Date } } }) => {
      down();
      if (deleteDown && where.key) throw new Error("no se pudo borrar");
      if (where.key) {
        const row = rows.get(where.key);
        if (row && sameWindow(row, where.reset_at as Date | undefined)) rows.delete(where.key);
      } else if (where.reset_at && "lte" in where.reset_at) {
        for (const [key, row] of rows) if (row.reset_at <= where.reset_at.lte) rows.delete(key);
      }
    },
  },
  users: {
    findUnique: async ({ where }: { where: { email: string } }) => {
      const hook = whileAuthenticating;
      whileAuthenticating = null;
      await hook?.();
      return [VICTIM, OWN, PENDING].includes(where.email)
        ? { id: 1n, email: where.email, password: await hash, name: "N", last_name: "A", is_active: where.email !== PENDING, roles: { name: "user" } }
        : null;
    },
  },
};

const mails: string[] = [];
nodemailer.createTransport = (() => ({
  sendMail: async (mail: { to: string }) => void mails.push(mail.to),
})) as unknown as typeof nodemailer.createTransport;

beforeEach(() => {
  rows.clear();
  mails.length = 0;
  limiterDown = false;
  releaseDown = false;
  deleteDown = false;
  whileAuthenticating = null;
  onNetworkCount.clear();
  refundGate = null;
});

const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}`, { method: "POST", headers, body: JSON.stringify(body) });

async function login(email: string, password: string, ip: string) {
  const { POST } = await import("../app/api/auth/login/route");
  return (await POST(post("/api/auth/login", { email, password }, { "x-forwarded-for": ip }))).status;
}

async function recover(email: string, ip: string) {
  const { POST } = await import("../app/api/auth/forgot-password/route");
  return POST(post("/api/auth/forgot-password", { email }, { "x-forwarded-for": ip }));
}

async function register(email: string, ip: string) {
  const { POST } = await import("../app/api/auth/register/route");
  return (await POST(post("/api/auth/register", { name: "Ana", lastname: "Ruiz", email }, { "x-forwarded-for": ip }))).status;
}

async function contact(headers: Record<string, string>) {
  const { POST } = await import("../app/api/contact/route");
  const { csrfAdapter } = await import("../lib/csrf");
  const { generateChallenge } = await import("../lib/altcha");
  const { solveChallenge } = await import("altcha-lib/v1");
  const challenge = await generateChallenge();
  const solution = await solveChallenge(challenge.challenge, challenge.salt, challenge.algorithm, challenge.maxnumber).promise;
  const altchaPayload = Buffer.from(JSON.stringify({ ...challenge, number: solution?.number })).toString("base64");
  const token = csrfAdapter.generateToken();
  return (
    await POST(
      post(
        "/api/contact",
        { name: "Ana", email: "ana@example.com", message: "Hola", altchaPayload },
        { ...headers, "x-csrf-token": token, cookie: `csrf_token=${token}` },
      ),
    )
  ).status;
}

const times = async <T>(n: number, fn: (i: number) => Promise<T>) => {
  const results: T[] = [];
  for (let i = 0; i < n; i++) results.push(await fn(i));
  return results;
};

test("after five wrong passwords the account is locked for that address, even with the right one", async () => {
  const wrong = await times(5, () => login(VICTIM, WRONG, "10.0.0.1"));
  ok(wrong.every((status) => status === 401), String(wrong));
  strictEqual(await login(VICTIM, WRONG, "10.0.0.1"), 429);
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.1"), 429);
});

test("signing in with another account does not reset the guesses against this one", async () => {
  await times(4, () => login(VICTIM, WRONG, "10.0.0.2"));
  strictEqual(await login(OWN, PASSWORD, "10.0.0.2"), 200);
  strictEqual(await login(VICTIM, WRONG, "10.0.0.2"), 401);
  strictEqual(await login(VICTIM, WRONG, "10.0.0.2"), 429);
});

test("nobody can lock an account for every other address", async () => {
  await times(6, () => login(VICTIM, WRONG, "10.0.0.3"));
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.4"), 200);
});

test("one address cannot keep trying different accounts", async () => {
  const wrong = await times(50, (i) => login(`nadie${i}@usco.edu.co`, WRONG, "10.0.0.5"));
  ok(wrong.every((status) => status === 401));
  strictEqual(await login("nadie50@usco.edu.co", WRONG, "10.0.0.5"), 429);
});

test("correct sign-ins do not spend the shared limit of a network", async () => {
  const good = await times(46, () => login(OWN, PASSWORD, "10.0.0.6"));
  const pending = await times(6, () => login(PENDING, PASSWORD, "10.0.0.6"));
  ok(good.every((status) => status === 200) && pending.every((status) => status === 403));
});

test("the lock ends when its window does", async () => {
  await times(6, () => login(VICTIM, WRONG, "10.0.0.7"));
  for (const row of rows.values()) row.reset_at = new Date(Date.now() - 1000);
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.7"), 200);
});

test("a broken limiter does not stop people from signing in", async () => {
  limiterDown = true;
  strictEqual(await login(OWN, PASSWORD, "10.0.0.8"), 200);
});

test("recovery sends three mails per address an hour, however it is capitalized", async () => {
  await recover(VICTIM, "10.0.1.1");
  await recover(VICTIM.toUpperCase(), "10.0.1.2");
  await recover(" Victima@usco.edu.co ", "10.0.1.3");
  const fourth = await recover(VICTIM, "10.0.1.4");
  strictEqual(fourth.status, 429);
  ok((await fourth.json()).message.startsWith("Demasiados intentos"));
  ok(Number(fourth.headers.get("retry-after")) > 0);
  deepStrictEqual(mails, [VICTIM, VICTIM, VICTIM]);
});

test("recovery answers the same for an address that does not exist", async () => {
  const statuses = await times(4, async () => (await recover("no.existe@usco.edu.co", "10.0.1.5")).status);
  strictEqual(statuses.join(), "200,200,200,429");
});

test("one address cannot send recovery mails to everyone", async () => {
  const statuses = await times(31, async (i) => (await recover(`persona${i}@usco.edu.co`, "10.0.1.6")).status);
  strictEqual(statuses.filter((status) => status === 429).length, 1);
  strictEqual(statuses[30], 429);
});

test("registration links are limited per mail address, apart from recovery", async () => {
  await times(3, () => recover("nueva@usco.edu.co", "10.0.2.1"));
  const statuses = await times(4, () => register("nueva@usco.edu.co", "10.0.2.1"));
  strictEqual(statuses.join(), "200,200,200,429");
  strictEqual(mails.length, 3);
});

test("contact allows ten messages a day and a made-up header does not reset it", async () => {
  const statuses = await times(11, (i) => contact({ "x-forwarded-for": "10.0.3.1", "cf-connecting-ip": `9.9.9.${i}` }));
  strictEqual(statuses.slice(0, 10).every((status) => status === 200), true, String(statuses));
  strictEqual(statuses[10], 429);
});

test("what is stored names no mail or address", async () => {
  await login(VICTIM, WRONG, "10.0.4.1");
  await recover(VICTIM, "10.0.4.1");
  const stored = [...rows.keys()].join(" ");
  ok(rows.size === 4 && !stored.includes("victima") && !stored.includes("10.0.4.1"), stored);
});

test("an address made of plus signs is normalized in linear time", async () => {
  const { mailbox } = await import("../lib/rateLimit");
  strictEqual(mailbox(" A+x+y@Usco.edu.co "), "a@usco.edu.co");
  strictEqual(mailbox("sin-arroba+x"), "sin-arroba+x");
  const started = performance.now();
  mailbox("+".repeat(100_000));
  ok(performance.now() - started < 200, `${performance.now() - started} ms`);
});

// --- una petición rechazada no gasta los demás cupos ---

test("an address out of recovery quota does not spend the mailbox quota", async () => {
  await times(30, (i) => recover(`persona${i}@usco.edu.co`, "10.1.0.1"));
  const blocked = await times(5, async () => (await recover(VICTIM, "10.1.0.1")).status);
  strictEqual(blocked.join(), "429,429,429,429,429");
  const elsewhere = await times(4, async (i) => (await recover(VICTIM, `10.1.0.${i + 2}`)).status);
  strictEqual(elsewhere.join(), "200,200,200,429");
});

test("an address out of registration quota does not spend the mailbox quota", async () => {
  await times(30, (i) => register(`persona${i}@usco.edu.co`, "10.1.1.1"));
  await times(5, () => register("nueva@usco.edu.co", "10.1.1.1"));
  const elsewhere = await times(4, (i) => register("nueva@usco.edu.co", `10.1.1.${i + 2}`));
  strictEqual(elsewhere.join(), "200,200,200,429");
  // el cupo de registro agotado no toca el de recuperación
  strictEqual((await recover("persona0@usco.edu.co", "10.1.1.1")).status, 200);
});

test("a mailbox out of quota does not spend the quota of the address asking", async () => {
  await times(40, () => recover(VICTIM, "10.1.2.1"));
  const others = await times(28, async (i) => (await recover(`persona${i}@usco.edu.co`, "10.1.2.1")).status);
  strictEqual(others.filter((status) => status !== 200).length, 1, String(others));
});

test("a locked account does not spend the sign-in quota of its network", async () => {
  await times(60, () => login(VICTIM, WRONG, "10.1.3.1"));
  strictEqual(countOf("login-ip"), 5);
  strictEqual(await login("nadie@usco.edu.co", WRONG, "10.1.3.1"), 401);
});

test("a network out of sign-in quota does not spend the attempts on an account", async () => {
  await times(50, (i) => login(`nadie${i}@usco.edu.co`, WRONG, "10.1.4.1"));
  const blocked = await times(6, () => login(VICTIM, WRONG, "10.1.4.1"));
  ok(blocked.every((status) => status === 429), String(blocked));
  for (const [key, row] of rows) if (key.startsWith("login-ip:")) row.reset_at = new Date(Date.now() - 1000);
  strictEqual(await login(VICTIM, PASSWORD, "10.1.4.1"), 200);
});

test("a network out of quota does not keep counting the requests it rejects", async () => {
  await times(60, (i) => login(`nadie${i}@usco.edu.co`, WRONG, "10.1.8.1"));
  strictEqual(countOf("login-ip"), 50);
});

test("a request rejected by the network gives its count back even while another is being refunded", async () => {
  await times(5, () => login(VICTIM, WRONG, "10.1.9.1"));
  await times(44, (i) => login(`nadie${i}@usco.edu.co`, WRONG, "10.1.9.1"));
  // la primera ocupa el último cupo de la red y la rechaza su cuenta; la segunda ya no cabe en la red
  // la primera no devuelve nada hasta que la segunda haya contado; sin esto el orden depende de la máquina
  const firstCounted = networkCountReaches(50);
  refundGate = networkCountReaches(51);
  const first = login(VICTIM, WRONG, "10.1.9.1");
  await firstCounted;
  const second = login(OWN, PASSWORD, "10.1.9.1");
  strictEqual((await Promise.all([first, second])).join(), "429,429");
  strictEqual(countOf("login-ip"), 49);
  strictEqual(await login(OWN, PASSWORD, "10.1.9.1"), 200);
});

test("a failed refund does not let a rejected request through", async () => {
  await times(3, () => recover(VICTIM, "10.1.5.1"));
  releaseDown = true;
  strictEqual((await recover(VICTIM, "10.1.5.1")).status, 429);
});

test("simultaneous requests get exactly the quota", async () => {
  const sameMailbox = await Promise.all(Array.from({ length: 20 }, (_, i) => recover(VICTIM, `10.1.6.${i}`)));
  strictEqual(sameMailbox.filter((response) => response.status === 200).length, 3);
  const sameAddress = await Promise.all(
    Array.from({ length: 40 }, (_, i) => recover(`persona${i}@usco.edu.co`, "10.1.7.1")),
  );
  strictEqual(sameAddress.filter((response) => response.status === 200).length, 30);
});

// --- la devolución tras ingresar solo toca la ventana en la que se contó ---

test("a sign-in that outlives its window leaves the new one alone", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
  whileAuthenticating = async () => {
    t.mock.timers.tick(16 * 60_000);
    await times(4, () => login(VICTIM, WRONG, "10.2.0.1"));
  };
  strictEqual(await login(VICTIM, PASSWORD, "10.2.0.1"), 200);
  deepStrictEqual([countOf("login-account"), countOf("login-ip")], [4, 4]);
});

test("a sign-in admitted while the limiter was down refunds nothing", async () => {
  await times(4, () => login(VICTIM, WRONG, "10.2.1.1"));
  limiterDown = true;
  whileAuthenticating = async () => {
    limiterDown = false;
  };
  strictEqual(await login(VICTIM, PASSWORD, "10.2.1.1"), 200);
  deepStrictEqual([countOf("login-account"), countOf("login-ip")], [4, 4]);
});

test("simultaneous right and wrong passwords only charge the network for the wrong ones", async () => {
  const statuses = await Promise.all(
    [WRONG, WRONG, PASSWORD, WRONG].map((password) => login(VICTIM, password, "10.2.2.1")),
  );
  strictEqual(statuses.join(), "401,401,200,401");
  strictEqual(countOf("login-ip"), 3);
});

test("an alias of someone's address does not use up their recovery", async () => {
  // el alias no es ninguna cuenta: no envía nada, así que tampoco puede dejar sin enlace al titular
  await times(4, () => recover("victima+otro@usco.edu.co", "10.3.0.1"));
  strictEqual((await recover(VICTIM, "10.3.0.2")).status, 200);
  deepStrictEqual(mails, [VICTIM]);
});

test("a failure clearing the account still refunds the network", async () => {
  deleteDown = true;
  strictEqual(await login(VICTIM, PASSWORD, "10.3.1.1"), 200);
  strictEqual(countOf("login-ip"), 0);
});
