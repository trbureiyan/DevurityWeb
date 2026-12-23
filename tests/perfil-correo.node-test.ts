import { test } from "node:test";
import { strictEqual } from "node:assert/strict";
import { NextRequest } from "next/server";

const PERSONAL = "privado@example.com";
const INSTITUTIONAL = "persona@usco.edu.co";
const roles: Record<string, string> = { "1": "admin", "2": "member", "3": "member", "4": "admin" };
const inactive = new Set(["4"]);

const profile = {
  id: 2n, email: INSTITUTIONAL, personal_email: PERSONAL, name: "Ada", last_name: "L",
  username: "ada" as string | null, username_last_changed: null, motivation: null, semester: 3,
  program_id: null, joined_at: null, is_active: true, roles: { name: "member" },
  programs: null, user_skills: [], user_projects: [], user_platforms: [],
};

// Mock global prisma antes de importar la ruta
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  users: {
    findUnique: async ({ where, include }: { where: { id?: bigint; username?: string }; include?: object }) => {
      // findByIdWithRole usa include; el perfil completo usa select
      if (include && where.id !== undefined) {
        const viewer = String(where.id);
        return { roles: { name: roles[viewer] }, is_active: !inactive.has(viewer) };
      }
      if (where.username === "ada" || where.id === 2n) return profile;
      return null;
    },
  },
};
process.env.JWT_SECRET = "supersecretkeyfortestingpurposesonly";

async function viewAs(viewer: string, id = "2") {
  const { GET } = await import("../app/api/auth/users/[id]/route");
  const { generateToken } = await import("../lib/jwt");
  const token = await generateToken({ sub: viewer, role: "user" });
  const request = new NextRequest("http://localhost/api", { headers: { cookie: `auth_token=${token}` } });
  const res = await GET(request, { params: Promise.resolve({ id }) });
  strictEqual(res.status, 200);
  return res.json();
}

test("both emails reach only their owner and an admin", async () => {
  for (const viewer of ["2", "1"]) {
    const data = await viewAs(viewer);
    strictEqual(data.email, INSTITUTIONAL);
    strictEqual(data.personal_email, PERSONAL);
  }
  for (const id of ["2", "ada"]) {
    const data = await viewAs("3", id);
    strictEqual(data.email, "");
    strictEqual(data.personal_email, null);
  }
});

test("a missing username is not filled from the email for other members", async () => {
  profile.username = null;
  strictEqual((await viewAs("3")).username, "");
  strictEqual((await viewAs("2")).username, "persona");
});

test("a deactivated admin with a live session gets no emails", async () => {
  const data = await viewAs("4");
  strictEqual(data.email, "");
  strictEqual(data.personal_email, null);
});
