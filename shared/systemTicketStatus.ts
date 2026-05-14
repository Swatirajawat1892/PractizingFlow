/**
 * Canonical lifecycle values stored in `SystemTicket.Status` (VARCHAR).
 * `AutomationStatus` remains a secondary field (step name, COMPLETED, FAILED, etc.).
 */
export const TICKET_LIFECYCLE_STATUSES = [
  "CREATED",
  "WAITING_FOR_SYSTEM",
  "WAITING_FOR_USER",
  "ESCALATED",
  "FAILED",
  "WRITE_OFF",
  "COMPLETED",
  "CANCELLED",
] as const;

export type TicketLifecycleStatus = (typeof TICKET_LIFECYCLE_STATUSES)[number];

export const TICKET_STATUS_MEANINGS: Record<TicketLifecycleStatus, string> = {
  CREATED: "Just created",
  WAITING_FOR_SYSTEM: "Automation running",
  WAITING_FOR_USER: "Needs human action",
  ESCALATED: "Idle escalation — admins notified",
  FAILED: "Error occurred",
  WRITE_OFF: "Write-off pending designated admin approval",
  COMPLETED: "CLOSED",
  CANCELLED: "Stopped",
};

/** UI label for lifecycle status (e.g. COMPLETED → "CLOSED", WAITING_FOR_USER → "Open"). */
export function lifecycleStatusDisplayLabel(status: string | null | undefined): string {
  const n = normalizeLegacyTicketStatus(status);
  if (n === "WAITING_FOR_USER") return "OPEN";
  if (n === "COMPLETED") return "CLOSED";
  if (n === "WRITE_OFF") return "WRITE OFF";
  return n.replace(/_/g, " ");
}

export function isTerminalTicketStatus(status: string): boolean {
  return status === "COMPLETED" || status === "FAILED" || status === "CANCELLED";
}

/** Maps pre–May 2026 DB values to the current lifecycle model (for display / one-off fixes). */
export function normalizeLegacyTicketStatus(status: string | null | undefined): TicketLifecycleStatus {
  const s = String(status ?? "").trim();
  switch (s) {
    case "OPEN":
      return "CREATED";
    case "IN_PROGRESS":
      return "WAITING_FOR_SYSTEM";
    case "NEEDS_REVIEW":
      return "WAITING_FOR_USER";
    case "RESOLVED":
      return "COMPLETED";
    case "CLOSED":
      return "CANCELLED";
    case "CREATED":
    case "WAITING_FOR_SYSTEM":
    case "WAITING_FOR_USER":
    case "ESCALATED":
    case "FAILED":
    case "WRITE_OFF":
    case "COMPLETED":
    case "CANCELLED":
      return s;
    default:
      return (TICKET_LIFECYCLE_STATUSES as readonly string[]).includes(s)
        ? (s as TicketLifecycleStatus)
        : "CREATED";
  }
}
