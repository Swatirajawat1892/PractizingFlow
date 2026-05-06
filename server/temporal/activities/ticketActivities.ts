import type { SystemTicketEventType, SystemTicketStatus, SystemTicketAutomationStatus } from "../../tickets/ticketTypes";
import { TicketService } from "../../tickets/ticketService";
import { prisma } from "../../prisma";

export type RecordTicketEventActivityInput = {
  ticketId: number;
  eventType: SystemTicketEventType;
  payload?: Record<string, unknown>;
};

export async function recordTicketEventActivity(input: RecordTicketEventActivityInput): Promise<void> {
  await TicketService.recordEvent(prisma, input.ticketId, input.eventType, input.payload);
}

export type UpdateTicketStatusActivityInput = {
  ticketId: number;
  status: SystemTicketStatus;
  automationStatus: SystemTicketAutomationStatus;
  errorMessage?: string | null;
};

export async function updateTicketStatusActivity(input: UpdateTicketStatusActivityInput): Promise<void> {
  const prior = await prisma.systemTicket.findUnique({
    where: { Id: input.ticketId },
    select: { Status: true, AutomationStatus: true },
  });
  await prisma.systemTicket.update({
    where: { Id: input.ticketId },
    data: {
      Status: input.status,
      AutomationStatus: input.automationStatus,
      ErrorMessage: input.errorMessage ?? null,
    },
  });
  if (prior) {
    await TicketService.recordTimelineStatusChange(
      prisma,
      input.ticketId,
      { Status: prior.Status, AutomationStatus: prior.AutomationStatus },
      { Status: input.status, AutomationStatus: input.automationStatus },
      { reason: "temporal_workflow", actorName: "System" },
    );
  }
}

export type MarkTicketResolvedActivityInput = {
  ticketId: number;
};

export async function markTicketResolvedActivity(input: MarkTicketResolvedActivityInput): Promise<void> {
  const prior = await prisma.systemTicket.findUnique({
    where: { Id: input.ticketId },
    select: { Status: true, AutomationStatus: true },
  });
  await prisma.systemTicket.update({
    where: { Id: input.ticketId },
    data: {
      Status: "COMPLETED",
      AutomationStatus: "COMPLETED",
      ErrorMessage: null,
    },
  });
  if (prior) {
    await TicketService.recordTimelineStatusChange(
      prisma,
      input.ticketId,
      { Status: prior.Status, AutomationStatus: prior.AutomationStatus },
      { Status: "COMPLETED", AutomationStatus: "COMPLETED" },
      { reason: "workflow_completed", actorName: "System" },
    );
  }

  await TicketService.recordEvent(prisma, input.ticketId, "WORKFLOW_COMPLETED");
}

export type MarkTicketFailedActivityInput = {
  ticketId: number;
  errorMessage: string;
  needsReview?: boolean;
};

export async function markTicketFailedActivity(input: MarkTicketFailedActivityInput): Promise<void> {
  const prior = await prisma.systemTicket.findUnique({
    where: { Id: input.ticketId },
    select: { Status: true, AutomationStatus: true },
  });
  const nextStatus = input.needsReview ? "WAITING_FOR_USER" : "FAILED";
  await prisma.systemTicket.update({
    where: { Id: input.ticketId },
    data: {
      Status: nextStatus,
      AutomationStatus: "FAILED",
      ErrorMessage: input.errorMessage,
    },
  });
  if (prior) {
    await TicketService.recordTimelineStatusChange(
      prisma,
      input.ticketId,
      { Status: prior.Status, AutomationStatus: prior.AutomationStatus },
      { Status: nextStatus, AutomationStatus: "FAILED" },
      { reason: "workflow_failed", actorName: "System" },
    );
  }

  await TicketService.recordEvent(prisma, input.ticketId, "WORKFLOW_FAILED", {
    needsReview: input.needsReview ?? false,
    errorMessage: input.errorMessage,
  });
}

