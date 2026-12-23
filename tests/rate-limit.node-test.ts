import { test, beforeEach } from "node:test";
import { strictEqual, ok } from "node:assert/strict";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";
import bcrypt from "bcryptjs";

process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";
process.env.ALTCHA_HMAC_SECRET = "altcha-test-secret";

const PASSWORD = "Correcta1!";
const VICTIM = "victima@usco.edu.co";
const OWN = "propia@usco.edu.co";
const PENDING = "pendiente@usco.edu.co";
// coste mínimo: aquí se prueban los topes, no el hash
const hash = bcrypt.hash(PASSWORD, 4);

// Imita en memoria lo que hace la tabla rate_limits; el SQL real se comprobó aparte contra Postgres
const rows = new Map<string, { count: number; reset_at: Date }>();
let limiterDown = false;
const down = () => {
  if (limiterDown) throw new Error("rate_limits no disponible");
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  $queryRaw: async (_sql: TemplateStringsArray, key: string, resetAt: Date, now: Date) => {
    down();
    const row = rows.get(key);
    const next =
      !row || row.reset_at <= now ? { count: 1, reset_at: resetAt } : { count: row.count + 1, reset_at: row.reset_at };
    rows.set(key, next);
    return [next];
  },
  rate_limits: {
    updateMany: async ({ where }: { where: { key: string } }) => {
      down();
      const row = rows.get(where.key);
      if (row && row.count > 0) row.count -= 1;
    },
    deleteMany: async ({ where }: { where: { key?: string; reset_at?: { lte: Date } } }) => {
      down();
      if (where.key) rows.delete(where.key);
      if (where.reset_at) {
        for (const [key, row] of rows) if (row.reset_at <= where.reset_at.lte) rows.delete(key);
      }
    },
  },
  users: {
    findUnique: async ({ where }: { where: { email: string } }) =>
      [VICTIM, OWN, PENDING].includes(where.email)
        ? { id: 1n, email: where.email, password: await hash, name: "N", last_name: "A", is_active: where.email !== PENDING, roles: { name: "user" } }
        : null,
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
  const wrong = await times(5, () => login(VICTIM, "mala", "10.0.0.1"));
  ok(wrong.every((status) => status === 401), String(wrong));
  strictEqual(await login(VICTIM, "mala", "10.0.0.1"), 429);
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.1"), 429);
});

test("signing in with another account does not reset the guesses against this one", async () => {
  await times(4, () => login(VICTIM, "mala", "10.0.0.2"));
  strictEqual(await login(OWN, PASSWORD, "10.0.0.2"), 200);
  strictEqual(await login(VICTIM, "mala", "10.0.0.2"), 401);
  strictEqual(await login(VICTIM, "mala", "10.0.0.2"), 429);
});

test("nobody can lock an account for every other address", async () => {
  await times(6, () => login(VICTIM, "mala", "10.0.0.3"));
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.4"), 200);
});

test("one address cannot keep trying different accounts", async () => {
  const wrong = await times(50, (i) => login(`nadie${i}@usco.edu.co`, "mala", "10.0.0.5"));
  ok(wrong.every((status) => status === 401));
  strictEqual(await login("nadie50@usco.edu.co", "mala", "10.0.0.5"), 429);
});

test("correct sign-ins do not spend the shared limit of a network", async () => {
  const good = await times(46, () => login(OWN, PASSWORD, "10.0.0.6"));
  const pending = await times(6, () => login(PENDING, PASSWORD, "10.0.0.6"));
  ok(good.every((status) => status === 200) && pending.every((status) => status === 403));
});

test("the lock ends when its window does", async () => {
  await times(6, () => login(VICTIM, "mala", "10.0.0.7"));
  for (const row of rows.values()) row.reset_at = new Date(Date.now() - 1000);
  strictEqual(await login(VICTIM, PASSWORD, "10.0.0.7"), 200);
});

test("a broken limiter does not stop people from signing in", async () => {
  limiterDown = true;
  strictEqual(await login(OWN, PASSWORD, "10.0.0.8"), 200);
});

test("recovery sends three mails per address an hour, aliases included", async () => {
  await recover(VICTIM, "10.0.1.1");
  await recover(VICTIM.toUpperCase(), "10.0.1.2");
  await recover("victima+otro@usco.edu.co", "10.0.1.3");
  const fourth = await recover(VICTIM, "10.0.1.4");
  strictEqual(fourth.status, 429);
  ok((await fourth.json()).message.startsWith("Demasiados intentos"));
  ok(Number(fourth.headers.get("retry-after")) > 0);
  ok(mails.length <= 3, String(mails.length));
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
  await login(VICTIM, "mala", "10.0.4.1");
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
