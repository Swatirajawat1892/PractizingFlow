import type { SystemTicket } from "@prisma/client";
import { normalizeLegacyTicketStatus, type TicketLifecycleStatus } from "../../shared/systemTicketStatus";

export const SYSTEM_TICKET_TYPE = "SYSTEM" as const;
export const SYSTEM_TICKET_SOURCE = "AUTOMATION" as const;
export const SYSTEM_TICKET_PROCESS_DENIAL_MANAGEMENT = "DENIAL_MANAGEMENT" as const;

export type SystemTicketStatus = TicketLifecycleStatus;

export {
  TICKET_LIFECYCLE_STATUSES,
  TICKET_STATUS_MEANINGS,
  isTerminalTicketStatus,
  normalizeLegacyTicketStatus,
} from "../../shared/systemTicketStatus";
// Stored as VARCHAR; while running we may store the current step name (e.g. activity type).
export type SystemTicketAutomationStatus = string;

export type SystemTicketEventType =
  | "TICKET_CREATED"
  | "WORKFLOW_STARTED"
  | "WORKFLOW_COMPLETED"
  | "WORKFLOW_FAILED"
  | "ASSIGNED_TO_MANAGERS"
  | "TICKET_REASSIGNED"
  | "MANAGER_IDLE_ESCALATED"
  | "MANAGER_NOTE"
  | "STATUS_CHANGED";

export type SystemTicketPublic = {
  id: number;
  ticketNumber: string;
  type: string;
  source: string;
  processType: string;
  status: SystemTicketStatus;
  automationStatus: SystemTicketAutomationStatus;
  createdById: number;
  patientId: number | null;
  claimId: number | null;
  temporalWorkflowId: string | null;
  temporalRunId: string | null;
  errorMessage: string | null;
  metadata: unknown;
  createdAt: string;
  updatedAt: string;
};

export function toSystemTicketPublic(row: SystemTicket): SystemTicketPublic {
  let metadata: unknown = null;
  if (row.Metadata) {
    try {
      metadata = JSON.parse(row.Metadata);
    } catch {
      metadata = row.Metadata;
    }
  }
  return {
    id: row.Id,
    ticketNumber: row.TicketNumber,
    type: row.Type,
    source: row.Source,
    processType: row.ProcessType,
    status: normalizeLegacyTicketStatus(row.Status),
    automationStatus: row.AutomationStatus as SystemTicketAutomationStatus,
    createdById: row.CreatedById,
    patientId: row.PatientId ?? null,
    claimId: row.ClaimId ?? null,
    temporalWorkflowId: row.TemporalWorkflowId ?? null,
    temporalRunId: row.TemporalRunId ?? null,
    errorMessage: row.ErrorMessage ?? null,
    metadata,
    createdAt: row.CreatedAt.toISOString(),
    updatedAt: row.UpdatedAt.toISOString(),
  };
}
