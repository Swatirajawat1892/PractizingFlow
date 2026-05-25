/**
 * BigInt JSON handling without mutating `BigInt.prototype`.
 * Matches the former global `toJSON` behavior: safe finite numbers as `number`, else `string`.
 */
export function expressJsonBigIntReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    const asNumber = Number(value);
    return Number.isFinite(asNumber) ? asNumber : value.toString();
  }
  return value;
}

export function jsonStringifyWithBigInt(value: unknown): string {
  return JSON.stringify(value, expressJsonBigIntReplacer);
}

export function jsonCloneWithBigInt<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, expressJsonBigIntReplacer)) as T;
}
