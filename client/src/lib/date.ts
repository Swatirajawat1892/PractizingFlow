export function formatDateOnly(value: unknown): string {
  if (!value) return "-";

  // If backend sends an ISO string, keep the date portion stable.
  if (typeof value === "string") {
    const s = value.trim();
    if (!s) return "-";
    const t = s.indexOf("T");
    if (t > 0) return s.slice(0, t);
    // Already date-only (YYYY-MM-DD) or some other string; return as-is.
    return s;
  }

  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return "-";
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

