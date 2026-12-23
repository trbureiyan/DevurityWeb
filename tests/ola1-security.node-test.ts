import { test } from "node:test";
import { strictEqual, ok } from "node:assert/strict";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";

const EMAIL = "persona@usco.edu.co";
const PRIVATE_EMAIL = "privado@example.com";

const user = { id: 2n, email: EMAIL, password: "hash-inicial" };
const projectWrites: Array<{ op: string; data?: Record<string, unknown> }> = [];

// Mock global prisma antes de importar las rutas
const mockPrisma = {
  users: {
    findUnique: async ({ where }: { where: { email?: string } }) =>
      where.email === user.email ? { ...user } : null,
    // Escritura sin condición: la que usaba la ruta antes de ser de un solo uso
    update: async ({ data }: { data: { password: string } }) => {
      user.password = data.password;
      return { ...user };
    },
    updateMany: async ({ where, data }: { where: { email: string; password: string }; data: { password: string } }) => {
      if (where.email !== user.email || where.password !== user.password) return { count: 0 };
      user.password = data.password;
      return { count: 1 };
    },
  },
  projects: {
    findUnique: async () => ({ id: 7n, slug: "p", title: "P" }),
    update: async ({ data }: { data: Record<string, unknown> }) => {
      projectWrites.push({ op: "update", data });
      return {
        id: 7n, slug: "p", title: "P", description: "d", stage: "incubacion",
        focus_areas: [], stack: [], hero_image: null, cta_label: null, cta_href: null,
        updated_at: new Date(),
      };
    },
    delete: async () => void projectWrites.push({ op: "delete" }),
  },
  user_projects: { deleteMany: async () => void projectWrites.push({ op: "unlink" }) },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(mockPrisma),
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = mockPrisma;
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

const mails: string[] = [];
let mailError: Error | null = null;
nodemailer.createTransport = (() => ({
  sendMail: async (mail: { html: string }) => {
    if (mailError) throw mailError;
    mails.push(mail.html);
  },
})) as unknown as typeof nodemailer.createTransport;

async function captureLogs(fn: () => Promise<unknown>): Promise<string> {
  const original = { log: console.log, warn: console.warn, error: console.error };
  const lines: string[] = [];
  const push = (...args: unknown[]) =>
    void lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${JSON.stringify(a)}` : JSON.stringify(a))).join(" "));
  Object.assign(console, { log: push, warn: push, error: push });
  try {
    await fn();
  } finally {
    Object.assign(console, original);
  }
  return lines.join("\n");
}

const json = (url: string, method: string, body: object, headers: Record<string, string> = {}) =>
  new NextRequest(url, { method, headers, body: JSON.stringify(body) });

async function requestRecoveryToken(): Promise<string> {
  const { POST } = await import("../app/api/auth/forgot-password/route");
  mails.length = 0;
  await POST(json("http://localhost/api/auth/forgot-password", "POST", { email: EMAIL }));
  const match = mails[0]?.match(/recovery-password\/([^"]+)"/);
  ok(match, "el correo de recuperación trae el enlace");
  return decodeURIComponent(match[1]);
}

async function reset(token: string, password: string) {
  const { POST } = await import("../app/api/auth/reset-password/route");
  return POST(json("http://localhost/api/auth/reset-password", "POST", { token, password }));
}

test("a recovery link changes the password only once", async () => {
  const token = await requestRecoveryToken();
  const other = await requestRecoveryToken();

  strictEqual((await reset(token, "Primera1!")).status, 200);
  const stored = user.password;

  strictEqual((await reset(token, "Segunda2!")).status, 401);
  strictEqual((await reset(other, "Tercera3!")).status, 401);
  strictEqual(user.password, stored);
});

test("a recovery token without password fingerprint is rejected", async () => {
  const { generateToken } = await import("../lib/jwt");
  const stored = user.password;
  const legacy = await generateToken({ email: EMAIL, type: "recovery" }, 3600);
  strictEqual((await reset(legacy, "Primera1!")).status, 401);
  strictEqual(user.password, stored);
});

test("a lead cannot remove a project", async () => {
  const { DELETE } = await import("../app/api/projects/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const lead = await generateToken({ sub: "2", role: "lead_project" });
  projectWrites.length = 0;

  const res = await DELETE(json("http://localhost/api/projects/p", "DELETE", {}, { cookie: `auth_token=${lead}` }), {
    params: Promise.resolve({ id: "p" }),
  });

  strictEqual(res.status, 403);
  strictEqual(projectWrites.length, 0);
});

test("an admin removing a project archives it and keeps its members", async () => {
  const { DELETE } = await import("../app/api/projects/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const admin = await generateToken({ sub: "1", role: "admin" });
  projectWrites.length = 0;

  const res = await DELETE(json("http://localhost/api/projects/p", "DELETE", {}, { cookie: `auth_token=${admin}` }), {
    params: Promise.resolve({ id: "p" }),
  });

  strictEqual(res.status, 200);
  strictEqual(projectWrites.length, 1);
  strictEqual(projectWrites[0].op, "update");
  strictEqual(projectWrites[0].data?.is_archived, true);
});

test("saving a profile does not log the personal data sent", async () => {
  const { PUT } = await import("../app/api/auth/users/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const token = await generateToken({ sub: "2", role: "user" });

  const logs = await captureLogs(() =>
    PUT(json("http://localhost/api/auth/users/2", "PUT", { personal_email: PRIVATE_EMAIL }, { cookie: `auth_token=${token}` }), {
      params: Promise.resolve({ id: "2" }),
    }),
  );

  ok(!logs.includes(PRIVATE_EMAIL), logs);
});

test("a failed email does not log the recipient", async () => {
  const { sendEmail } = await import("../lib/email");
  mailError = Object.assign(new Error(`rejected ${EMAIL}`), { code: "EENVELOPE", rejected: [EMAIL] });
  let sent = true;

  const logs = await captureLogs(async () => {
    sent = await sendEmail({ to: EMAIL, subject: "x", htmlBody: "x" });
  });
  mailError = null;

  strictEqual(sent, false);
  ok(logs.includes("EENVELOPE"), logs);
  ok(!logs.includes(EMAIL), logs);
});

test("a rejected CSRF check does not log token fragments", async () => {
  const { middleware } = await import("../middleware");
  const header = "aaaaaa111111";
  const cookie = "bbbbbb222222";
  let status = 0;

  const logs = await captureLogs(async () => {
    const res = await middleware(
      json("http://localhost/api/projects", "POST", {}, { "x-csrf-token": header, cookie: `csrf_token=${cookie}` }),
    );
    status = res.status;
  });

  strictEqual(status, 403);
  ok(!logs.includes("aaaaaa") && !logs.includes("bbbbbb"), logs);
});
