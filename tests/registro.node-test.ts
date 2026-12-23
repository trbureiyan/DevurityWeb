import { test } from "node:test";
import { strictEqual, ok, match } from "node:assert/strict";
import { NextRequest } from "next/server";
import nodemailer from "nodemailer";
import { Prisma } from "../lib/generated/prisma";

let createError: Error | null = null;
let lookupError: Error | null = null;

const duplicate = (target: string[]) =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
    meta: { target },
  });

// Mock global prisma antes de importar las rutas
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  users: {
    findUnique: async () => {
      if (lookupError) throw lookupError;
      return null;
    },
  },
  skills: {
    findUnique: async () => {
      if (lookupError) throw lookupError;
      return { id: 1n, name: "Linux" };
    },
  },
  programs: {
    findUnique: async () => {
      if (lookupError) throw lookupError;
      return { id: 1n, name: "Ingeniería de Software" };
    },
  },
  $transaction: async () => {
    throw createError;
  },
};
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

const mails: string[] = [];
nodemailer.createTransport = (() => ({
  sendMail: async (mail: { html: string }) => void mails.push(mail.html),
})) as unknown as typeof nodemailer.createTransport;

const post = (url: string, body: object) =>
  new NextRequest(url, { method: "POST", body: JSON.stringify(body) });

async function completeRegistration() {
  const { POST } = await import("../app/api/auth/register/[tokenRegister]/route");
  const { generateToken } = await import("../lib/jwt");
  const token = await generateToken({ email: "nueva@usco.edu.co", name: "Nueva", lastname: "Persona" });
  return POST(
    post("http://localhost/api/auth/register/t", {
      semester: 5,
      motivation: "Quiero aprender",
      skills: [1],
      program: "Ingeniería de Software",
      password: "Segura123!",
    }),
    { params: Promise.resolve({ tokenRegister: token }) },
  );
}

async function startRegistration() {
  const { POST } = await import("../app/api/auth/register/route");
  return POST(post("http://localhost/api/auth/register", { name: "Nueva", lastname: "Persona", email: "nueva@usco.edu.co" }));
}

test("an id collision is a server error, not a duplicate email", async () => {
  createError = duplicate(["id"]);
  const res = await completeRegistration();
  strictEqual(res.status, 500);
  ok(!(await res.json()).Error.includes("Ya existe"));
});

test("a duplicate email still answers 409", async () => {
  createError = duplicate(["email"]);
  const res = await completeRegistration();
  strictEqual(res.status, 409);
  match((await res.json()).Error, /correo/);
});

test("step one with the database down says the server is unavailable", async () => {
  lookupError = new Error("Can't reach database server");
  const res = await startRegistration().finally(() => (lookupError = null));
  strictEqual(res.status, 503);
  strictEqual((await res.json()).message, "El servidor no está disponible. Intenta de nuevo en un momento.");
});

test("a preview deployment links the confirmation email to itself", async () => {
  delete process.env.NEXT_PUBLIC_APP_URL;
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "rama-equipo.vercel.app";
  mails.length = 0;

  strictEqual((await startRegistration()).status, 200);

  match(mails[0], /href="https:\/\/rama-equipo\.vercel\.app\/auth\/register\//);
});

async function openConfirmationLink(token?: string) {
  const { GET } = await import("../app/api/auth/register/[tokenRegister]/route");
  const { generateToken } = await import("../lib/jwt");
  const value = token ?? (await generateToken({ email: "nueva@usco.edu.co", name: "Nueva", lastname: "Persona" }));
  return GET(new NextRequest("http://localhost/api/auth/register/t"), { params: Promise.resolve({ tokenRegister: value }) });
}

test("a database outage is not reported as a broken link", async () => {
  lookupError = new Error("Can't reach database server");
  const opened = await openConfirmationLink();
  const sent = await completeRegistration();
  lookupError = null;

  strictEqual(opened.status, 503);
  strictEqual(sent.status, 503);
  match((await sent.json()).Error, /servidor/);
});

test("an invalid link still answers 422", async () => {
  strictEqual((await openConfirmationLink("no-es-un-token")).status, 422);
});
