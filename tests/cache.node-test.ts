import { test } from "node:test";
import { deepStrictEqual, rejects } from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import * as React from "react";

// Caché de datos de Next en memoria: se usa el unstable_cache real
const stored: { revalidate: number; body: string }[] = [];
const entries = new Map<string, string>();
// al activarlo, lo ya guardado se entrega como vencido
let serveStale = false;
let dbDown = false;
let queries = 0;
let dbRows: object[] = [];
const rows = async () => {
  queries++;
  if (dbDown) throw new Error("db down");
  return dbRows;
};

/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).AsyncLocalStorage = AsyncLocalStorage;
// la página de equipo se compila con el JSX clásico
(globalThis as any).React = React;
(globalThis as any).__incrementalCache = {
  generateSimpleCacheKey: async (key: string) => key,
  get: async (key: string) => {
    const body = entries.get(key);
    if (!serveStale || body === undefined) return null;
    return { isStale: true, value: { kind: "FETCH", data: { body } } };
  },
  set: async (key: string, value: { revalidate: number; data: { body: string } }) => {
    entries.set(key, value.data.body);
    stored.push({ revalidate: value.revalidate, body: value.data.body });
  },
};
(globalThis as any).prisma = {
  updates: { findMany: rows },
  projects: { findMany: rows },
  users: { findMany: rows },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

// cada lectura debe escribir exactamente una entrada: así no hereda el TTL de la anterior
async function ttlsOf(read: () => Promise<unknown>) {
  stored.length = 0;
  await read();
  return stored.map((entry) => entry.revalidate);
}

test("projects and news expire after 5 minutes", async () => {
  const { getProjectsCatalog } = await import("../lib/data/projects");
  const { getUpdatesFeed, getLatestNewsForLanding } = await import("../lib/data/updates");

  for (const read of [getProjectsCatalog, getUpdatesFeed, getLatestNewsForLanding]) {
    deepStrictEqual(await ttlsOf(read), [5 * 60], read.name);
  }
});

test("a failed news query is not cached as an empty feed", async () => {
  const { getUpdatesFeed } = await import("../lib/data/updates");
  stored.length = 0;
  dbDown = true;

  try {
    await rejects(getUpdatesFeed(), /db down/);
    deepStrictEqual(stored, []);
  } finally {
    dbDown = false;
  }
});

test("the team list expires after 15 minutes", async () => {
  const { default: AboutPage } = await import("../app/about/page");
  deepStrictEqual(await ttlsOf(async () => AboutPage()), [15 * 60]);
});

// false: petición normal (revalida de fondo). true: regeneración ISR (espera el resultado)
for (const isRevalidate of [false, true]) {
  test(`a failed revalidation keeps the last good feed (isRevalidate: ${isRevalidate})`, async () => {
    const { getUpdatesFeed } = await import("../lib/data/updates");
    const { workAsyncStorage } = await import("next/dist/server/app-render/work-async-storage.external.js");
    const at = new Date("2026-01-01T00:00:00Z");

    // mismo contexto que arma Next al atender una ruta
    const readInRoute = async () => {
      const store: Record<string, unknown> = {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        incrementalCache: (globalThis as any).__incrementalCache,
        isRevalidate,
        nextFetchId: 1,
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const feed = await workAsyncStorage.run(store as any, () => getUpdatesFeed());
      await Promise.all(Object.values((store.pendingRevalidates ?? {}) as Record<string, Promise<unknown>>));
      return feed;
    };

    dbRows = [{
      id: 1n, slug: "noticia-a", title: "N", description: "d", display_date: "hoy", published_at: at,
      tags: [], border_color: "#fff", href: null, is_featured: false, status: "published",
      created_at: at, updated_at: at,
    }];
    entries.clear();
    stored.length = 0;
    try {
      const good = await readInRoute();
      deepStrictEqual(good.map((item) => item.slug), ["noticia-a"]);

      serveStale = true;
      dbDown = true;
      queries = 0;
      deepStrictEqual(await readInRoute(), good);
      deepStrictEqual(queries, 1, "no hubo revalidación");
      deepStrictEqual(stored.length, 1, "el fallo sobrescribió la caché");
    } finally {
      serveStale = false;
      dbDown = false;
      dbRows = [];
    }
  });
}
