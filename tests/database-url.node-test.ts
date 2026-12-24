import { test } from "node:test";
import { strictEqual } from "node:assert/strict";
import { withConnectTimeout } from "../lib/database-url";

test("the database gets time to wake up", () => {
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db"),
    "postgresql://u:p@h/db?connect_timeout=15&pool_timeout=20",
  );
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db?sslmode=require"),
    "postgresql://u:p@h/db?sslmode=require&connect_timeout=15&pool_timeout=20",
  );
});

test("the pool waits longer than the connection it is waiting for", () => {
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db?connect_timeout=30"),
    "postgresql://u:p@h/db?connect_timeout=30&pool_timeout=35",
  );
});

test("explicit timeouts or a missing address are left alone", () => {
  const explicit = "postgresql://u:p@h/db?pool_timeout=40&connect_timeout=30";
  strictEqual(withConnectTimeout(explicit), explicit);
  strictEqual(withConnectTimeout(undefined), undefined);
});

test("the parameter name is what counts, not the text", () => {
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db?application_name=connect_timeout=30"),
    "postgresql://u:p@h/db?application_name=connect_timeout=30&connect_timeout=15&pool_timeout=20",
  );
});

test("an encoded parameter name counts as explicit, as Prisma reads it", () => {
  const explicit = "postgresql://u:p@h/db?connect_timeout=30&pool%5Ftimeout=0";
  strictEqual(withConnectTimeout(explicit), explicit);
});
