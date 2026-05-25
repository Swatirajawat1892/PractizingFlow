import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRoute } from "wouter";
import { useMemo, useRef, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import {
  AlertTriangle,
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
  Paperclip,
  PlayCircle,
  RefreshCw,
  Sparkles,
  UserCog,
  X,
  XCircle,
} from "lucide-react";
import {
  TICKET_LIFECYCLE_STATUSES,
  TICKET_STATUS_MEANINGS,
  type TicketLifecycleStatus,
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
  Priority?: string | null;
  Subject?: string | null;
  Description?: string | null;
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
      const a = prevS ? lifecycleStatusDisplayLabel(prevS) : "Ã¢â‚¬â€";
      const b = nextS ? lifecycleStatusDisplayLabel(nextS) : "Ã¢â‚¬â€";
      parts.push(`Ticket status: ${a} Ã¢â€ â€™ ${b}`);
    }
    if (prevA !== nextA) parts.push(`Automation: ${prevA || "Ã¢â‚¬â€"} Ã¢â€ â€™ ${nextA || "Ã¢â‚¬â€"}`);
    const won = typeof p.writeOffRequestNote === "string" ? p.writeOffRequestNote.trim() : "";
    if (won) parts.push(`Note: ${won}`);
    if (parts.length) return parts.join("\n");
  }
  if (p && typeof p.text === "string") return p.text;
  if (p && typeof p.message === "string") return p.message;
  if (p && Object.keys(p).length > 0) return JSON.stringify(p, null, 2);
  return "Ã¢â‚¬â€";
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

const ASSIGNEES_PREVIEW_LIMIT = 3;

export default function TicketDetailsPage() {
  const [, params] = useRoute("/tickets/:id");
  const ticketId = Number(params?.id);
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const [reassignOpen, setReassignOpen] = useState(false);
  const [assignSearch, setAssignSearch] = useState("");
  const [reassignDescription, setReassignDescription] = useState("");
  const [selectedReassignees, setSelectedReassignees] = useState<CandidateUser[]>([]);
  const [isGeneratingDescription, setIsGeneratingDescription] = useState(false);
  const [overviewOpen, setOverviewOpen] = useState(true);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [statusTimelineOpen, setStatusTimelineOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [addAttachmentOpen, setAddAttachmentOpen] = useState(false);
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const attachmentFileInputRef = useRef<HTMLInputElement | null>(null);
  const [priorityOpen, setPriorityOpen] = useState(false);
  const [priorityChoice, setPriorityChoice] = useState<"High" | "Medium" | "Low">("Medium");
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusChoice, setStatusChoice] = useState<TicketLifecycleStatus>("CREATED");
  const [statusCloseNote, setStatusCloseNote] = useState("");
  const [statusClosureFiles, setStatusClosureFiles] = useState<File[]>([]);
  const [closureError, setClosureError] = useState("");
  const statusClosureFileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusWriteOffApproverIds, setStatusWriteOffApproverIds] = useState<number[]>([]);
  const [statusWriteOffRequestNote, setStatusWriteOffRequestNote] = useState("");
  const [statusWriteOffFiles, setStatusWriteOffFiles] = useState<File[]>([]);
  const [writeOffError, setWriteOffError] = useState("");
  const statusWriteOffFileInputRef = useRef<HTMLInputElement | null>(null);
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
    mutationFn: async (assigneeUserIds: number[]) => {
      const res = await fetch(`/api/tickets/${ticketId}/assign`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigneeUserIds, description: reassignDescription.trim() || undefined }),
      });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
    },
    onSuccess: async () => {
      setReassignOpen(false);
      setAssignSearch("");
      setReassignDescription("");
      setSelectedReassignees([]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
      ]);
    },
  });

  const addCommentMutation = useMutation({
    mutationFn: async (text: string) => {
      const res = await fetch(`/api/tickets/${ticketId}/messages`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
    },
    onSuccess: async () => {
      setCommentOpen(false);
      setCommentText("");
      toast({ title: "Comment added" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
      ]);
    },
    onError: (err: Error) => {
      toast({ title: "Could not add comment", description: err.message.slice(0, 300), variant: "destructive" });
    },
  });

  type WriteOffApproverRow = { id: number; name: string; userName: string | null };
  const { data: writeOffApproversPayload, isError: isWriteOffApproversError } = useQuery<{ data: WriteOffApproverRow[] }>({
    queryKey: ["/api/tickets/writeoff-approvers"],
    enabled: statusOpen && statusChoice === "WRITE_OFF",
    queryFn: async () => {
      const res = await fetch("/api/tickets/writeoff-approvers", { credentials: "include" });
      if (!res.ok) throw new Error(((await res.text()) || res.statusText).slice(0, 400));
      return (await res.json()) as { data: WriteOffApproverRow[] };
    },
  });
  const writeOffApprovers = writeOffApproversPayload?.data ?? [];

  const updatePriorityMutation = useMutation({
    mutationFn: async (priority: string) => {
      const res = await fetch(`/api/tickets/${ticketId}/priority`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priority }),
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 400);
        try { const p = JSON.parse(raw) as { message?: string }; if (p.message) msg = p.message; } catch { /* keep */ }
        throw new Error(msg);
      }
      return (await res.json()) as { ok: boolean };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] });
      void queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] });
      toast({ title: "Priority updated" });
      setPriorityOpen(false);
    },
    onError: (err) => {
      toast({ title: "Failed to update priority", description: (err as Error).message, variant: "destructive" });
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async ({
      status,
      closureNote,
      closureFiles,
      writeOffApproverUserIds,
      writeOffRequestNote,
      writeOffFiles,
    }: {
      status: TicketLifecycleStatus;
      closureNote?: string;
      closureFiles?: File[];
      writeOffApproverUserIds?: number[];
      writeOffRequestNote?: string;
      writeOffFiles?: File[];
    }) => {
      const res = await fetch(`/api/tickets/${ticketId}/status`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status,
          ...(status === "COMPLETED" ? { closureNote: closureNote ?? "" } : {}),
          ...(status === "WRITE_OFF" && writeOffApproverUserIds?.length
            ? {
                writeOffApproverUserIds,
                ...(writeOffRequestNote?.trim() ? { writeOffRequestNote: writeOffRequestNote.trim() } : {}),
              }
            : {}),
        }),
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 500);
        try { const p = JSON.parse(raw) as { message?: string }; if (typeof p.message === "string") msg = p.message; } catch { /* keep */ }
        throw new Error(msg);
      }
      const filesToUpload =
        status === "COMPLETED" && closureFiles?.length
          ? { files: closureFiles, sourceStep: undefined as string | undefined }
          : status === "WRITE_OFF" && writeOffFiles?.length
            ? { files: writeOffFiles, sourceStep: "WRITE_OFF_REQUEST" as const }
            : null;
      let uploadWarning: string | undefined;
      if (filesToUpload) {
        const fd = new FormData();
        if (filesToUpload.sourceStep) fd.append("sourceStep", filesToUpload.sourceStep);
        filesToUpload.files.forEach((f) => fd.append("files", f));
        const up = await fetch(`/api/tickets/${ticketId}/attachments`, { method: "POST", credentials: "include", body: fd });
        if (!up.ok) {
          const raw = (await up.text()) || up.statusText;
          let msg = raw.slice(0, 500);
          try { const p = JSON.parse(raw) as { message?: string }; if (typeof p.message === "string") msg = p.message; } catch { /* keep */ }
          uploadWarning = msg;
        }
      }
      return { uploadWarning };
    },
    onSuccess: async (data) => {
      setStatusOpen(false);
      setStatusCloseNote("");
      setStatusClosureFiles([]);
      if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
      setStatusWriteOffApproverIds([]);
      setStatusWriteOffRequestNote("");
      setStatusWriteOffFiles([]);
      if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = "";
      if (data.uploadWarning) {
        toast({ title: "Status updated â€” upload issue", description: `Attachments did not upload: ${data.uploadWarning.slice(0, 300)}`, variant: "destructive" });
      } else {
        toast({ title: "Status updated", description: `Status set to ${lifecycleStatusDisplayLabel(statusChoice)}.` });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/attachments`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
      ]);
    },
    onError: (err: Error) => {
      toast({ title: "Could not update status", description: err.message.slice(0, 300), variant: "destructive" });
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

  const canAddAttachment = Boolean(
    ticket && viewerNumericId !== null && (
      Number(authUser?.positionId) === 3 ||
      ticket.assignedUsers?.some((u) => u.id === viewerNumericId)
    ),
  );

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
  const [assigneesListOpen, setAssigneesListOpen] = useState(false);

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
    <div className="space-y-4">
      {/* Row 1: Back (left) | Ticket details + number (right) */}
      <div className="flex items-center justify-between gap-3">
        <Link href="/tickets">
          <Button variant="outline" size="sm" className="gap-2 cursor-pointer">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
        </Link>
        <div className="flex flex-col items-end shrink-0 min-w-0">
          <h1 className="text-lg font-heading font-semibold tracking-tight whitespace-nowrap">Ticket details</h1>
          <p className="text-sm text-muted-foreground tabular-nums whitespace-nowrap flex items-center gap-2">
            {isLoading ? (
              <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /><span>Loading\u2026</span></>
            ) : ticket ? ticket.TicketNumber : `Ticket #${ticketId}`}
            {!isLoading && isAnyFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin opacity-70" aria-hidden /> : null}
          </p>
        </div>
      </div>

      {/* Row 2: Action buttons */}
      <div className="flex items-center gap-2 flex-wrap">
        {ticket?.TemporalWorkflowId && (temporalWebUrl || temporalHistoryUrl) ? (
          <a href={temporalWebUrl || temporalHistoryUrl || "#"} target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm" className="gap-2 text-sm cursor-pointer"><ExternalLink className="h-4 w-4" />Workflow history</Button>
          </a>
        ) : null}
        {canReassign ? (
          <Button type="button" variant="outline" size="sm" className="gap-2 text-sm cursor-pointer" onClick={() => { setAssignSearch(""); setReassignOpen(true); }}><UserCog className="h-4 w-4" />Reassign</Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" className="gap-2 text-sm cursor-pointer" onClick={() => { setCommentText(""); setCommentOpen(true); }}><MessageSquare className="h-4 w-4" />Comment</Button>
        <Button type="button" variant="outline" size="sm" className="gap-2 text-sm cursor-pointer" onClick={() => { setStatusChoice(ticket ? normalizeLegacyTicketStatus(ticket.Status) : "CREATED"); setStatusCloseNote(""); setStatusClosureFiles([]); if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = ""; setStatusWriteOffApproverIds([]); setStatusWriteOffRequestNote(""); setStatusWriteOffFiles([]); if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = ""; setStatusOpen(true); }}><RefreshCw className="h-4 w-4" />Update status</Button>
        {Number(authUser?.positionId) === 3 && ticket && (
          <Button variant="outline" size="sm" className="gap-2 text-sm cursor-pointer" onClick={() => { setPriorityChoice((["High","Medium","Low"].includes(ticket.Priority ?? "") ? ticket.Priority : "Medium") as "High"|"Medium"|"Low"); setPriorityOpen(true); }}><AlertTriangle className="h-4 w-4" />Update priority</Button>
        )}
      </div>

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
                    const label = wo ? `${baseLabel} Â· ${wo === "approved" ? "Approved" : "Rejected"}` : baseLabel;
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
                    {writeOffApproveMutation.isPending ? "ApprovingÃ¢â‚¬Â¦" : "Approve write-off"}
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

      <Dialog open={assigneesListOpen} onOpenChange={setAssigneesListOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>All assignees</DialogTitle>
            <DialogDescription className="text-xs font-mono text-foreground">
              {ticket?.TicketNumber ?? `#${ticketId}`}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[min(60vh,420px)] pr-3">
            <ul className="space-y-2 text-sm">
              {ticket?.assignedUsers?.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center gap-2 border-b border-border/40 pb-2 last:border-0">
                  <span>{u.name}</span>
                  {u.assigneeEscalated ? (
                    <Badge variant="destructive" className="text-[10px] px-1.5 py-0">
                      Escalated (idle)
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          </ScrollArea>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAssigneesListOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={writeOffRejectOpen} onOpenChange={setWriteOffRejectOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Write-Off</DialogTitle>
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
              {writeOffRejectMutation.isPending ? "RejectingÃ¢â‚¬Â¦" : "Confirm reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isTicketError ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
          <div className="font-medium text-destructive">CouldnÃ¢â‚¬â„¢t load this ticket</div>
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
                {(ticket as any).Subject && (
                  <div className="md:col-span-2 pb-2 border-b">
                    <div className="text-xs text-muted-foreground mb-1">Subject</div>
                    <div className="text-base font-semibold text-foreground">
                      {(ticket as any).Subject}
                    </div>
                  </div>
                )}
                <div>
                  <div className="text-xs text-muted-foreground">Status</div>
                  <div className="mt-1">
                    {(() => {
                      const norm = normalizeLegacyTicketStatus(ticket.Status);
                      const wo = writeOffClosedOutcome;
                      const baseLabel = lifecycleStatusDisplayLabel(ticket.Status);
                      const label = wo ? `${baseLabel} · ${wo === "approved" ? "Approved" : "Rejected"}` : baseLabel;
                      const variant = wo === "rejected"
                        ? "destructive"
                        : wo === "approved"
                          ? "outline"
                          : statusBadgeVariant(ticket.Status);
                      return (
                        <Badge
                          variant={variant}
                          className={cn(
                            "text-xs",
                            norm === "COMPLETED" && !wo && "border-blue-600/80 bg-blue-600/10 text-blue-700 dark:text-blue-300",
                            wo === "approved" && "border-emerald-600/80 bg-emerald-600/10 text-emerald-900 dark:text-emerald-100",
                          )}
                        >
                          {label}
                        </Badge>
                      );
                    })()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Priority</div>
                  <div className="mt-1">
                    <Badge
                      className={cn(
                        "text-xs",
                        (ticket.Priority ?? "Medium") === "High" && "border-red-600/80 bg-red-600/10 text-red-700 dark:text-red-300",
                        (ticket.Priority ?? "Medium") === "Medium" && "border-amber-500/80 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                        (ticket.Priority ?? "Medium") === "Low" && "border-emerald-600/80 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300",
                      )}
                      variant="outline"
                    >
                      {ticket.Priority ?? "Medium"}
                    </Badge>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Ticket</div>
                  <div className="text-sm font-semibold">{ticket.TicketNumber}</div>
                  <div className="text-xs text-muted-foreground mt-1 space-y-0.5">
                    <div>{ticket.PatientId ? `Patient Id - ${ticket.PatientId}` : "Patient Id - N/A"}</div>
                    <div>{ticket.ClaimId ? `Claim Id - ${ticket.ClaimId}` : "Claim Id - N/A"}</div>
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
                    {ticket.createdBy?.name ?? ticket.CreatedById ?? "Ã¢â‚¬â€"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Assigned to</div>
                  <div className="text-sm mt-1 space-y-1.5">
                    {ticket.assignedUsers && ticket.assignedUsers.length > 0 ? (
                      <>
                        <ul className="space-y-1">
                          {ticket.assignedUsers.slice(0, ASSIGNEES_PREVIEW_LIMIT).map((u) => (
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
                        {ticket.assignedUsers.length > ASSIGNEES_PREVIEW_LIMIT ? (
                          <Button
                            type="button"
                            variant="link"
                            className="h-auto px-0 py-0 text-xs font-medium"
                            onClick={() => setAssigneesListOpen(true)}
                          >
                            +{ticket.assignedUsers.length - ASSIGNEES_PREVIEW_LIMIT} more
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <span>{ticket.assignedTo?.name ?? ticket.AssignedToId ?? "N/A"}</span>
                    )}
                  </div>
                </div>
                {(ticket as any).Description ? (
                  <div className="md:col-span-2">
                    <div className="text-xs text-muted-foreground">Description</div>
                    <div className="text-sm mt-1 leading-relaxed whitespace-pre-wrap text-foreground">
                      {(ticket as any).Description}
                    </div>
                  </div>
                ) : null}
                <div className="md:col-span-2">
                  <div className="text-xs text-muted-foreground">Temporal</div>
                  {ticket.TemporalWorkflowId ? (
                    <div className="mt-1 space-y-1">
                      <div className="font-mono text-xs break-words font-bold">{ticket.TemporalWorkflowId}</div>
                      {ticket.TemporalRunId ? (
                        <div className="font-mono text-[11px] text-muted-foreground break-words">
                          {ticket.TemporalRunId}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="text-sm text-muted-foreground">N/A</div>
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
            <div className="flex items-center gap-2">
              {canAddAttachment && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs gap-1.5 cursor-pointer h-7"
                  onClick={(e) => { e.stopPropagation(); setAttachmentFiles([]); setAddAttachmentOpen(true); setAttachmentsOpen(true); }}
                >
                  <Paperclip className="h-3 w-3" />
                  Add attachment
                </Button>
              )}
              {attachmentsOpen ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
            </div>
          </CardHeader>
          {attachmentsOpen ? (
          <CardContent>
            {isAttachmentsError ? (
              <div className="mb-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
                <div className="font-medium text-destructive">CouldnÃ¢â‚¬â„¢t load attachments</div>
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
          if (!open) { setAssignSearch(""); setReassignDescription(""); setSelectedReassignees([]); }
        }}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Reassign ticket</DialogTitle>
            <DialogDescription>
              Choose a user to reassign. This replaces the current assignee list.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-6 py-1">
            {/* LEFT: AI Description */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="reassign-description" className="text-xs">
                  Description <span className="text-muted-foreground font-normal">(optional)</span>
                </Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-xs gap-1 cursor-pointer"
                  disabled={isGeneratingDescription}
                  onClick={async () => {
                    setIsGeneratingDescription(true);
                    try {
                      const res = await fetch(`/api/tickets/${ticketId}/generate-description`, {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                      });
                      if (!res.ok) throw new Error((await res.text()) || res.statusText);
                      const data = await res.json() as { description: string };
                      setReassignDescription(data.description ?? "");
                    } catch (e) {
                      toast({ title: "Could not generate description", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
                    } finally {
                      setIsGeneratingDescription(false);
                    }
                  }}
                >
                  {isGeneratingDescription ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {isGeneratingDescription ? "Generating..." : "Generate with AI"}
                </Button>
              </div>
              <Textarea
                id="reassign-description"
                value={reassignDescription}
                onChange={(e) => setReassignDescription(e.target.value)}
                placeholder="Add a description or click Generate with AI..."
                className="text-xs resize-none"
                rows={8}
                maxLength={1000}
              />
            </div>

            {/* RIGHT: Assignee search + list */}
            <div className="space-y-2">
              <div className="space-y-1.5">
                <Label htmlFor="assignee-search" className="text-xs">
                  Search
                </Label>
                <Input
                  id="assignee-search"
                  value={assignSearch}
                  onChange={(e) => setAssignSearch(e.target.value)}
                  placeholder="Name, username, or email..."
                  autoComplete="off"
                />
              </div>
              {/* Selected assignee chips */}
              {selectedReassignees.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedReassignees.map((u) => (
                    <span key={u.id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium">
                      {u.name}
                      <button
                        type="button"
                        className="ml-0.5 rounded-full hover:bg-destructive/20 cursor-pointer"
                        onClick={() => setSelectedReassignees((prev) => prev.filter((s) => s.id !== u.id))}
                        aria-label={`Remove ${u.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <ScrollArea className="h-[180px] rounded-md border">
                <div className="p-1">
                  {isCandidatesError ? (
                    <div className="px-2 py-4 space-y-2">
                      <div className="text-sm text-destructive font-medium">Couldn't load users</div>
                      <div className="text-xs text-muted-foreground break-words">
                        {(candidatesQueryError instanceof Error
                          ? candidatesQueryError.message
                          : String(candidatesQueryError)
                        ).slice(0, 400)}
                      </div>
                      <Button type="button" variant="outline" size="sm" className="text-xs cursor-pointer" onClick={() => refetchCandidates()}>
                        Retry
                      </Button>
                    </div>
                  ) : isCandidatesFetching ? (
                    <div className="text-sm text-muted-foreground px-2 py-6 text-center">Loading users...</div>
                  ) : candidates.length === 0 ? (
                    <div className="text-sm text-muted-foreground px-2 py-6 text-center">
                      {assignSearch.trim() ? "No users match your search." : "No users found in the database for this practice."}
                    </div>
                  ) : (
                    <ul className="space-y-0.5">
                      {candidates.map((c) => {
                        const assignable = c.assignable !== false;
                        const isSelected = selectedReassignees.some((s) => s.id === c.id);
                        return (
                          <li key={c.id}>
                            <button
                              type="button"
                              className={`w-full text-left rounded-sm px-2 py-2 text-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-between gap-2 ${isSelected ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-muted/80"}`}
                              disabled={assignMutation.isPending || !assignable}
                              title={!assignable ? "Only active, non-hidden users can be assigned" : undefined}
                              onClick={() => {
                                if (!assignable) return;
                                setSelectedReassignees((prev) =>
                                  isSelected ? prev.filter((s) => s.id !== c.id) : [...prev, c],
                                );
                              }}
                            >
                              <div>
                                <div className="font-medium leading-tight">{c.name}</div>
                                <div className="text-xs text-muted-foreground mt-0.5">
                                  {[c.userName, c.email].filter(Boolean).join(" · ") || `ID ${c.id}`}
                                </div>
                              </div>
                              <div className="shrink-0">
                                {isSelected ? (
                                  <CheckCircle2 className="h-4 w-4 text-primary" />
                                ) : !assignable ? (
                                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                    {c.active === false ? "Inactive" : "Hidden"}
                                  </span>
                                ) : null}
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
            </div>{/* end right column */}
          </div>{/* end grid */}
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
            <Button
              type="button"
              className="cursor-pointer"
              disabled={assignMutation.isPending || selectedReassignees.length === 0}
              onClick={() => assignMutation.mutate(selectedReassignees.map((u) => u.id))}
            >
              {assignMutation.isPending
                ? "Reassigning…"
                : selectedReassignees.length > 0
                  ? `Reassign to ${selectedReassignees.length} user${selectedReassignees.length > 1 ? "s" : ""}`
                  : "Select assignees"}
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
              <div className="font-medium text-destructive">CouldnÃ¢â‚¬â„¢t load timeline</div>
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

      {/* â”€â”€ Add Comment dialog â”€â”€ */}
      <Dialog open={commentOpen} onOpenChange={(o) => { setCommentOpen(o); if (!o) setCommentText(""); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add comment</DialogTitle>
            <DialogDescription>Leave a note on this ticket. It will appear in the Comments section.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <Label htmlFor="comment-text">Comment</Label>
            <Textarea
              id="comment-text"
              rows={5}
              placeholder="Write your commentâ€¦"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              disabled={addCommentMutation.isPending}
              className="resize-none"
            />
          </div>
          {addCommentMutation.isError ? (
            <div className="text-xs text-destructive break-words">
              {addCommentMutation.error instanceof Error ? addCommentMutation.error.message : String(addCommentMutation.error)}
            </div>
          ) : null}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              className="cursor-pointer"
              onClick={() => setCommentOpen(false)}
              disabled={addCommentMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="cursor-pointer"
              disabled={!commentText.trim() || addCommentMutation.isPending}
              onClick={() => addCommentMutation.mutate(commentText.trim())}
            >
              {addCommentMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Save comment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* â”€â”€ Update Priority dialog â”€â”€ */}
      <Dialog open={priorityOpen} onOpenChange={(o) => { if (!o) setPriorityOpen(false); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Update priority</DialogTitle>
            <DialogDescription>
              Set a new priority for ticket{" "}
              <span className="font-medium">{ticket?.TicketNumber}</span>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label className="text-xs font-medium">Priority</Label>
            <Select value={priorityChoice} onValueChange={(v) => setPriorityChoice(v as "High" | "Medium" | "Low")}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="High">High</SelectItem>
                <SelectItem value="Medium">Medium</SelectItem>
                <SelectItem value="Low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" className="text-xs h-9" onClick={() => setPriorityOpen(false)}>
              Cancel
            </Button>
            <Button
              className="text-xs h-9"
              disabled={updatePriorityMutation.isPending}
              onClick={() => updatePriorityMutation.mutate(priorityChoice)}
            >
              {updatePriorityMutation.isPending ? "Savingâ€¦" : "Save priority"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Attachment dialog */}
      <Dialog open={addAttachmentOpen} onOpenChange={(o) => { if (!o) { setAddAttachmentOpen(false); setAttachmentFiles([]); if (attachmentFileInputRef.current) attachmentFileInputRef.current.value = ""; } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add attachment</DialogTitle>
            <DialogDescription>
              Upload files to ticket <span className="font-medium">{ticket?.TicketNumber}</span>. Up to 5 files, 15 MB each.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div
              className="flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-muted-foreground/30 bg-muted/20 px-6 py-8 cursor-pointer hover:border-primary/50 hover:bg-muted/40 transition-colors"
              onClick={() => attachmentFileInputRef.current?.click()}
            >
              <Paperclip className="h-8 w-8 text-muted-foreground/50" />
              <div className="text-center">
                <p className="text-sm font-medium">Click to browse files</p>
                <p className="text-xs text-muted-foreground mt-1">Images, PDFs, documents - max 15 MB each</p>
              </div>
              <input
                ref={attachmentFileInputRef}
                type="file"
                multiple
                className="hidden"
                accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).slice(0, 5);
                  setAttachmentFiles(picked);
                }}
              />
            </div>
            {attachmentFiles.length > 0 && (
              <ul className="space-y-1.5">
                {attachmentFiles.map((f, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate font-medium">{f.name}</span>
                    </div>
                    <span className="shrink-0 text-muted-foreground">{(f.size / 1024).toFixed(0)} KB</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" className="cursor-pointer" onClick={() => setAddAttachmentOpen(false)} disabled={isUploadingAttachment}>
              Cancel
            </Button>
            <Button
              disabled={attachmentFiles.length === 0 || isUploadingAttachment}
              className="cursor-pointer"
              onClick={async () => {
                if (!ticketId || attachmentFiles.length === 0) return;
                setIsUploadingAttachment(true);
                try {
                  const fd = new FormData();
                  attachmentFiles.forEach((f) => fd.append("files", f));
                  const res = await fetch(`/api/tickets/${ticketId}/attachments`, { method: "POST", credentials: "include", body: fd });
                  if (!res.ok) {
                    const msg = await res.text();
                    throw new Error(msg || res.statusText);
                  }
                  toast({ title: "Attachments uploaded", description: `${attachmentFiles.length} file${attachmentFiles.length > 1 ? "s" : ""} added successfully.` });
                  setAddAttachmentOpen(false);
                  setAttachmentFiles([]);
                  if (attachmentFileInputRef.current) attachmentFileInputRef.current.value = "";
                  await refetchAttachments();
                } catch (e) {
                  toast({ title: "Upload failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
                } finally {
                  setIsUploadingAttachment(false);
                }
              }}
            >
              {isUploadingAttachment
                ? <><Loader2 className="h-4 w-4 animate-spin mr-1" />Uploading...</>
                : `Upload ${attachmentFiles.length > 0 ? attachmentFiles.length + " " : ""}file${attachmentFiles.length !== 1 ? "s" : ""}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* â”€â”€ Update Status dialog (mirrors the full dialog from the Tickets list) â”€â”€ */}
      <Dialog
        open={statusOpen}
        onOpenChange={(o) => {
          if (!o) {
            setStatusOpen(false);
            setStatusCloseNote("");
            setStatusClosureFiles([]);
            if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
            setStatusWriteOffApproverIds([]);
            setStatusWriteOffRequestNote("");
            setStatusWriteOffFiles([]);
            if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = "";
          }
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base">Update ticket status</DialogTitle>
            <DialogDescription className="text-xs text-left">
              {ticket ? (
                <>
                  Set lifecycle status for{" "}
                  <span className="font-medium text-foreground">{ticket.TicketNumber}</span>. Automation detail
                  is unchanged unless you edit it elsewhere.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="td-status-select" className="text-xs">Status</Label>
            <select
              id="td-status-select"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-xs shadow-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              value={statusChoice}
              onChange={(e) => {
                const v = e.target.value as TicketLifecycleStatus;
                setStatusChoice(v);
                if (v !== "COMPLETED") { setStatusCloseNote(""); setStatusClosureFiles([]); setClosureError(""); if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = ""; }
                if (v !== "WRITE_OFF") { setStatusWriteOffApproverIds([]); setStatusWriteOffRequestNote(""); setStatusWriteOffFiles([]); setWriteOffError(""); if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = ""; }
              }}
              disabled={updateStatusMutation.isPending}
            >
              {TICKET_LIFECYCLE_STATUSES.map((s) => (
                <option key={s} value={s}>{lifecycleStatusDisplayLabel(s)}</option>
              ))}
            </select>

            {/* WRITE_OFF: approvers + request note + files */}
            {statusChoice === "WRITE_OFF" ? (
              <div className="grid gap-2 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">Approving administrators</Label>
                </div>
                {isWriteOffApproversError ? (
                  <p className="text-[11px] text-destructive">Could not load approvers. Refresh and try again.</p>
                ) : null}
                {!isWriteOffApproversError && writeOffApprovers.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    No active users with admin position (PositionId 3). Assign that position in user management if the list should not be empty.
                  </p>
                ) : null}
                {writeOffApprovers.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 rounded-md border border-input bg-muted/15 px-2.5 py-2">
                      <Checkbox
                        id="td-writeoff-select-all"
                        checked={writeOffApprovers.length > 0 && statusWriteOffApproverIds.length === writeOffApprovers.length}
                        disabled={updateStatusMutation.isPending}
                        onCheckedChange={(c) => {
                          if (c === true) setStatusWriteOffApproverIds(writeOffApprovers.map((a) => a.id));
                          else setStatusWriteOffApproverIds([]);
                        }}
                      />
                      <Label htmlFor="td-writeoff-select-all" className="text-xs font-normal cursor-pointer">Select all</Label>
                    </div>
                    <div className="max-h-[200px] overflow-y-auto rounded-md border border-input p-2 space-y-2">
                      {writeOffApprovers.map((a) => {
                        const cid = `td-writeoff-appr-${a.id}`;
                        return (
                          <div key={a.id} className="flex items-start gap-2">
                            <Checkbox
                              id={cid}
                              checked={statusWriteOffApproverIds.includes(a.id)}
                              disabled={updateStatusMutation.isPending}
                              onCheckedChange={(ck) => {
                                if (ck === true) setStatusWriteOffApproverIds((prev) => prev.includes(a.id) ? prev : [...prev, a.id].sort((x, y) => x - y));
                                else setStatusWriteOffApproverIds((prev) => prev.filter((id) => id !== a.id));
                              }}
                            />
                            <Label htmlFor={cid} className="text-xs font-normal leading-snug cursor-pointer flex-1">
                              <span className="text-foreground">{a.name}</span>
                              {a.userName ? <span className="text-muted-foreground"> ({a.userName})</span> : null}
                            </Label>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Any selected administrator can approve the write-off and close the ticket from ticket details.
                </p>
                <div className="grid gap-2 pt-1">
                  <Label htmlFor="td-writeoff-note" className="text-xs">Request note <span className="text-muted-foreground font-normal">(required if no document)</span></Label>
                  <Textarea
                    id="td-writeoff-note"
                    value={statusWriteOffRequestNote}
                    onChange={(e) => { setStatusWriteOffRequestNote(e.target.value); if (e.target.value.trim()) setWriteOffError(""); }}
                    placeholder="Context for approvers (shown on ticket details and timeline)â€¦"
                    rows={3}
                    className="text-sm resize-y min-h-[72px]"
                    disabled={updateStatusMutation.isPending}
                    maxLength={4000}
                  />
                  <div className="text-[11px] text-muted-foreground tabular-nums text-right">{statusWriteOffRequestNote.length} / 4000</div>
                </div>
                <div className="grid gap-2 pt-1">
                  <Label htmlFor="td-writeoff-files" className="text-xs">Supporting documents <span className="text-muted-foreground font-normal">(required if no note)</span></Label>
                  <Input
                    ref={statusWriteOffFileInputRef}
                    id="td-writeoff-files"
                    type="file"
                    multiple
                    className="text-xs cursor-pointer h-9 file:mr-2 file:text-xs"
                    disabled={updateStatusMutation.isPending}
                    accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                    onChange={(e) => {
                      const list = Array.from(e.target.files ?? []);
                      const maxBytes = 15 * 1024 * 1024;
                      const next: File[] = [];
                      for (const f of list.slice(0, 5)) {
                        if (f.size > maxBytes) { toast({ title: "File too large", description: `${f.name} exceeds 15 MB and was skipped.`, variant: "destructive" }); continue; }
                        next.push(f);
                      }
                      if (list.length > 5) toast({ title: "Too many files", description: "Only the first 5 files are kept.", variant: "destructive" });
                      setStatusWriteOffFiles(next);
                      if (next.length > 0) setWriteOffError("");
                    }}
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">Up to 5 files, 15 MB each. Tagged as write-off request; shown on ticket details after save.</p>
                  {statusWriteOffFiles.length > 0 ? (
                    <ul className="text-[11px] text-foreground space-y-0.5 border rounded-md p-2 bg-muted/20 max-h-24 overflow-y-auto">
                      {statusWriteOffFiles.map((f) => (
                        <li key={`wo-${f.name}-${f.size}-${f.lastModified}`} className="truncate tabular-nums">
                          {f.name} <span className="text-muted-foreground">({Math.round(f.size / 1024)} KB)</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {writeOffError && (
                    <p className="text-[11px] text-red-500">{writeOffError}</p>
                  )}
                </div>
              </div>
            ) : null}

            {/* COMPLETED: closure note + attachments */}
            {statusChoice === "COMPLETED" ? (
              <div className="grid gap-2 pt-2">
                <Label htmlFor="td-closure-note" className="text-xs">Closure note <span className="text-muted-foreground font-normal">(required if no attachment)</span></Label>
                <Textarea
                  id="td-closure-note"
                  value={statusCloseNote}
                  onChange={(e) => { setStatusCloseNote(e.target.value); if (e.target.value.trim()) setClosureError(""); }}
                  placeholder="Reason or summary for closing this ticketâ€¦"
                  rows={4}
                  className="text-sm resize-y min-h-[88px]"
                  disabled={updateStatusMutation.isPending}
                  maxLength={4000}
                />
                <div className="text-[11px] text-muted-foreground tabular-nums text-right">{statusCloseNote.length} / 4000</div>
                <div className="grid gap-2 pt-1">
                  <Label htmlFor="td-closure-files" className="text-xs">Attachments (optional)</Label>
                  <Input
                    ref={statusClosureFileInputRef}
                    id="td-closure-files"
                    type="file"
                    multiple
                    className="text-xs cursor-pointer h-9 file:mr-2 file:text-xs"
                    disabled={updateStatusMutation.isPending}
                    accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                    onChange={(e) => {
                      const list = Array.from(e.target.files ?? []);
                      const maxBytes = 15 * 1024 * 1024;
                      const next: File[] = [];
                      for (const f of list.slice(0, 5)) {
                        if (f.size > maxBytes) { toast({ title: "File too large", description: `${f.name} exceeds 15 MB and was skipped.`, variant: "destructive" }); continue; }
                        next.push(f);
                      }
                      if (list.length > 5) toast({ title: "Too many files", description: "Only the first 5 files are kept.", variant: "destructive" });
                      setStatusClosureFiles(next);
                      if (next.length > 0) setClosureError("");
                    }}
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">Up to 5 files, 15 MB each. Shown on ticket details after save.</p>
                  {statusClosureFiles.length > 0 ? (
                    <ul className="text-[11px] text-foreground space-y-1 border rounded-md p-2 bg-muted/20 max-h-32 overflow-y-auto">
                      {statusClosureFiles.map((f, i) => (
                        <li key={`${f.name}-${f.size}-${f.lastModified}`} className="flex items-center justify-between gap-2">
                          <span className="truncate tabular-nums">
                            {f.name} <span className="text-muted-foreground">({Math.round(f.size / 1024)} KB)</span>
                          </span>
                          <button
                            type="button"
                            className="shrink-0 rounded-full p-0.5 hover:bg-destructive/20 cursor-pointer"
                            onClick={() => setStatusClosureFiles((prev) => prev.filter((_, idx) => idx !== i))}
                            aria-label={`Remove ${f.name}`}
                          >
                            <X className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                {closureError && (
                  <p className="text-[11px] text-red-500">{closureError}</p>
                )}
              </div>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              className="text-xs cursor-pointer"
              disabled={updateStatusMutation.isPending}
              onClick={() => setStatusOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="text-xs cursor-pointer"
              disabled={
                updateStatusMutation.isPending ||
                (statusChoice === "WRITE_OFF" &&
                  (statusWriteOffApproverIds.length === 0 ||
                    !statusWriteOffApproverIds.every((id) => writeOffApprovers.some((a) => a.id === id))))
              }
              onClick={() => {
                if (statusChoice === "WRITE_OFF") {
                  if (!statusWriteOffRequestNote.trim() && statusWriteOffFiles.length === 0) {
                    setWriteOffError("Please enter a request note or attach at least one supporting document.");
                    return;
                  }
                  setWriteOffError("");
                }
                if (statusChoice === "COMPLETED") {
                  if (!statusCloseNote.trim() && statusClosureFiles.length === 0) {
                    setClosureError("Please enter a closure note or attach at least one file.");
                    return;
                  }
                  setClosureError("");
                }
                updateStatusMutation.mutate({
                  status: statusChoice,
                  ...(statusChoice === "COMPLETED" ? { closureNote: statusCloseNote, closureFiles: statusClosureFiles } : {}),
                  ...(statusChoice === "WRITE_OFF" && statusWriteOffApproverIds.length > 0
                    ? { writeOffApproverUserIds: statusWriteOffApproverIds, writeOffRequestNote: statusWriteOffRequestNote, writeOffFiles: statusWriteOffFiles }
                    : {}),
                });
              }}
            >
              {updateStatusMutation.isPending ? "Savingâ€¦" : "Save status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

