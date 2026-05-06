import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRoute } from "wouter";
import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  ExternalLink,
  GitBranch,
  Loader2,
  MessageSquare,
  PlayCircle,
  UserCog,
  XCircle,
} from "lucide-react";
import {
  TICKET_STATUS_MEANINGS,
  lifecycleStatusDisplayLabel,
  normalizeLegacyTicketStatus,
} from "@shared/systemTicketStatus";
import { getWriteOffClosedOutcome } from "@shared/writeOffOutcome";
import { cn } from "@/lib/utils";

type SystemTicketAutomationStatus = string;

type Ticket = {
  Id: number;
  TicketNumber: string;
  Type: string;
  Source: string;
  ProcessType: string;
  /** Canonical lifecycle status (API may normalize legacy DB values). */
  Status: string;
  AutomationStatus: SystemTicketAutomationStatus;
  CreatedById: number | null;
  AssignedToId: number | null;
  createdBy?: { id: number; name: string; userName: string | null; email: string | null } | null;
  assignedTo?: { id: number; name: string; userName: string | null; email: string | null } | null;
  assignedUsers?: Array<{
    id: number;
    name: string;
    userName: string | null;
    email: string | null;
    assigneeEscalated?: boolean;
    escalatedAt?: string | null;
    lastActivityAt?: string | null;
  }>;
  PatientId: number | null;
  ClaimId: number | null;
  EncounterId: number | null;
  ChargeId: number | null;
  TemporalWorkflowId: string | null;
  TemporalRunId: string | null;
  StartedAt: string | null;
  CompletedAt: string | null;
  FailedAt: string | null;
  ErrorMessage: string | null;
  /** Legacy / alternate API field name */
  MetadataJson?: string | null;
  /** Prisma `SystemTicket.Metadata` JSON string */
  Metadata?: string | null;
  CreatedAt: string;
  UpdatedAt: string;
};

type TicketEvent = {
  Id: number;
  TicketId: number;
  EventType: string;
  /** JSON string from API (Prisma `Payload`) */
  Payload: string | null;
  CreatedAt: string;
};

function normalizeTicketEvent(raw: unknown): TicketEvent {
  const r = raw as Record<string, unknown>;
  const id = Number(r.Id ?? r.id);
  const ticketId = Number(r.TicketId ?? r.ticketId);
  const eventType = String(r.EventType ?? r.eventType ?? "");
  const payload =
    typeof r.Payload === "string" ? r.Payload : typeof r.payload === "string" ? r.payload : null;
  const createdAtRaw = r.CreatedAt ?? r.createdAt;
  const createdAt =
    typeof createdAtRaw === "string"
      ? createdAtRaw
      : createdAtRaw instanceof Date
        ? createdAtRaw.toISOString()
        : "";
  return { Id: id, TicketId: ticketId, EventType: eventType, Payload: payload, CreatedAt: createdAt };
}

function parseEventPayload(payload: string | null): Record<string, unknown> | null {
  if (!payload) return null;
  try {
    return JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function eventBodyText(e: TicketEvent): string {
  const p = parseEventPayload(e.Payload);
  if (e.EventType === "MANAGER_NOTE" && p && typeof p.text === "string") return p.text;
  if (e.EventType === "STATUS_CHANGED" && p) {
    const parts: string[] = [];
    const prevS = typeof p.previousStatus === "string" ? p.previousStatus : "";
    const nextS = typeof p.newStatus === "string" ? p.newStatus : "";
    const prevA = typeof p.previousAutomationStatus === "string" ? p.previousAutomationStatus : "";
    const nextA = typeof p.newAutomationStatus === "string" ? p.newAutomationStatus : "";
    if (prevS !== nextS) {
      const a = prevS ? lifecycleStatusDisplayLabel(prevS) : "â€”";
      const b = nextS ? lifecycleStatusDisplayLabel(nextS) : "â€”";
      parts.push(`Ticket status: ${a} â†’ ${b}`);
    }
    if (prevA !== nextA) parts.push(`Automation: ${prevA || "â€”"} â†’ ${nextA || "â€”"}`);
    const won = typeof p.writeOffRequestNote === "string" ? p.writeOffRequestNote.trim() : "";
    if (won) parts.push(`Note: ${won}`);
    if (parts.length) return parts.join("\n");
  }
  if (p && typeof p.text === "string") return p.text;
  if (p && typeof p.message === "string") return p.message;
  if (p && Object.keys(p).length > 0) return JSON.stringify(p, null, 2);
  return "â€”";
}

function eventAuthorLabel(e: TicketEvent): string {
  const p = parseEventPayload(e.Payload);
  if (e.EventType === "MANAGER_IDLE_ESCALATED") return "System";
  if (e.EventType === "STATUS_CHANGED" && p && typeof p.actorName === "string" && p.actorName.trim()) {
    return p.actorName.trim();
  }
  if (e.EventType === "TICKET_REASSIGNED" && p && typeof p.reassignedByName === "string" && p.reassignedByName.trim()) {
    return p.reassignedByName.trim();
  }
  if (p && typeof p.authorName === "string" && p.authorName.trim()) return p.authorName.trim();
  if (p && typeof p.authorId === "number" && Number.isFinite(p.authorId)) return `User #${p.authorId}`;
  return "System";
}

function userCanReassignTicket(user: { positionId?: unknown; role?: unknown } | null | undefined): boolean {
  if (!user) return false;
  const pid = Number(user.positionId);
  const role = typeof user.role === "string" ? user.role : "";
  return pid === 5 || pid === 3 || role === "Admin";
}

type TicketAttachment = {
  Id: number;
  TicketId: number;
  FileName: string;
  FileUrl: string;
  FileType: string | null;
  SourceStep: string | null;
  MetadataJson: string | null;
  CreatedAt: string;
};

function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  const s = normalizeLegacyTicketStatus(status);
  switch (s) {
    case "FAILED":
      return "destructive";
    case "WAITING_FOR_USER":
      return "secondary";
    case "ESCALATED":
      return "destructive";
    case "WRITE_OFF":
      return "secondary";
    case "COMPLETED":
    case "CANCELLED":
      return "outline";
    case "WAITING_FOR_SYSTEM":
    case "IN_PROGRESS":
      return "default";
    case "CREATED":
    default:
      return "secondary";
  }
}

function automationBadgeVariant(
  status: SystemTicketAutomationStatus,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "FAILED":
      return "destructive";
    case "COMPLETED":
      return "outline";
    case "RUNNING":
      return "default";
    case "STARTED":
    case "PENDING":
      return "secondary";
    default:
      return "secondary";
  }
}

type StatusTimelineKind =
  | "created"
  | "workflow_started"
  | "workflow_completed"
  | "workflow_failed"
  | "status_changed"
  | "assignee_added";

type StatusTimelineStep = {
  key: string;
  at: string;
  kind: StatusTimelineKind;
  title: string;
  detail?: string;
  prevStatus?: string;
  nextStatus?: string;
  prevAutomation?: string;
  nextAutomation?: string;
  actor?: string;
};

function buildStatusTimelineSteps(history: TicketEvent[] | undefined): StatusTimelineStep[] {
  const out: StatusTimelineStep[] = [];
  for (const e of history ?? []) {
    const p = parseEventPayload(e.Payload);
    if (e.EventType === "TICKET_CREATED") {
      const tn = p && typeof p.ticketNumber === "string" ? p.ticketNumber : undefined;
      out.push({
        key: `st-${e.Id}-created`,
        at: e.CreatedAt,
        kind: "created",
        title: "Ticket created",
        detail: tn,
        nextStatus: "CREATED",
        nextAutomation: "PENDING",
      });
    } else if (e.EventType === "WORKFLOW_STARTED") {
      const wid = p && typeof p.temporalWorkflowId === "string" ? p.temporalWorkflowId.trim() : "";
      const rid = p && typeof p.temporalRunId === "string" ? p.temporalRunId.trim() : "";
      out.push({
        key: `st-${e.Id}-wf-start`,
        at: e.CreatedAt,
        kind: "workflow_started",
        title: "Workflow run started",
        detail: [wid || null, rid ? `run: ${rid}` : null].filter(Boolean).join("\n") || undefined,
        prevStatus: "CREATED",
        nextStatus: "WAITING_FOR_SYSTEM",
        prevAutomation: "PENDING",
        nextAutomation: "STARTED",
      });
    } else if (e.EventType === "WORKFLOW_COMPLETED") {
      out.push({
        key: `st-${e.Id}-wf-done`,
        at: e.CreatedAt,
        kind: "workflow_completed",
        title: "Workflow completed",
        nextStatus: "COMPLETED",
        nextAutomation: "COMPLETED",
      });
    } else if (e.EventType === "WORKFLOW_FAILED") {
      const needsReview = Boolean(p?.needsReview);
      const err = p && typeof p.errorMessage === "string" ? p.errorMessage.trim() : "";
      out.push({
        key: `st-${e.Id}-wf-fail`,
        at: e.CreatedAt,
        kind: "workflow_failed",
        title: "Workflow failed",
        detail: err || undefined,
        nextStatus: needsReview ? "WAITING_FOR_USER" : "FAILED",
        nextAutomation: "FAILED",
      });
    } else if (e.EventType === "TICKET_REASSIGNED" && p) {
      const addedIds: number[] = Array.isArray(p.addedUserIds) ? (p.addedUserIds as number[]) : [];
      const allIds: number[] = Array.isArray(p.assigneeUserIds) ? (p.assigneeUserIds as number[]) : [];
      const actor = typeof p.reassignedByName === "string" ? p.reassignedByName.trim() : "";
      const eventText = typeof p.text === "string" ? p.text.trim() : "";
      const detail = eventText || (allIds.length > 0 ? `Assigned to ${allIds.length} user(s)` : undefined);
      void addedIds;
      out.push({
        key: `st-${e.Id}-reassign`,
        at: e.CreatedAt,
        kind: "assignee_added",
        title: "Assignee added",
        detail: detail || undefined,
        actor: actor || undefined,
      });
    } else if (e.EventType === "STATUS_CHANGED" && p) {
      const prevS = typeof p.previousStatus === "string" ? p.previousStatus : "";
      const nextS = typeof p.newStatus === "string" ? p.newStatus : "";
      const prevA = typeof p.previousAutomationStatus === "string" ? p.previousAutomationStatus : "";
      const nextA = typeof p.newAutomationStatus === "string" ? p.newAutomationStatus : "";
      const reason = typeof p.reason === "string" ? p.reason.trim() : "";
      const actorName = typeof p.actorName === "string" ? p.actorName.trim() : "";
      const closureNote = typeof p.closureNote === "string" ? p.closureNote.trim() : "";
      const writeOffRequestNote = typeof p.writeOffRequestNote === "string" ? p.writeOffRequestNote.trim() : "";
      if (prevS === nextS && prevA === nextA) continue;
      const reasonLabel =
        reason === "manager_comment"
          ? "Manager comment"
          : reason === "temporal_sync" || reason === "temporal_history_fetch"
            ? "Automation sync"
            : reason === "workflow_attached"
              ? "Workflow attached"
              : reason === "temporal_workflow"
                ? "Temporal workflow"
                : reason === "workflow_completed"
                  ? "Workflow completed"
                  : reason === "workflow_failed"
                    ? "Workflow failed"
                    : reason === "manual_status_update"
                      ? "Manual status update"
                      : reason === "manager_idle_escalation"
                        ? "Manager idle escalation"
                        : reason === "escalation_cleared"
                          ? "Escalation cleared"
                          : reason === "write_off_requested"
                            ? "Write-off requested"
                            : reason === "write_off_approved"
                              ? "Write-off approved"
                              : reason === "write_off_rejected"
                                ? "Write-off rejected"
                                : reason
                                  ? reason.replace(/_/g, " ")
                                  : undefined;
      const detailParts = [
        reason &&
        reason !== "manager_comment" &&
        reason !== "write_off_rejected" &&
        reason !== "write_off_requested"
          ? reason
          : null,
        reason === "write_off_rejected" && nextS === "COMPLETED"
          ? "Ticket closed (COMPLETED) with write-off rejected."
          : null,
        closureNote
          ? reason === "write_off_rejected"
            ? `Reason: ${closureNote}`
            : reason === "write_off_requested"
              ? null
              : `Closure: ${closureNote}`
          : null,
        writeOffRequestNote && reason === "write_off_requested" ? `Note: ${writeOffRequestNote}` : null,
      ].filter(Boolean) as string[];
      out.push({
        key: `st-${e.Id}-chg`,
        at: e.CreatedAt,
        kind: "status_changed",
        title: reasonLabel ?? "Status updated",
        detail: detailParts.length > 0 ? detailParts.join("\n") : undefined,
        prevStatus: prevS || undefined,
        nextStatus: nextS || undefined,
        prevAutomation: prevA || undefined,
        nextAutomation: nextA || undefined,
        actor: actorName || undefined,
      });
    }
  }
  return out;
}

function statusTimelineIcon(kind: StatusTimelineKind) {
  switch (kind) {
    case "created":
      return <ClipboardList className="h-5 w-5 text-muted-foreground" aria-hidden />;
    case "workflow_started":
      return <PlayCircle className="h-5 w-5 text-primary" aria-hidden />;
    case "workflow_completed":
      return <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-500" aria-hidden />;
    case "workflow_failed":
      return <XCircle className="h-5 w-5 text-destructive" aria-hidden />;
    case "status_changed":
      return <GitBranch className="h-5 w-5 text-muted-foreground" aria-hidden />;
    case "assignee_added":
      return <UserCog className="h-5 w-5 text-blue-500" aria-hidden />;
    default:
      return <Circle className="h-5 w-5 text-muted-foreground" aria-hidden />;
  }
}

function StatusTransitionBadges(props: {
  prevStatus?: string;
  nextStatus?: string;
  prevAutomation?: string;
  nextAutomation?: string;
}) {
  const { prevStatus, nextStatus, prevAutomation, nextAutomation } = props;
  const statusChanged = Boolean(prevStatus || nextStatus) && prevStatus !== nextStatus;
  const autoChanged = Boolean(prevAutomation || nextAutomation) && prevAutomation !== nextAutomation;
  if (!statusChanged && !autoChanged) return null;
  return (
    <div className="mt-2 space-y-2">
      {statusChanged ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground shrink-0">Ticket</span>
          {prevStatus ? (
            <Badge variant="outline" className="text-[10px] font-normal tabular-nums">
              {lifecycleStatusDisplayLabel(prevStatus)}
            </Badge>
          ) : null}
          {prevStatus && nextStatus ? <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden /> : null}
          {nextStatus ? (
            <Badge variant={statusBadgeVariant(nextStatus)} className="text-[10px] font-normal tabular-nums">
              {lifecycleStatusDisplayLabel(nextStatus)}
            </Badge>
          ) : null}
        </div>
      ) : null}
      {autoChanged ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground shrink-0">Automation</span>
          {prevAutomation ? (
            <Badge variant="outline" className="text-[10px] font-normal tabular-nums">
              {prevAutomation}
            </Badge>
          ) : null}
          {prevAutomation && nextAutomation ? (
            <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" aria-hidden />
          ) : null}
          {nextAutomation ? (
            <Badge variant={automationBadgeVariant(nextAutomation)} className="text-[10px] font-normal tabular-nums">
              {nextAutomation}
            </Badge>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function TicketDetailsPage() {
  const [, params] = useRoute("/tickets/:id");
  const ticketId = Number(params?.id);
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [reassignOpen, setReassignOpen] = useState(false);
  const [assignSearch, setAssignSearch] = useState("");
  const [overviewOpen, setOverviewOpen] = useState(true);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [statusTimelineOpen, setStatusTimelineOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const canReassign = userCanReassignTicket(authUser ?? null);

  const {
    data: ticket,
    isLoading,
    isError: isTicketError,
    error: ticketError,
    refetch: refetchTicket,
    isFetching: isTicketFetching,
  } = useQuery<Ticket>({
    queryKey: ticketId ? [`/api/tickets/${ticketId}`] : ["ticket-none"],
    enabled: Number.isFinite(ticketId) && ticketId > 0,
    queryFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return (await res.json()) as Ticket;
    },
  });

  const {
    data: history,
    isError: isHistoryError,
    error: historyError,
    refetch: refetchHistory,
    isFetching: isHistoryFetching,
  } = useQuery<TicketEvent[]>({
    queryKey: ticketId ? [`/api/tickets/${ticketId}/history`] : ["ticket-history-none"],
    enabled: Number.isFinite(ticketId) && ticketId > 0,
    placeholderData: keepPreviousData as any,
    queryFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}/history`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      const list = (await res.json()) as unknown[];
      return Array.isArray(list) ? list.map(normalizeTicketEvent) : [];
    },
  });

  const {
    data: attachments,
    isError: isAttachmentsError,
    error: attachmentsError,
    refetch: refetchAttachments,
    isFetching: isAttachmentsFetching,
  } = useQuery<TicketAttachment[]>({
    queryKey: ticketId ? [`/api/tickets/${ticketId}/attachments`] : ["ticket-attachments-none"],
    enabled: Number.isFinite(ticketId) && ticketId > 0,
    placeholderData: keepPreviousData as any,
    queryFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}/attachments`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return (await res.json()) as TicketAttachment[];
    },
  });

  type CandidateUser = {
    id: number;
    name: string;
    userName: string | null;
    email: string | null;
    active?: boolean;
    assignable?: boolean;
  };

  const {
    data: candidatePayload,
    isFetching: isCandidatesFetching,
    isError: isCandidatesError,
    error: candidatesQueryError,
    refetch: refetchCandidates,
  } = useQuery<{ data: CandidateUser[] }>({
    queryKey: [`/api/tickets/${ticketId}/candidate-assignees`, assignSearch],
    enabled: reassignOpen && Number.isFinite(ticketId) && ticketId > 0 && canReassign,
    staleTime: 0,
    queryFn: async () => {
      const qs = assignSearch.trim() ? `?q=${encodeURIComponent(assignSearch.trim())}` : "";
      const res = await fetch(`/api/tickets/${ticketId}/candidate-assignees${qs}`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return (await res.json()) as { data: CandidateUser[] };
    },
  });
  const candidates = candidatePayload?.data ?? [];

  const assignMutation = useMutation({
    mutationFn: async (assigneeUserId: number) => {
      const res = await fetch(`/api/tickets/${ticketId}/assign`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigneeUserId }),
      });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
    },
    onSuccess: async () => {
      setReassignOpen(false);
      setAssignSearch("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
      ]);
    },
  });

  const metadata = useMemo(() => {
    const raw = ticket?.MetadataJson ?? ticket?.Metadata ?? null;
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }, [ticket?.MetadataJson, ticket?.Metadata]);

  const writeOffClosedOutcome = useMemo(
    () => (ticket ? getWriteOffClosedOutcome(metadata, ticket.Status) : null),
    [metadata, ticket],
  );

  const closureNoteText = useMemo(() => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return "";
    const cn = (metadata as Record<string, unknown>).closureNote;
    return typeof cn === "string" ? cn.trim() : "";
  }, [metadata]);

  const writeOffApproverIds = useMemo(() => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return [] as number[];
    const o = metadata as Record<string, unknown>;
    const arr = o.writeOffApproverUserIds;
    if (Array.isArray(arr)) {
      return Array.from(new Set(arr.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0))).sort(
        (a, b) => a - b,
      );
    }
    const n = Number(o.writeOffApproverUserId);
    return Number.isFinite(n) && n > 0 ? [n] : [];
  }, [metadata]);

  const writeOffRequestNoteText = useMemo(() => {
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return "";
    const v = (metadata as Record<string, unknown>).writeOffRequestNote;
    return typeof v === "string" ? v.trim() : "";
  }, [metadata]);

  const viewerNumericId = useMemo(() => {
    const n = Number(authUser?.id);
    return Number.isFinite(n) && n > 0 ? n : null;
  }, [authUser?.id]);

  const ticketLifecycle = ticket ? normalizeLegacyTicketStatus(ticket.Status) : null;
  const isWriteOffPending = ticketLifecycle === "WRITE_OFF";
  const canApproveWriteOff = Boolean(
    ticket && isWriteOffPending && writeOffApproverIds.length > 0 && viewerNumericId !== null && writeOffApproverIds.includes(viewerNumericId),
  );
  const canRejectWriteOff = Boolean(
    ticket &&
      isWriteOffPending &&
      writeOffApproverIds.length > 0 &&
      ((viewerNumericId !== null && writeOffApproverIds.includes(viewerNumericId)) ||
        Number(authUser?.positionId) === 3 ||
        authUser?.role === "Admin"),
  );

  const [writeOffRejectOpen, setWriteOffRejectOpen] = useState(false);
  const [writeOffRejectReason, setWriteOffRejectReason] = useState("");

  const writeOffApproveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}/writeoff/approve`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 500);
        try {
          const parsed = JSON.parse(raw) as { message?: unknown };
          if (typeof parsed.message === "string") msg = parsed.message;
        } catch {
          /* keep */
        }
        throw new Error(msg);
      }
      return (await res.json()) as unknown;
    },
    onSuccess: async () => {
      toast({ title: "Write-off approved", description: "The ticket is now closed." });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets/pending-writeoffs"] }),
      ]);
    },
    onError: (err: Error) => {
      toast({
        title: "Could not approve write-off",
        description: err.message.slice(0, 400),
        variant: "destructive",
      });
    },
  });

  const writeOffRejectMutation = useMutation({
    mutationFn: async (reason: string) => {
      const res = await fetch(`/api/tickets/${ticketId}/writeoff/reject`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 500);
        try {
          const parsed = JSON.parse(raw) as { message?: unknown };
          if (typeof parsed.message === "string") msg = parsed.message;
        } catch {
          /* keep */
        }
        throw new Error(msg);
      }
      return (await res.json()) as unknown;
    },
    onSuccess: async () => {
      toast({
        title: "Write-off rejected",
        description: "The ticket is now closed with write-off rejected.",
      });
      setWriteOffRejectOpen(false);
      setWriteOffRejectReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets/pending-writeoffs"] }),
      ]);
    },
    onError: (err: Error) => {
      toast({
        title: "Could not reject write-off",
        description: err.message.slice(0, 400),
        variant: "destructive",
      });
    },
  });

  const temporalHistoryUrl = ticket?.TemporalWorkflowId
    ? `/api/temporal/workflows/${encodeURIComponent(ticket.TemporalWorkflowId)}/history${
        ticket.TemporalRunId ? `?runId=${encodeURIComponent(ticket.TemporalRunId)}` : ""
      }`
    : null;

  const temporalWebUrl =
    typeof window !== "undefined" && ticket?.TemporalWorkflowId
      ? (() => {
          const wid = encodeURIComponent(ticket.TemporalWorkflowId);
          const rid = ticket.TemporalRunId ? encodeURIComponent(ticket.TemporalRunId) : "";
          const host = window.location.hostname || "localhost";
          // Temporal Web UI is typically served on 8233 (matches local dev setup in screenshots).
          const base = `http://${host}:8233`;
          return `${base}/namespaces/default/workflows/${wid}${rid ? `/${rid}` : ""}`;
        })()
      : null;

  const managerComments = useMemo(() => {
    const list = history ?? [];
    return list
      .filter((e) => e.EventType === "MANAGER_NOTE")
      .slice()
      .sort((a, b) => new Date(a.CreatedAt).getTime() - new Date(b.CreatedAt).getTime());
  }, [history]);

  const statusTimelineSteps = useMemo(() => buildStatusTimelineSteps(history), [history]);

  const isAnyFetching = isTicketFetching || isHistoryFetching || isAttachmentsFetching;

  return (
    <div className="space-y-6">
      {/* â”€â”€ Top bar â”€â”€ Back Â· Workflow history Â· Reassign (left) | Ticket details + number (right) */}
      <div className="flex items-center justify-between gap-3 overflow-x-auto py-1">
        {/* LEFT: actions */}
        <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
          <Link href="/tickets">
            <Button variant="outline" size="sm" className="gap-2 cursor-pointer">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          </Link>
          {ticket?.TemporalWorkflowId && (temporalWebUrl || temporalHistoryUrl) ? (
            <a href={temporalWebUrl || temporalHistoryUrl || "#"} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm" className="gap-2 text-sm cursor-pointer">
                <ExternalLink className="h-4 w-4" />
                Workflow history
              </Button>
            </a>
          ) : null}
          {canReassign ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-2 text-sm cursor-pointer"
              onClick={() => {
                setAssignSearch("");
                setReassignOpen(true);
              }}
            >
              <UserCog className="h-4 w-4" />
              Reassign
            </Button>
          ) : null}
        </div>

        {/* RIGHT: title + ticket number */}
        <div className="flex flex-col items-end shrink-0 min-w-0">
          <h1 className="text-lg font-heading font-semibold tracking-tight whitespace-nowrap">Ticket details</h1>
          <p className="text-sm text-muted-foreground tabular-nums whitespace-nowrap flex items-center gap-2">
            {isLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                <span>Loading…</span>
              </>
            ) : ticket ? (
              ticket.TicketNumber
            ) : (
              `Ticket #${ticketId}`
            )}
            {!isLoading && isAnyFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin opacity-70" aria-hidden /> : null}
          </p>
          {ticket && writeOffClosedOutcome ? (
            <span
              className={cn(
                "text-xs font-semibold whitespace-nowrap",
                writeOffClosedOutcome === "rejected" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
              )}
            >
              Write-off {writeOffClosedOutcome === "approved" ? "approved" : "rejected"}
            </span>
          ) : null}
        </div>
      </div>

      {/* â”€â”€ Closure note + Status/Automation panel â”€â”€ */}
      {ticket && closureNoteText ? (
        <Card>
          <CardContent className="pt-5">
            <div className="flex gap-6 flex-wrap">
              {/* Closure note (left) */}
              <div className="flex-1 min-w-[200px] space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Closure note</div>
                <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{closureNoteText}</p>
                {metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                    {(metadata as { closureNoteBy?: unknown }).closureNoteBy ? (
                      <span>By {String((metadata as { closureNoteBy: string }).closureNoteBy)}</span>
                    ) : null}
                    {(metadata as { closureNoteAt?: unknown }).closureNoteAt ? (
                      <span className="tabular-nums">
                        {new Date(String((metadata as { closureNoteAt: string }).closureNoteAt)).toLocaleString()}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Status / Automation (right) */}
              <div className="shrink-0 flex flex-col gap-2 min-w-[160px]">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground w-24 shrink-0">Status</span>
                  {(() => {
                    const norm = normalizeLegacyTicketStatus(ticket.Status);
                    const wo = writeOffClosedOutcome;
                    const baseLabel = lifecycleStatusDisplayLabel(ticket.Status);
                    const label = wo ? `${baseLabel} · ${wo === "approved" ? "Approved" : "Rejected"}` : baseLabel;
                    const variant =
                      wo === "rejected"
                        ? ("destructive" as const)
                        : wo === "approved"
                          ? ("outline" as const)
                          : statusBadgeVariant(ticket.Status);
                    return (
                      <Badge
                        variant={variant}
                        className={cn(
                          "text-xs",
                          norm === "COMPLETED" && !wo &&
                            "border-blue-600/80 bg-blue-600/10 text-blue-700 dark:text-blue-300",
                          wo === "approved" &&
                            "border-emerald-600/80 bg-emerald-600/10 text-emerald-900 dark:text-emerald-100",
                        )}
                        title={TICKET_STATUS_MEANINGS[norm]}
                      >
                        {label}
                      </Badge>
                    );
                  })()}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground w-24 shrink-0">Automation</span>
                  <Badge variant={automationBadgeVariant(ticket.AutomationStatus)} className="text-xs" title="Automation detail">
                    {ticket.AutomationStatus}
                  </Badge>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {ticket && isWriteOffPending ? (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
            Write-off approval
          </div>
          {metadata && typeof metadata === "object" && !Array.isArray(metadata) ? (
            <div className="text-[11px] text-muted-foreground space-y-1">
              {(metadata as { writeOffRequestedByName?: unknown }).writeOffRequestedByName ? (
                <p>
                  Requested by{" "}
                  <span className="text-foreground font-medium">
                    {String((metadata as { writeOffRequestedByName: string }).writeOffRequestedByName)}
                  </span>
                </p>
              ) : null}
              {(metadata as { writeOffRequestedAt?: unknown }).writeOffRequestedAt ? (
                <p className="tabular-nums">
                  {new Date(String((metadata as { writeOffRequestedAt: string }).writeOffRequestedAt)).toLocaleString()}
                </p>
              ) : null}
              {writeOffApproverIds.length > 0 ? (
                <p>
                  Designated approver{writeOffApproverIds.length > 1 ? "s" : ""}:{" "}
                  <span className="text-foreground font-medium tabular-nums">{writeOffApproverIds.length}</span>
                </p>
              ) : null}
            </div>
          ) : null}
          {writeOffRequestNoteText ? (
            <div className="rounded-md border border-border/60 bg-background/80 px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Request note</div>
              <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed mt-1">{writeOffRequestNoteText}</p>
            </div>
          ) : null}
          {canApproveWriteOff || canRejectWriteOff ? (
            <div className="space-y-3">
              {canApproveWriteOff ? (
                <p className="text-sm text-foreground leading-relaxed">
                  You are one of the designated approvers. Approve to close the ticket with write-off approved, or reject
                  to close it with write-off rejected.
                </p>
              ) : canRejectWriteOff ? (
                <p className="text-sm text-foreground leading-relaxed">
                  As a practice admin you may reject this write-off request; the ticket will close with write-off
                  rejected.
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                {canApproveWriteOff ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={writeOffApproveMutation.isPending || writeOffRejectMutation.isPending}
                    onClick={() => writeOffApproveMutation.mutate()}
                  >
                    {writeOffApproveMutation.isPending ? "Approvingâ€¦" : "Approve write-off"}
                  </Button>
                ) : null}
                {canRejectWriteOff ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={writeOffApproveMutation.isPending || writeOffRejectMutation.isPending}
                    onClick={() => setWriteOffRejectOpen(true)}
                  >
                    Reject write-off
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground leading-relaxed">
              This ticket is waiting for a designated administrator to approve the write-off. Only those approvers (or
              a practice admin) can act here.
            </p>
          )}
        </div>
      ) : null}

      <Dialog open={writeOffRejectOpen} onOpenChange={setWriteOffRejectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject write-off</DialogTitle>
            <DialogDescription className="text-xs text-left">
              The ticket will close as <span className="font-medium text-foreground">CLOSED</span> with write-off
              rejected. You may add an optional note for the timeline.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="writeoff-reject-reason" className="text-xs">
              Reason (optional)
            </Label>
            <Input
              id="writeoff-reject-reason"
              value={writeOffRejectReason}
              onChange={(e) => setWriteOffRejectReason(e.target.value)}
              placeholder="e.g. Insufficient documentation"
              maxLength={2000}
              disabled={writeOffRejectMutation.isPending}
              className="text-sm"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={writeOffRejectMutation.isPending}
              onClick={() => {
                setWriteOffRejectOpen(false);
                setWriteOffRejectReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={writeOffRejectMutation.isPending}
              onClick={() => writeOffRejectMutation.mutate(writeOffRejectReason)}
            >
              {writeOffRejectMutation.isPending ? "Rejectingâ€¦" : "Confirm reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isTicketError ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          <div className="font-medium text-destructive">Couldnâ€™t load this ticket</div>
          <div className="text-muted-foreground mt-1 break-words">
            {(ticketError instanceof Error ? ticketError.message : String(ticketError)).slice(0, 800)}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                refetchTicket();
                refetchHistory();
                refetchAttachments();
              }}
              disabled={isTicketFetching || isHistoryFetching || isAttachmentsFetching}
              className="text-sm"
            >
              Retry
            </Button>
            <span className="text-xs text-muted-foreground">
              TicketId={Number.isFinite(ticketId) ? ticketId : "invalid"}
            </span>
          </div>
        </div>
      ) : null}

      <div className={cn("grid grid-cols-1 lg:grid-cols-3 gap-6", !attachmentsOpen && "items-start")}>
        <Card className="lg:col-span-2">
          <CardHeader
            className="flex flex-row items-center justify-between gap-3 cursor-pointer select-none"
            onClick={() => setOverviewOpen((v) => !v)}
          >
            <CardTitle className="text-base font-semibold">Overview</CardTitle>
            {overviewOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </CardHeader>
          {overviewOpen ? (
          <CardContent>
            {isLoading ? (
              <div className="space-y-4 animate-pulse" aria-label="Loading ticket details">
                <div className="h-4 w-40 rounded bg-muted" />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
                  <div className="space-y-2">
                    <div className="h-3 w-20 rounded bg-muted" />
                    <div className="h-4 w-56 rounded bg-muted" />
                    <div className="h-3 w-44 rounded bg-muted" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-3 w-20 rounded bg-muted" />
                    <div className="h-4 w-40 rounded bg-muted" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-3 w-20 rounded bg-muted" />
                    <div className="h-4 w-48 rounded bg-muted" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-3 w-20 rounded bg-muted" />
                    <div className="h-4 w-48 rounded bg-muted" />
                  </div>
                </div>
              </div>
            ) : !ticket ? (
              <div className="text-sm text-muted-foreground">
                No ticket loaded. {isTicketError ? "See error above." : null}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
                <div>
                  <div className="text-xs text-muted-foreground">Ticket</div>
                  <div className="text-sm font-semibold">{ticket.TicketNumber}</div>
                  <div className="text-xs text-muted-foreground mt-1 space-y-0.5">
                    <div>{ticket.PatientId ? `Patient Id - ${ticket.PatientId}` : "Patient Id - —"}</div>
                    <div>{ticket.ClaimId ? `Claim Id - ${ticket.ClaimId}` : "Claim Id - —"}</div>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Process</div>
                  <div className="text-sm">{ticket.ProcessType}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Created</div>
                  <div className="text-sm tabular-nums">{new Date(ticket.CreatedAt).toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Updated</div>
                  <div className="text-sm tabular-nums">{new Date(ticket.UpdatedAt).toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Created by</div>
                  <div className="text-sm">
                    {ticket.createdBy?.name ?? ticket.CreatedById ?? "â€”"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Assigned to</div>
                  <div className="text-sm mt-1 space-y-1.5">
                    {ticket.assignedUsers && ticket.assignedUsers.length > 0 ? (
                      <ul className="space-y-1">
                        {ticket.assignedUsers.map((u) => (
                          <li key={u.id} className="flex flex-wrap items-center gap-2">
                            <span>{u.name}</span>
                            {u.assigneeEscalated ? (
                              <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                                Escalated (idle)
                              </Badge>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span>{ticket.assignedTo?.name ?? ticket.AssignedToId ?? "â€”"}</span>
                    )}
                  </div>
                </div>
                <div className="md:col-span-2">
                  <div className="text-xs text-muted-foreground">Temporal</div>
                  {ticket.TemporalWorkflowId ? (
                    <div className="mt-1 space-y-1">
                      <div className="font-mono text-xs break-words">{ticket.TemporalWorkflowId}</div>
                      {ticket.TemporalRunId ? (
                        <div className="font-mono text-[11px] text-muted-foreground break-words">
                          {ticket.TemporalRunId}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="text-sm text-muted-foreground">â€”</div>
                  )}
                </div>
                {ticket.ErrorMessage ? (
                  <div className="md:col-span-2">
                    <div className="text-xs text-muted-foreground">Error</div>
                    <div className="text-sm text-destructive">{ticket.ErrorMessage}</div>
                  </div>
                ) : null}
              </div>
            )}
          </CardContent>
          ) : null}
        </Card>

        <Card>
          <CardHeader
            className="flex flex-row items-center justify-between gap-3 cursor-pointer select-none"
            onClick={() => setAttachmentsOpen((v) => !v)}
          >
            <CardTitle className="text-base font-semibold">Attachments</CardTitle>
            {attachmentsOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </CardHeader>
          {attachmentsOpen ? (
          <CardContent>
            {isAttachmentsError ? (
              <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
                <div className="font-medium text-destructive">Couldnâ€™t load attachments</div>
                <div className="text-muted-foreground mt-1 break-words">
                  {(attachmentsError instanceof Error ? attachmentsError.message : String(attachmentsError)).slice(
                    0,
                    400,
                  )}
                </div>
                <div className="mt-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-xs cursor-pointer"
                    onClick={() => refetchAttachments()}
                    disabled={isAttachmentsFetching}
                  >
                    Retry
                  </Button>
                </div>
              </div>
            ) : null}
            {attachments && attachments.length > 0 ? (
              <div className="space-y-3">
                {attachments.map((a) => {
                  const isImage = (a.FileType || "").toLowerCase().includes("image");
                  return (
                    <div key={a.Id} className="rounded-md border p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate" title={a.FileName}>
                            {a.FileName}
                          </div>
                        </div>
                        <a href={a.FileUrl} target="_blank" rel="noreferrer">
                          <Button variant="outline" size="sm" className="text-xs cursor-pointer">
                            Open
                          </Button>
                        </a>
                      </div>
                      {isImage ? (
                        <img
                          src={a.FileUrl}
                          alt={a.FileName}
                          className="mt-3 w-full rounded-md border object-cover"
                        />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">N/A</div>
            )}
          </CardContent>
          ) : null}
        </Card>
      </div>

      <Card>
        <CardHeader
          className="flex flex-row items-center justify-between gap-3 cursor-pointer select-none"
          onClick={() => setStatusTimelineOpen((v) => !v)}
        >
          <CardTitle className="text-base font-semibold">Status timeline</CardTitle>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{statusTimelineSteps.length} milestones</span>
            {statusTimelineOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </div>
        </CardHeader>
        {statusTimelineOpen ? (
        <CardContent>
          {isHistoryError ? (
            <div className="text-sm text-muted-foreground">Load history to see the status timeline.</div>
          ) : statusTimelineSteps.length === 0 ? (
            <div className="text-sm text-muted-foreground">
              No status milestones recorded yet. Updates that sync only from automation (without timeline events) appear
              under <span className="font-medium text-foreground">Now</span> below.
            </div>
          ) : (
            <div className="space-y-0">
              {statusTimelineSteps.map((step, idx) => (
                <div key={step.key} className="flex gap-3">
                  <div className="flex flex-col items-center pt-0.5">
                    <div className="h-7 w-7 rounded-full bg-background border border-border flex items-center justify-center shrink-0">
                      {statusTimelineIcon(step.kind)}
                    </div>
                    {idx < statusTimelineSteps.length - 1 ? <div className="w-px flex-1 min-h-[12px] bg-border mt-1" /> : null}
                  </div>
                  <div className="flex-1 pb-5 min-w-0">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                      <div className="text-sm font-medium">{step.title}</div>
                      <time className="text-[11px] text-muted-foreground tabular-nums shrink-0" dateTime={step.at}>
                        {new Date(step.at).toLocaleString()}
                      </time>
                    </div>
                    {step.detail ? (
                      <pre className="mt-1 text-[11px] text-muted-foreground font-mono whitespace-pre-wrap break-all max-h-24 overflow-auto">
                        {step.detail}
                      </pre>
                    ) : null}
                    <StatusTransitionBadges
                      prevStatus={step.prevStatus}
                      nextStatus={step.nextStatus}
                      prevAutomation={step.prevAutomation}
                      nextAutomation={step.nextAutomation}
                    />
                    {step.actor ? (
                      <div className="mt-1.5 text-[11px] text-muted-foreground">by {step.actor}</div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
          {ticket ? (
            <div className="mt-1 pt-4 border-t flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground shrink-0">Now</span>
              <Badge
                variant={statusBadgeVariant(ticket.Status)}
                className="text-[10px] tabular-nums"
                title={TICKET_STATUS_MEANINGS[normalizeLegacyTicketStatus(ticket.Status)]}
              >
                {lifecycleStatusDisplayLabel(ticket.Status)}
              </Badge>
              <Badge variant={automationBadgeVariant(ticket.AutomationStatus)} className="text-[10px] tabular-nums">
                {ticket.AutomationStatus}
              </Badge>
            </div>
          ) : null}
        </CardContent>
        ) : null}
      </Card>

      <Dialog
        open={reassignOpen}
        onOpenChange={(open) => {
          setReassignOpen(open);
          if (!open) setAssignSearch("");
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reassign ticket</DialogTitle>
            <DialogDescription>
              Choose a user (up to 300 accounts; inactive users may appear but cannot be assigned). This replaces the
              current assignee list.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="assignee-search" className="text-xs">
                Search
              </Label>
              <Input
                id="assignee-search"
                value={assignSearch}
                onChange={(e) => setAssignSearch(e.target.value)}
                placeholder="Name, username, or emailâ€¦"
                autoComplete="off"
              />
            </div>
            <ScrollArea className="h-[240px] rounded-md border">
              <div className="p-1">
                {isCandidatesError ? (
                  <div className="px-2 py-4 space-y-2">
                    <div className="text-sm text-destructive font-medium">Couldnâ€™t load users</div>
                    <div className="text-xs text-muted-foreground break-words">
                      {(candidatesQueryError instanceof Error
                        ? candidatesQueryError.message
                        : String(candidatesQueryError)
                      ).slice(0, 400)}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="text-xs cursor-pointer"
                      onClick={() => refetchCandidates()}
                    >
                      Retry
                    </Button>
                  </div>
                ) : isCandidatesFetching ? (
                  <div className="text-sm text-muted-foreground px-2 py-6 text-center">Loading usersâ€¦</div>
                ) : candidates.length === 0 ? (
                  <div className="text-sm text-muted-foreground px-2 py-6 text-center">
                    {assignSearch.trim()
                      ? "No users match your search."
                      : "No users found in the database for this practice."}
                  </div>
                ) : (
                  <ul className="space-y-0.5">
                    {candidates.map((c) => {
                      const assignable = c.assignable !== false;
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            className="w-full text-left rounded-sm px-2 py-2 text-sm hover:bg-muted/80 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            disabled={assignMutation.isPending || !assignable}
                            title={!assignable ? "Only active, non-hidden users can be assigned" : undefined}
                            onClick={() => assignMutation.mutate(c.id)}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="font-medium leading-tight">{c.name}</div>
                              {!assignable ? (
                                <span className="text-[10px] uppercase tracking-wide text-muted-foreground shrink-0">
                                  {c.active === false ? "Inactive" : "Hidden"}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {[c.userName, c.email].filter(Boolean).join(" Â· ") || `ID ${c.id}`}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </ScrollArea>
            {assignMutation.isError ? (
              <div className="text-xs text-destructive break-words">
                {assignMutation.error instanceof Error ? assignMutation.error.message : String(assignMutation.error)}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="cursor-pointer"
              onClick={() => setReassignOpen(false)}
              disabled={assignMutation.isPending}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader
          className="flex flex-row items-center justify-between gap-3 cursor-pointer select-none"
          onClick={() => setCommentsOpen((o) => !o)}
        >
          <CardTitle className="text-base font-semibold flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-muted-foreground" aria-hidden />
            Comments
          </CardTitle>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{managerComments.length} saved</span>
            {commentsOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </div>
        </CardHeader>
        {commentsOpen && (
          <CardContent>
            {isHistoryError ? null : managerComments.length === 0 ? (
              <div className="text-sm text-muted-foreground">No comments yet. Add one from the Tickets list.</div>
            ) : (
              <div className="space-y-3">
                {managerComments.map((e) => (
                  <div key={e.Id} className="rounded-md border px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {new Date(e.CreatedAt).toLocaleString()}
                        </span>
                        <div className="text-sm mt-1 whitespace-pre-wrap break-words">{eventBodyText(e)}</div>
                      </div>
                      <div className="text-xs text-muted-foreground shrink-0">by {eventAuthorLabel(e)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader
          className="flex flex-row items-center justify-between gap-3 cursor-pointer select-none"
          onClick={() => setTimelineOpen((o) => !o)}
        >
          <CardTitle className="text-base font-semibold">Timeline</CardTitle>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{(history ?? []).length} events</span>
            {timelineOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
          </div>
        </CardHeader>
        {timelineOpen && (<CardContent>
          {isHistoryError ? (
            <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
              <div className="font-medium text-destructive">Couldnâ€™t load timeline</div>
              <div className="text-muted-foreground mt-1 break-words">
                {(historyError instanceof Error ? historyError.message : String(historyError)).slice(0, 400)}
              </div>
              <div className="mt-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs cursor-pointer"
                  onClick={() => refetchHistory()}
                  disabled={isHistoryFetching}
                >
                  Retry
                </Button>
              </div>
            </div>
          ) : null}
          {!history || history.length === 0 ? (
            <div className="text-sm text-muted-foreground">No events yet.</div>
          ) : (
            <div className="space-y-3">
              {history.map((e) => (
                <div key={e.Id} className="rounded-md border px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge variant="secondary" className="text-[11px]">
                          {e.EventType}
                        </Badge>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {new Date(e.CreatedAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-sm mt-1 whitespace-pre-wrap break-words">{eventBodyText(e)}</div>
                    </div>
                    <div className="text-xs text-muted-foreground shrink-0">by {eventAuthorLabel(e)}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>)}
      </Card>
    </div>
  );
}

