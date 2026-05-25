/**
 * Smoke check: BigInt serialization matches legacy global-toJSON semantics (no prototype mutation).
 * Run: npx tsx script/verify-json-bigint.ts
 */
import { expressJsonBigIntReplacer, jsonCloneWithBigInt, jsonStringifyWithBigInt } from "../server/jsonBigInt";

const sample = { id: 1n, big: BigInt(Number.MAX_SAFE_INTEGER) * 2n, nested: { v: 42n } };
const str = jsonStringifyWithBigInt(sample);
if (typeof str !== "string" || str.length < 10) throw new Error("stringify");

const cloned = jsonCloneWithBigInt(sample);
if (typeof cloned.nested.v !== "number" || cloned.nested.v !== 42) throw new Error("clone nested");

// Replacer must leave non-bigint values untouched for Express json parity
if (expressJsonBigIntReplacer("", "x") !== "x") throw new Error("replacer");
if (expressJsonBigIntReplacer("", null) !== null) throw new Error("replacer null");

console.log("verify-json-bigint: ok");
