import assert from "node:assert/strict";
import crypto from "crypto";
import test from "node:test";

import { verifyPlaywrightInternalRequest } from "./playwrightInternalAuth";

test("legacy key accepts matching header", () => {
  const r = verifyPlaywrightInternalRequest({
    serverKey: "secret",
    headers: { "x-playwright-key": "secret" },
    workflowId: "wf-1",
  });
  assert.equal(r.ok, true);
});

test("legacy key rejects mismatch", () => {
  const r = verifyPlaywrightInternalRequest({
    serverKey: "secret",
    headers: { "x-playwright-key": "wrong" },
    workflowId: "wf-1",
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 401);
});

test("HMAC accepts valid signature", () => {
  const key = "secret";
  const workflowId = "wf-1";
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac("sha256", key).update(`${workflowId}\n${ts}`, "utf8").digest("hex");
  const r = verifyPlaywrightInternalRequest({
    serverKey: key,
    headers: { "x-playwright-signature": sig, "x-playwright-timestamp": ts },
    workflowId,
  });
  assert.equal(r.ok, true);
});

test("HMAC rejects stale timestamp beyond skew", () => {
  const key = "secret";
  const workflowId = "wf-1";
  const ts = String(Math.floor(Date.now() / 1000) - 400);
  const sig = crypto.createHmac("sha256", key).update(`${workflowId}\n${ts}`, "utf8").digest("hex");
  const r = verifyPlaywrightInternalRequest({
    serverKey: key,
    headers: { "x-playwright-signature": sig, "x-playwright-timestamp": ts },
    workflowId,
  });
  assert.equal(r.ok, false);
});

test("HMAC rejects non-hex signature length", () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const r = verifyPlaywrightInternalRequest({
    serverKey: "secret",
    headers: { "x-playwright-signature": "not-valid-hex", "x-playwright-timestamp": ts },
    workflowId: "wf-1",
  });
  assert.equal(r.ok, false);
});
