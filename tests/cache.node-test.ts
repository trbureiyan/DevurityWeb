import { test } from "node:test";
import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import * as React from "react";

// Caché de datos de Next en memoria: se usa el unstable_cache real
const stored: { revalidate: number; body: string }[] = [];
let dbDown = false;
const rows = async () => {
  if (dbDown) throw new Error("db down");
  return [];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).AsyncLocalStorage = AsyncLocalStorage;
// la página de equipo se compila con el JSX clásico
(globalThis as any).React = React;
(globalThis as any).__incrementalCache = {
  generateSimpleCacheKey: async (key: string) => key,
  get: async () => null,
  set: async (_key: string, value: { revalidate: number; data: { body: string } }) => {
    stored.push({ revalidate: value.revalidate, body: value.data.body });
  },
};
(globalThis as any).prisma = {
  updates: { findMany: rows },
  projects: { findMany: rows },
  users: { findMany: rows },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const lastTTL = () => stored.at(-1)?.revalidate;

test("projects and news expire after 5 minutes", async () => {
  const { getProjectsCatalog } = await import("../lib/data/projects");
  const { getUpdatesFeed, getLatestNewsForLanding } = await import("../lib/data/updates");

  for (const read of [getProjectsCatalog, getUpdatesFeed, getLatestNewsForLanding]) {
    await read();
    strictEqual(lastTTL(), 5 * 60);
  }
});

test("a failed news query is not cached as an empty feed", async () => {
  const { getUpdatesFeed } = await import("../lib/data/updates");
  stored.length = 0;
  dbDown = true;

  await rejects(getUpdatesFeed(), /db down/);
  deepStrictEqual(stored, []);
  dbDown = false;
});

test("the team list expires after 15 minutes", async () => {
  const { default: AboutPage } = await import("../app/about/page");
  stored.length = 0;

  await AboutPage();
  strictEqual(lastTTL(), 15 * 60);
});
