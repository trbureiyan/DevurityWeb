import { test } from "node:test";
import { strictEqual } from "node:assert/strict";
import { NextRequest } from "next/server";

const writes: string[] = [];
const record = (name: string) => async () => {
  writes.push(name);
  return { id: 1, name: "x" };
};

// Mock global prisma before importing the routes
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  skills: { create: record("create"), update: record("update"), delete: record("delete") },
  users: { findUnique: record("userRead") },
};
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

const request = (method: string, token?: string, body: object = { name: "x" }) =>
  new NextRequest("http://localhost/api", {
    method,
    headers: token ? { cookie: `auth_token=${token}` } : {},
    body: method === "GET" ? undefined : JSON.stringify(body),
  });

test("skill writes require an admin session", async () => {
  const { POST } = await import("../app/api/skills/route");
  const { PUT, DELETE } = await import("../app/api/skills/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const params = { params: Promise.resolve({ id: "1" }) };
  const member = await generateToken({ sub: "2", role: "user" });

  writes.length = 0;
  for (const [token, status] of [[undefined, 401], [member, 403]] as const) {
    strictEqual((await POST(request("POST", token))).status, status);
    strictEqual((await PUT(request("PUT", token), params)).status, status);
    strictEqual((await DELETE(request("DELETE", token), params)).status, status);
  }
  strictEqual(writes.length, 0);

  const admin = await generateToken({ sub: "1", role: "admin" });
  strictEqual((await POST(request("POST", admin))).status, 201);
  strictEqual((await PUT(request("PUT", admin), params)).status, 200);
  strictEqual((await DELETE(request("DELETE", admin), params)).status, 200);
});

test("a signed token without subject is not a session", async () => {
  const byId = await import("../app/api/auth/users/[id]/route");
  const byName = await import("../app/api/auth/users/username/[username]/route");
  const { generateToken } = await import("../lib/jwt");
  const registration = await generateToken({ email: "x@usco.edu.co", name: "x", lastname: "y" });

  writes.length = 0;
  const id = { params: Promise.resolve({ id: "1" }) };
  const username = { params: Promise.resolve({ username: "ada" }) };
  strictEqual((await byId.GET(request("GET", registration), id)).status, 401);
  strictEqual((await byId.PUT(request("PUT", registration), id)).status, 401);
  strictEqual((await byName.GET(request("GET", registration), username)).status, 401);
  strictEqual(writes.length, 0);
});

test("password reset enforces the registration policy", async () => {
  const { POST } = await import("../app/api/auth/reset-password/route");
  const res = await POST(request("POST", undefined, { token: "irrelevant", password: "a" }));
  strictEqual(res.status, 422);
});
