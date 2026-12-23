import { test } from "node:test";
import { strictEqual, deepStrictEqual, ok } from "node:assert/strict";

const calls: Record<string, unknown> = {};
const record = (name: string) => async (args: unknown) => {
  calls[name] = args;
  return null;
};

const tx = {
  users: { findUnique: record("txUser"), update: record("txUserUpdate") },
  user_projects: { deleteMany: record("deleteLinks"), findFirst: record("findLink"), create: record("createLink") },
  projects: { findFirst: record("findProject"), create: record("createProject") },
};

// Mock global prisma antes de importar el repositorio y el seeder
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).prisma = {
  users: { findUnique: record("fullProfile") },
  $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
};

test("the profile does not list archived projects as current", async () => {
  const { findByIdWithFullProfile } = await import("../repositories/users/users.repositories");
  await findByIdWithFullProfile("1");

  const query = calls.fullProfile as { select: { user_projects: { where?: unknown } } };
  deepStrictEqual(query.select.user_projects.where, { projects: { is_archived: false } });
});

test("saving the profile keeps the links to archived projects", async () => {
  const { updateUserProfile } = await import("../repositories/users/users.repositories");
  await updateUserProfile("1", { working_on: [] });

  deepStrictEqual(calls.deleteLinks, { where: { user_id: 1n, projects: { is_archived: false } } });
});

test("running the seed again does not bring back an archived project", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const { seedProjects } = await import("../prisma/seeders/05-projects");
  await seedProjects({
    projects: {
      upsert: async ({ update }: { update: Record<string, unknown> }) => void updates.push(update),
    },
  } as never);

  ok(updates.length > 0);
  strictEqual(updates.filter((update) => "is_archived" in update).length, 0);
});
