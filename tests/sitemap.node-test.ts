import { beforeEach, test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

const at = new Date("2026-01-01T00:00:00Z");
const projectRow = {
  slug: "proyecto-a", title: "A", description: "d", stage: "desarrollo", focus_areas: [], stack: [],
  updated_at: at, hero_image: null, cta_label: null, cta_href: null,
};
const updateRow = {
  id: 1n, slug: "noticia-a", title: "N", description: "d", display_date: "hoy", published_at: at,
  tags: [], border_color: "#fff", href: null, is_featured: false, status: "published",
  created_at: at, updated_at: at,
};

// null simula que esa consulta falla
let projects: object[] | null;
let updates: object[] | null;
let writes = 0;
let errors: string[] = [];

/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).AsyncLocalStorage = AsyncLocalStorage;
(globalThis as any).__incrementalCache = {
  generateSimpleCacheKey: async (key: string) => key,
  get: async () => null,
  set: async () => { writes++; },
};
const query = (rows: () => object[] | null, name: string) => async () => {
  const result = rows();
  if (!result) throw new Error(`${name} down`);
  return result;
};
(globalThis as any).prisma = {
  projects: { findMany: query(() => projects, "projects") },
  updates: { findMany: query(() => updates, "updates") },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

console.error = (...args: unknown[]) => { errors.push(args.map(String).join(" ")); };

beforeEach(() => {
  projects = [projectRow];
  updates = [updateRow];
  writes = 0;
  errors = [];
});

async function dynamicRoutes() {
  const { default: sitemap } = await import("../app/sitemap");
  const paths = (await sitemap()).map((route) => new URL(route.url).pathname);
  strictEqual(paths.filter((path) => path === "/help/faq").length, 1, "faltan las rutas estáticas");
  return paths.filter((path) => /^\/(projects|updates)\//.test(path));
}

const logged = (name: string) => errors.some((line) => line.startsWith("[sitemap]") && line.includes(`${name} down`));

test("includes projects and news when both queries succeed", async () => {
  deepStrictEqual(await dynamicRoutes(), ["/projects/proyecto-a", "/updates/noticia-a"]);
  strictEqual(writes, 2);
});

test("keeps the news when only the projects query fails", async () => {
  projects = null;
  deepStrictEqual(await dynamicRoutes(), ["/updates/noticia-a"]);
  strictEqual(writes, 1);
  strictEqual(logged("projects"), true);
});

test("keeps the projects when only the news query fails", async () => {
  updates = null;
  deepStrictEqual(await dynamicRoutes(), ["/projects/proyecto-a"]);
  strictEqual(writes, 1);
  strictEqual(logged("updates"), true);
});

test("returns the static routes and caches nothing when both queries fail", async () => {
  projects = updates = null;
  deepStrictEqual(await dynamicRoutes(), []);
  strictEqual(writes, 0);
  strictEqual(logged("projects") && logged("updates"), true);
});

test("treats empty results as valid, without errors", async () => {
  projects = updates = [];
  deepStrictEqual(await dynamicRoutes(), []);
  strictEqual(writes, 2);
  deepStrictEqual(errors, []);
});
