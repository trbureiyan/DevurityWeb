import { test } from "node:test";
import { strictEqual } from "node:assert/strict";
import { withConnectTimeout } from "../lib/database-url";

test("the database gets time to wake up", () => {
  strictEqual(withConnectTimeout("postgresql://u:p@h/db"), "postgresql://u:p@h/db?connect_timeout=15");
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db?sslmode=require"),
    "postgresql://u:p@h/db?sslmode=require&connect_timeout=15",
  );
});

test("an explicit timeout or a missing address is left alone", () => {
  strictEqual(withConnectTimeout("postgresql://u:p@h/db?connect_timeout=30"), "postgresql://u:p@h/db?connect_timeout=30");
  strictEqual(withConnectTimeout(undefined), undefined);
});

test("the parameter name is what counts, not the text", () => {
  strictEqual(
    withConnectTimeout("postgresql://u:p@h/db?application_name=connect_timeout=30"),
    "postgresql://u:p@h/db?application_name=connect_timeout=30&connect_timeout=15",
  );
});
