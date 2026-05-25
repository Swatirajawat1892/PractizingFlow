import assert from "node:assert/strict";
import test from "node:test";

import { redactValueForLogging } from "./logRedact";

test("redacts sensitive keys recursively", () => {
  const out = redactValueForLogging({
    user: "u1",
    password: "x",
    nested: { apiKey: "k", safe: 1 },
  }) as Record<string, unknown>;
  assert.equal(out.password, "[REDACTED]");
  assert.equal((out.nested as Record<string, unknown>).apiKey, "[REDACTED]");
  assert.equal((out.nested as Record<string, unknown>).safe, 1);
});
