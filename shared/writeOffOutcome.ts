import { normalizeLegacyTicketStatus } from "./systemTicketStatus";

export type WriteOffClosedOutcome = "approved" | "rejected";

/**
 * When a ticket is COMPLETED ("CLOSED" in UI), detect write-off resolution for badges and labels.
 * Uses explicit `writeOffOutcome` when set; otherwise infers approved from legacy `writeOffApprovedAt` only.
 */
export function getWriteOffClosedOutcome(metadata: unknown, statusRaw: string): WriteOffClosedOutcome | null {
  if (normalizeLegacyTicketStatus(statusRaw) !== "COMPLETED") return null;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const o = metadata as Record<string, unknown>;
  const explicit = o.writeOffOutcome;
  if (explicit === "approved" || explicit === "rejected") return explicit;
  if (o.writeOffApprovedAt && !o.writeOffRejectedAt) return "approved";
  return null;
}
