import { test } from "node:test";
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire } from "node:module";
import * as React from "react";
import { prerender } from "react-dom/static";
import { QUICK_NAV_ITEMS } from "../lib/constants/landing";

const at = new Date("2026-01-01T00:00:00Z");
const projectRow = {
  slug: "proyecto-de-prueba", title: "Proyecto de prueba", description: "d", stage: "desarrollo",
  focus_areas: [], stack: [], updated_at: at, hero_image: null, cta_label: null, cta_href: null,
};
const updateRow = {
  id: 1n, slug: "noticia-a", title: "Noticia de prueba", description: "d", display_date: "hoy",
  published_at: at, tags: [], border_color: "#fff", href: null, is_featured: false,
  status: "published", created_at: at, updated_at: at,
};

/* eslint-disable @typescript-eslint/no-explicit-any */
// los componentes se compilan con el JSX clásico
(globalThis as any).React = React;
(globalThis as any).AsyncLocalStorage = AsyncLocalStorage;
(globalThis as any).__incrementalCache = {
  generateSimpleCacheKey: async (key: string) => key,
  get: async () => null,
  set: async () => {},
};
(globalThis as any).prisma = {
  projects: { findMany: async () => [projectRow] },
  updates: { findMany: async () => [updateRow] },
};

// next/image y next/link no cargan fuera de Next: se cambian por etiquetas simples
const require = createRequire(import.meta.url);
const stubs = {
  "next/image": ({ alt }: any) => React.createElement("img", { alt }),
  "next/link": ({ href, children }: any) => React.createElement("a", { href }, children),
};
for (const [name, component] of Object.entries(stubs)) {
  Object.assign(require(name), React.forwardRef(component));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

test("every quick nav link points to exactly one section of the landing", async () => {
  const errors: unknown[] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };

  const { default: Home } = await import("../app/page");
  const { prelude } = await prerender(await Home(), { onError: (error) => { errors.push(error); } });
  const html = await new Response(prelude).text();

  // sin errores y con datos: se probó la ruta normal, no los respaldos
  deepStrictEqual(errors, []);
  strictEqual(html.includes("Noticia de prueba"), true);
  strictEqual(html.includes("Proyecto de prueba"), true);

  for (const { href } of QUICK_NAV_ITEMS) {
    const id = href.slice(1);
    strictEqual(html.split(`id="${id}"`).length - 1, 1, `#${id} debe aparecer una sola vez`);
    strictEqual(new RegExp(`<section[^>]*\\sid="${id}"`).test(html), true, `#${id} no es una sección`);
  }
});
