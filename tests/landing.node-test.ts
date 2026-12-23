import { test } from "node:test";
import { ok } from "node:assert/strict";
import * as React from "react";
import { QUICK_NAV_ITEMS } from "../lib/constants/landing";

/* eslint-disable @typescript-eslint/no-explicit-any */
// los componentes se compilan con el JSX clásico
(globalThis as any).React = React;
(globalThis as any).prisma = {};

// junta los id del árbol sin renderizar los componentes hijos
function collectIds(node: any, ids: Set<string>) {
  if (Array.isArray(node)) return node.forEach((child) => collectIds(child, ids));
  if (!node?.props) return;
  if (node.props.id) ids.add(node.props.id);
  collectIds(node.props.children, ids);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

test("every quick nav link points to a section on the landing", async () => {
  const { default: HeroSection } = await import("../components/landing/HeroSection");
  const { default: AboutSection } = await import("../components/landing/AboutSection");
  const { default: EventsSection } = await import("../components/landing/EventsSection");
  const { default: ProjectsPreviewSection } = await import("../components/landing/ProjectsPreviewSection");
  // contacto es cliente y usa hooks: se comprueba en el navegador
  const clientSections = new Set(["contacto"]);

  const ids = new Set<string>();
  collectIds(
    [
      HeroSection({ quickNavItems: QUICK_NAV_ITEMS }),
      AboutSection(),
      await EventsSection(),
      await ProjectsPreviewSection(),
    ],
    ids,
  );

  for (const { href } of QUICK_NAV_ITEMS) {
    const id = href.slice(1);
    ok(clientSections.has(id) || ids.has(id), `falta el ancla ${href}`);
  }
});
