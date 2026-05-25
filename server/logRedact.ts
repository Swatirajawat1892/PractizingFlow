/**
 * Redact likely-sensitive keys before logging API response bodies.
 * Shallow + recursive; preserves structure so debugging layout stays familiar.
 */
const SENSITIVE_KEY = /^(?:password|passwd|pwd|secret|token|apikey|api[_-]?key|authorization|auth|cookie|set-cookie|bearer|credential|refresh)$/i;

export function redactValueForLogging(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(redactValueForLogging);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(k)) out[k] = "[REDACTED]";
    else out[k] = redactValueForLogging(v);
  }
  return out;
}
