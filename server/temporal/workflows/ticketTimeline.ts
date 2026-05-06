import { proxyActivities } from "@temporalio/workflow";
import type {
  markTicketFailedActivity,
  markTicketResolvedActivity,
  recordTicketEventActivity,
  updateTicketStatusActivity,
} from "../activities/ticketActivities";

const ticketActivities = proxyActivities<{
  recordTicketEventActivity: typeof recordTicketEventActivity;
  updateTicketStatusActivity: typeof updateTicketStatusActivity;
  markTicketResolvedActivity: typeof markTicketResolvedActivity;
  markTicketFailedActivity: typeof markTicketFailedActivity;
}>({
  startToCloseTimeout: "10 seconds",
  retry: {
    maximumAttempts: 3,
  },
});

export async function ticketWorkflowStarted(ticketId: number): Promise<void> {
  await ticketActivities.recordTicketEventActivity({
    ticketId,
    eventType: "WORKFLOW_STARTED",
  });
  await ticketActivities.updateTicketStatusActivity({
    ticketId,
    status: "WAITING_FOR_SYSTEM",
    automationStatus: "RUNNING",
  });
}

export async function ticketWorkflowCompleted(ticketId: number): Promise<void> {
  await ticketActivities.markTicketResolvedActivity({ ticketId });
}

export async function ticketWorkflowFailed(
  ticketId: number,
  errorMessage: string,
  opts?: { needsReview?: boolean },
): Promise<void> {
  await ticketActivities.markTicketFailedActivity({
    ticketId,
    errorMessage,
    needsReview: opts?.needsReview ?? false,
  });
}

