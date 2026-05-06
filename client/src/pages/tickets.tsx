import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { ChevronLeft, ChevronRight, Copy, Eye, ListChecks, MessageSquare, MoreHorizontal, RefreshCw } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import {
  TICKET_LIFECYCLE_STATUSES,
  TICKET_STATUS_MEANINGS,
  type TicketLifecycleStatus,
  lifecycleStatusDisplayLabel,
  normalizeLegacyTicketStatus,
} from "@shared/systemTicketStatus";
import { getWriteOffClosedOutcome } from "@shared/writeOffOutcome";
import { cn } from "@/lib/utils";

type SystemTicketStatus = TicketLifecycleStatus;
type SystemTicketAutomationStatus = string;

type TicketAssignee = {
  id: number;
  name: string;
  userName: string | null;
  email: string | null;
};

type TicketRow = {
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
  assignedUsers?: TicketAssignee[];
  assignedTo?: TicketAssignee | null;
  createdBy?: TicketAssignee | null;
};

type TicketsResponse = { data: TicketRow[] };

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

function userCanUpdateTicketStatus(user: { positionId?: unknown; role?: unknown } | null | undefined): boolean {
  if (!user) return false;
  const pid = Number(user.positionId);
  const role = typeof user.role === "string" ? user.role : "";
  return pid === 5 || pid === 3 || role === "Admin";
}

/** Dropdown display only; API still uses underscores (e.g. WAITING_FOR_USER). */
function statusSelectLabel(statusKey: string): string {
  return lifecycleStatusDisplayLabel(statusKey);
}

function readClosureNoteFromMetadata(meta: unknown): string {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return "";
  const o = meta as Record<string, unknown>;
  return typeof o.closureNote === "string" ? o.closureNote : "";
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
      // Step names (activity types) show as neutral badges.
      return "secondary";
  }
}

export default function TicketsPage() {
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const { user: authUser } = useAuth();
  const canUpdateStatus = userCanUpdateTicketStatus(authUser ?? null);
  const PAGE_SIZE = 20;
  const [statusFilter, setStatusFilter] = useState<SystemTicketStatus | "ALL">("ALL");
  const [page, setPage] = useState(1);
  const lastErrorRef = useRef<string | null>(null);
  const [noteTicket, setNoteTicket] = useState<TicketRow | null>(null);
  const [noteText, setNoteText] = useState("");
  const [statusTicket, setStatusTicket] = useState<TicketRow | null>(null);
  const [statusChoice, setStatusChoice] = useState<SystemTicketStatus>("CREATED");
  const [statusCloseNote, setStatusCloseNote] = useState("");
  const [statusClosureFiles, setStatusClosureFiles] = useState<File[]>([]);
  const statusClosureFileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusWriteOffApproverIds, setStatusWriteOffApproverIds] = useState<number[]>([]);
  const [statusWriteOffRequestNote, setStatusWriteOffRequestNote] = useState("");
  const [statusWriteOffFiles, setStatusWriteOffFiles] = useState<File[]>([]);
  const statusWriteOffFileInputRef = useRef<HTMLInputElement | null>(null);

  type WriteOffApproverRow = { id: number; name: string; userName: string | null };
  const { data: writeOffApproversPayload, isError: isWriteOffApproversError } = useQuery<{ data: WriteOffApproverRow[] }>({
    queryKey: ["/api/tickets/writeoff-approvers"],
    enabled: statusTicket !== null && statusChoice === "WRITE_OFF" && canUpdateStatus,
    queryFn: async () => {
      const res = await fetch("/api/tickets/writeoff-approvers", { credentials: "include" });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        throw new Error(raw.slice(0, 400));
      }
      return (await res.json()) as { data: WriteOffApproverRow[] };
    },
  });
  const writeOffApprovers = writeOffApproversPayload?.data ?? [];

  const addMessageMutation = useMutation({
    mutationFn: async ({ ticketId, text }: { ticketId: number; text: string }) => {
      const res = await fetch(`/api/tickets/messages`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketId, text }),
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 500);
        try {
          const parsed = JSON.parse(raw) as { message?: unknown };
          if (typeof parsed.message === "string") msg = parsed.message;
        } catch {
          /* keep msg from raw */
        }
        throw new Error(msg);
      }
      return (await res.json()) as unknown;
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["/api/tickets"] });
      void queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}/history`] });
      void queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}`] });
      toast({
        title: "Comment saved",
        description: "Your comment was saved. Ticket status was not changed.",
      });
      setNoteTicket(null);
      setNoteText("");
    },
    onError: (err: Error) => {
      toast({
        title: "Could not save comment",
        description: err.message.slice(0, 400),
        variant: "destructive",
      });
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async ({
      ticketId,
      status,
      closureNote,
      closureFiles,
      writeOffApproverUserIds,
      writeOffRequestNote,
      writeOffFiles,
    }: {
      ticketId: number;
      status: SystemTicketStatus;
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
          ...(status === "WRITE_OFF" && writeOffApproverUserIds !== undefined && writeOffApproverUserIds.length > 0
            ? {
                writeOffApproverUserIds,
                ...(typeof writeOffRequestNote === "string" && writeOffRequestNote.trim()
                  ? { writeOffRequestNote: writeOffRequestNote.trim() }
                  : {}),
              }
            : {}),
        }),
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
      const ticketPayload = (await res.json()) as Record<string, unknown>;
      let uploadWarning: string | undefined;
      const filesToUpload =
        status === "COMPLETED" && closureFiles?.length
          ? { files: closureFiles, sourceStep: undefined as string | undefined }
          : status === "WRITE_OFF" && writeOffFiles?.length
            ? { files: writeOffFiles, sourceStep: "WRITE_OFF_REQUEST" as const }
            : null;
      if (filesToUpload) {
        const fd = new FormData();
        if (filesToUpload.sourceStep) fd.append("sourceStep", filesToUpload.sourceStep);
        filesToUpload.files.forEach((f) => fd.append("files", f));
        const up = await fetch(`/api/tickets/${ticketId}/attachments`, {
          method: "POST",
          credentials: "include",
          body: fd,
        });
        if (!up.ok) {
          const raw = (await up.text()) || up.statusText;
          let msg = raw.slice(0, 500);
          try {
            const parsed = JSON.parse(raw) as { message?: unknown };
            if (typeof parsed.message === "string") msg = parsed.message;
          } catch {
            /* keep */
          }
          uploadWarning = msg;
        }
      }
      return { ticketPayload, uploadWarning };
    },
    onSuccess: async (data, vars) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/tickets"] });
      await queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}/history`] });
      await queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}`] });
      await queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}/attachments`] });
      await queryClient.refetchQueries({ queryKey: ["/api/tickets"] });
      if (data.uploadWarning) {
        toast({
          title: "Status updated — upload issue",
          description: `Status was saved, but attachments did not upload: ${data.uploadWarning.slice(0, 350)}`,
          variant: "destructive",
        });
      } else {
        toast({
          title: "Status updated",
          description: `Ticket status set to ${lifecycleStatusDisplayLabel(vars.status)}.`,
        });
      }
      setStatusTicket(null);
      setStatusCloseNote("");
      setStatusClosureFiles([]);
      if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
      setStatusWriteOffApproverIds([]);
      setStatusWriteOffRequestNote("");
      setStatusWriteOffFiles([]);
      if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = "";
    },
    onError: (err: Error) => {
      toast({
        title: "Could not update status",
        description: err.message.slice(0, 400),
        variant: "destructive",
      });
    },
  });

  function openStatusDialog(t: TicketRow) {
    setStatusTicket(t);
    setStatusChoice(normalizeLegacyTicketStatus(t.status));
    setStatusCloseNote(readClosureNoteFromMetadata(t.metadata));
    setStatusClosureFiles([]);
    if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
    setStatusWriteOffApproverIds([]);
    setStatusWriteOffRequestNote("");
    setStatusWriteOffFiles([]);
    if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = "";
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast({ title: "Copied", description: `${label} copied to clipboard.` });
    } catch {
      toast({ title: "Copy failed", description: "Could not access the clipboard.", variant: "destructive" });
    }
  }

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery<TicketsResponse>({
    queryKey: ["/api/tickets"],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await fetch("/api/tickets?limit=200", { credentials: "include" });
      if (!res.ok) {
        const text = (await res.text()) || res.statusText;
        try {
          const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
          const msg =
            typeof parsed.error === "string"
              ? parsed.error
              : typeof parsed.message === "string"
                ? parsed.message
                : text;
          throw new Error(msg || `Request failed (${res.status})`);
        } catch {
          throw new Error(text || `Request failed (${res.status})`);
        }
      }
      return (await res.json()) as TicketsResponse;
    },
  });

  // Surface API failures (404/500/etc) instead of silently showing an empty table.
  useEffect(() => {
    if (!isError) return;
    const msg = error instanceof Error ? error.message : String(error);
    if (lastErrorRef.current === msg) return;
    lastErrorRef.current = msg;
    toast({
      title: "Failed to load tickets",
      description: msg.slice(0, 300),
      variant: "destructive",
    });
  }, [isError, error]);

  const rows = data?.data ?? [];

  const filtered = useMemo(() => {
    if (statusFilter === "ALL") return rows;
    return rows.filter((r) => normalizeLegacyTicketStatus(r.status) === statusFilter);
  }, [rows, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [statusFilter]);

  function openNoteDialog(t: TicketRow) {
    setNoteTicket(t);
    setNoteText("");
  }

  return (
    <div className="space-y-6">
      <Dialog
        open={noteTicket !== null}
        onOpenChange={(open) => {
          if (!open) {
            setNoteTicket(null);
            setNoteText("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">Add ticket comment</DialogTitle>
            <DialogDescription className="text-xs text-left">
              {noteTicket ? (
                <>
                  Saved to the timeline for{" "}
                  <span className="font-medium text-foreground">{noteTicket.ticketNumber}</span>. This does not change
                  ticket status — use Update status from the row menu if needed.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="ticket-manager-comment" className="text-xs">
              Comment
            </Label>
            <Textarea
              id="ticket-manager-comment"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Enter your comment or next step…"
              rows={5}
              className="text-sm resize-y min-h-[100px]"
              disabled={addMessageMutation.isPending}
              maxLength={8000}
            />
            <div className="text-[11px] text-muted-foreground tabular-nums text-right">
              {noteText.length} / 8000
            </div>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              className="text-xs"
              disabled={addMessageMutation.isPending}
              onClick={() => {
                setNoteTicket(null);
                setNoteText("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="text-xs"
              disabled={!noteText.trim() || addMessageMutation.isPending || !noteTicket}
              onClick={() => {
                if (!noteTicket) return;
                addMessageMutation.mutate({ ticketId: noteTicket.id, text: noteText.trim() });
              }}
            >
              {addMessageMutation.isPending ? "Saving…" : "Save comment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={statusTicket !== null}
        onOpenChange={(open) => {
          if (!open) {
            setStatusTicket(null);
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
              {statusTicket ? (
                <>
                  Set lifecycle status for{" "}
                  <span className="font-medium text-foreground">{statusTicket.ticketNumber}</span>. Automation detail
                  is unchanged unless you edit it elsewhere.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="ticket-status-update" className="text-xs">
              Status
            </Label>
            <select
              id="ticket-status-update"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-xs shadow-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              value={statusChoice}
              onChange={(e) => {
                const v = e.target.value as SystemTicketStatus;
                setStatusChoice(v);
                if (v !== "COMPLETED") {
                  setStatusCloseNote("");
                  setStatusClosureFiles([]);
                  if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
                }
                if (v !== "WRITE_OFF") {
                  setStatusWriteOffApproverIds([]);
                  setStatusWriteOffRequestNote("");
                  setStatusWriteOffFiles([]);
                  if (statusWriteOffFileInputRef.current) statusWriteOffFileInputRef.current.value = "";
                }
              }}
              disabled={updateStatusMutation.isPending}
            >
              {TICKET_LIFECYCLE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusSelectLabel(s)}
                </option>
              ))}
            </select>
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
                    No active users with admin position (PositionId 3). Assign that position in user management if the
                    list should not be empty.
                  </p>
                ) : null}
                {writeOffApprovers.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 rounded-md border border-input bg-muted/15 px-2.5 py-2">
                      <Checkbox
                        id="ticket-writeoff-select-all"
                        checked={
                          writeOffApprovers.length > 0 &&
                          statusWriteOffApproverIds.length === writeOffApprovers.length
                        }
                        disabled={updateStatusMutation.isPending}
                        onCheckedChange={(c) => {
                          if (c === true) setStatusWriteOffApproverIds(writeOffApprovers.map((a) => a.id));
                          else setStatusWriteOffApproverIds([]);
                        }}
                      />
                      <Label htmlFor="ticket-writeoff-select-all" className="text-xs font-normal cursor-pointer">
                        Select all
                      </Label>
                    </div>
                    <div className="max-h-[200px] overflow-y-auto rounded-md border border-input p-2 space-y-2">
                      {writeOffApprovers.map((a) => {
                        const cid = `ticket-writeoff-appr-${a.id}`;
                        return (
                          <div key={a.id} className="flex items-start gap-2">
                            <Checkbox
                              id={cid}
                              checked={statusWriteOffApproverIds.includes(a.id)}
                              disabled={updateStatusMutation.isPending}
                              onCheckedChange={(ck) => {
                                if (ck === true) {
                                  setStatusWriteOffApproverIds((prev) =>
                                    prev.includes(a.id) ? prev : [...prev, a.id].sort((x, y) => x - y),
                                  );
                                } else {
                                  setStatusWriteOffApproverIds((prev) => prev.filter((id) => id !== a.id));
                                }
                              }}
                            />
                            <Label htmlFor={cid} className="text-xs font-normal leading-snug cursor-pointer flex-1">
                              <span className="text-foreground">{a.name}</span>
                              {a.userName ? (
                                <span className="text-muted-foreground"> ({a.userName})</span>
                              ) : null}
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
                  <Label htmlFor="ticket-status-writeoff-note" className="text-xs">
                    Request note (optional)
                  </Label>
                  <Textarea
                    id="ticket-status-writeoff-note"
                    value={statusWriteOffRequestNote}
                    onChange={(e) => setStatusWriteOffRequestNote(e.target.value)}
                    placeholder="Context for approvers (shown on ticket details and timeline)…"
                    rows={3}
                    className="text-sm resize-y min-h-[72px]"
                    disabled={updateStatusMutation.isPending}
                    maxLength={4000}
                  />
                  <div className="text-[11px] text-muted-foreground tabular-nums text-right">
                    {statusWriteOffRequestNote.length} / 4000
                  </div>
                </div>
                <div className="grid gap-2 pt-1">
                  <Label htmlFor="ticket-status-writeoff-files" className="text-xs">
                    Supporting documents (optional)
                  </Label>
                  <Input
                    ref={statusWriteOffFileInputRef}
                    id="ticket-status-writeoff-files"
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
                        if (f.size > maxBytes) {
                          toast({
                            title: "File too large",
                            description: `${f.name} exceeds 15 MB and was skipped.`,
                            variant: "destructive",
                          });
                          continue;
                        }
                        next.push(f);
                      }
                      if (list.length > 5) {
                        toast({
                          title: "Too many files",
                          description: "Only the first 5 files are kept.",
                          variant: "destructive",
                        });
                      }
                      setStatusWriteOffFiles(next);
                    }}
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Up to 5 files, 15 MB each. Tagged as write-off request; shown on ticket details after save.
                  </p>
                  {statusWriteOffFiles.length > 0 ? (
                    <ul className="text-[11px] text-foreground space-y-0.5 border rounded-md p-2 bg-muted/20 max-h-24 overflow-y-auto">
                      {statusWriteOffFiles.map((f) => (
                        <li key={`wo-${f.name}-${f.size}-${f.lastModified}`} className="truncate tabular-nums">
                          {f.name}{" "}
                          <span className="text-muted-foreground">({Math.round(f.size / 1024)} KB)</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : null}
            {statusChoice === "COMPLETED" ? (
              <div className="grid gap-2 pt-2">
                <Label htmlFor="ticket-status-closure-note" className="text-xs">
                  Closure note
                </Label>
                <Textarea
                  id="ticket-status-closure-note"
                  value={statusCloseNote}
                  onChange={(e) => setStatusCloseNote(e.target.value)}
                  placeholder="Reason or summary for closing this ticket…"
                  rows={4}
                  className="text-sm resize-y min-h-[88px]"
                  disabled={updateStatusMutation.isPending}
                  maxLength={4000}
                />
                <div className="text-[11px] text-muted-foreground tabular-nums text-right">
                  {statusCloseNote.length} / 4000
                </div>
                <div className="grid gap-2 pt-1">
                  <Label htmlFor="ticket-status-closure-files" className="text-xs">
                    Attachments (optional)
                  </Label>
                  <Input
                    ref={statusClosureFileInputRef}
                    id="ticket-status-closure-files"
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
                        if (f.size > maxBytes) {
                          toast({
                            title: "File too large",
                            description: `${f.name} exceeds 15 MB and was skipped.`,
                            variant: "destructive",
                          });
                          continue;
                        }
                        next.push(f);
                      }
                      if (list.length > 5) {
                        toast({
                          title: "Too many files",
                          description: "Only the first 5 files are kept.",
                          variant: "destructive",
                        });
                      }
                      setStatusClosureFiles(next);
                    }}
                  />
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Up to 5 files, 15 MB each. Shown on ticket details after save.
                  </p>
                  {statusClosureFiles.length > 0 ? (
                    <ul className="text-[11px] text-foreground space-y-0.5 border rounded-md p-2 bg-muted/20 max-h-24 overflow-y-auto">
                      {statusClosureFiles.map((f) => (
                        <li key={`${f.name}-${f.size}-${f.lastModified}`} className="truncate tabular-nums">
                          {f.name}{" "}
                          <span className="text-muted-foreground">({Math.round(f.size / 1024)} KB)</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              className="text-xs"
              disabled={updateStatusMutation.isPending}
              onClick={() => setStatusTicket(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="text-xs"
              disabled={
                !statusTicket ||
                updateStatusMutation.isPending ||
                (statusChoice === "WRITE_OFF" &&
                  (statusWriteOffApproverIds.length === 0 ||
                    !statusWriteOffApproverIds.every((id) => writeOffApprovers.some((a) => a.id === id))))
              }
              onClick={() => {
                if (!statusTicket) return;
                const tid = Number(statusTicket.id);
                if (!Number.isFinite(tid) || tid < 1) return;
                if (statusChoice === "WRITE_OFF") {
                  if (statusWriteOffApproverIds.length === 0) return;
                }
                updateStatusMutation.mutate({
                  ticketId: tid,
                  status: statusChoice,
                  ...(statusChoice === "COMPLETED"
                    ? { closureNote: statusCloseNote, closureFiles: statusClosureFiles }
                    : {}),
                  ...(statusChoice === "WRITE_OFF" && statusWriteOffApproverIds.length > 0
                    ? {
                        writeOffApproverUserIds: statusWriteOffApproverIds,
                        writeOffRequestNote: statusWriteOffRequestNote,
                        writeOffFiles: statusWriteOffFiles,
                      }
                    : {}),
                });
              }}
            >
              {updateStatusMutation.isPending ? "Saving…" : "Save status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-heading font-semibold tracking-tight">System Tickets</h1>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
            Track automation runs and their current state.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as any)}>
            <SelectTrigger className="w-[200px] text-xs h-9">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All statuses</SelectItem>
              {TICKET_LIFECYCLE_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {statusSelectLabel(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => refetch()} disabled={isFetching} className="text-xs h-9">
            <RefreshCw className={isFetching ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />
            Refresh
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle className="text-sm font-semibold">Tickets</CardTitle>
          <div className="text-xs text-muted-foreground tabular-nums">
            {isLoading ? "Loading…" : `${filtered.length} total`}
          </div>
        </CardHeader>
        <CardContent>
          {isError && (
            <div className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
              <div className="font-medium text-destructive">Couldn’t load tickets</div>
              <div className="text-muted-foreground mt-1 break-words">
                {(error instanceof Error ? error.message : String(error)).slice(0, 800)}
              </div>
              <div className="mt-3">
                <Button variant="outline" onClick={() => refetch()} disabled={isFetching} className="text-sm">
                  <RefreshCw className={isFetching ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />
                  Retry
                </Button>
              </div>
            </div>
          )}
          <div className="rounded-md border bg-card overflow-x-auto overflow-y-visible">
            <Table className="min-w-[920px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[320px] text-xs font-medium text-muted-foreground">Ticket</TableHead>
                  <TableHead className="w-[160px] text-xs font-medium text-muted-foreground">Process</TableHead>
                  <TableHead className="w-[140px] text-xs font-medium text-muted-foreground">Status</TableHead>
                  <TableHead className="w-[200px] text-xs font-medium text-muted-foreground">Automation</TableHead>
                  <TableHead className="min-w-[160px] max-w-[220px] text-xs font-medium text-muted-foreground">
                    Assignees
                  </TableHead>
                  <TableHead className="min-w-[170px] w-[170px] whitespace-nowrap text-xs font-medium text-muted-foreground">
                    Created
                  </TableHead>
                  <TableHead className="min-w-[170px] w-[170px] whitespace-nowrap text-xs font-medium text-muted-foreground">
                    Updated
                  </TableHead>
                  <TableHead className="sticky right-0 z-[45] w-[52px] min-w-[52px] border-l border-border bg-card py-3 pl-1.5 text-right text-xs font-medium text-muted-foreground pr-2 shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.06)] dark:shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.25)]">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginated.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-10 text-muted-foreground">
                      No tickets found.
                    </TableCell>
                  </TableRow>
                ) : (
                  paginated.map((t, rowIdx) => (
                    <TableRow key={t.id} className="group border-b border-border/60 hover:bg-muted/40">
                      <TableCell className="py-3 align-top">
                        <div className="flex flex-col gap-1">
                          <Link href={`/tickets/${t.id}`}>
                            <a className="text-xs font-semibold leading-none hover:underline underline-offset-4">
                              {t.ticketNumber}
                            </a>
                          </Link>
                          {(t.patientId || t.claimId) && (
                            <div className="text-xs text-muted-foreground leading-snug space-y-0.5">
                              {t.patientId ? <div>{`Patient Id - ${t.patientId}`}</div> : null}
                              {t.claimId ? <div>{`Claim Id - ${t.claimId}`}</div> : null}
                            </div>
                          )}
                          {(() => {
                            const wo = getWriteOffClosedOutcome(t.metadata, t.status);
                            if (!wo) return null;
                            return (
                              <span
                                className={cn(
                                  "text-xs font-semibold leading-snug",
                                  wo === "rejected" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
                                )}
                              >
                                Write-off {wo === "approved" ? "approved" : "rejected"}
                              </span>
                            );
                          })()}
                          {t.errorMessage && (
                            <span className="text-xs text-destructive line-clamp-2">
                              {t.errorMessage}
                            </span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="py-3 align-top">
                        <span className="inline-flex rounded-md border bg-muted/30 px-2 py-1 text-[11px] font-medium text-foreground">
                          {t.processType}
                        </span>
                      </TableCell>
                      <TableCell className="py-3 align-top">
                        {(() => {
                          const norm = normalizeLegacyTicketStatus(t.status);
                          const wo = getWriteOffClosedOutcome(t.metadata, t.status);
                          const baseLabel = statusSelectLabel(norm);
                          const label = wo ? `${baseLabel} · ${wo === "approved" ? "Approved" : "Rejected"}` : baseLabel;
                          const variant =
                            wo === "rejected"
                              ? ("destructive" as const)
                              : wo === "approved"
                                ? ("outline" as const)
                                : statusBadgeVariant(t.status);
                          return (
                            <Badge
                              variant={variant}
                              className={cn(
                                "text-[11px] px-2 py-0.5",
                                wo === "approved" &&
                                  "border-emerald-600/80 bg-emerald-600/10 text-emerald-900 dark:text-emerald-100",
                              )}
                              title={TICKET_STATUS_MEANINGS[norm]}
                            >
                              {label}
                            </Badge>
                          );
                        })()}
                      </TableCell>
                      <TableCell className="py-3 align-top">
                        <Badge variant={automationBadgeVariant(t.automationStatus)} className="text-[11px] px-2 py-0.5">
                          {t.automationStatus}
                        </Badge>
                      </TableCell>
                      <TableCell className="py-3 align-top max-w-[220px]">
                        {t.assignedUsers && t.assignedUsers.length > 0 ? (
                          <ul className="text-xs text-muted-foreground space-y-0.5">
                            {t.assignedUsers.map((u) => (
                              <li key={u.id} className="leading-snug truncate" title={u.name}>
                                {u.name}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-xs text-amber-700 dark:text-amber-500/90">None yet</span>
                        )}
                      </TableCell>
                      <TableCell className="min-w-[170px] w-[170px] max-w-[170px] py-3 align-top text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        <span className="block truncate" title={new Date(t.createdAt).toLocaleString()}>
                          {new Date(t.createdAt).toLocaleString()}
                        </span>
                      </TableCell>
                      <TableCell className="min-w-[170px] w-[170px] max-w-[170px] py-3 align-top text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                        <span className="block truncate" title={new Date(t.updatedAt).toLocaleString()}>
                          {new Date(t.updatedAt).toLocaleString()}
                        </span>
                      </TableCell>
                      <TableCell
                        className="sticky right-0 w-[52px] min-w-[52px] border-l border-border bg-card py-3 pl-1 align-middle text-right pr-1.5 shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.06)] dark:shadow-[-8px_0_12px_-8px_rgba(0,0,0,0.25)] transition-colors group-hover:bg-muted/50 supports-[backdrop-filter]:backdrop-blur-sm"
                        style={{ zIndex: 20 + (paginated.length - rowIdx) }}
                      >
                        <div className="flex justify-end items-center min-h-[2.25rem]">
                          <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="h-8 w-8 shrink-0 rounded-md border-border/70 bg-card text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground hover:border-border focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0 focus-visible:ring-offset-background data-[state=open]:bg-muted data-[state=open]:text-foreground data-[state=open]:border-border"
                                aria-label={`Actions for ticket ${t.ticketNumber}`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                <MoreHorizontal className="h-4 w-4 opacity-80 group-hover:opacity-100" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              side="left"
                              align="end"
                              sideOffset={6}
                              alignOffset={0}
                              collisionPadding={12}
                              className="w-52 z-[200]"
                            >
                              <DropdownMenuLabel className="text-xs font-normal text-muted-foreground truncate">
                                {t.ticketNumber}
                              </DropdownMenuLabel>
                            <DropdownMenuItem
                              className="text-xs cursor-pointer"
                              onClick={() => navigate(`/tickets/${t.id}`)}
                            >
                              <Eye className="mr-2 h-3.5 w-3.5" />
                              View details
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-xs cursor-pointer"
                              onClick={() => openNoteDialog(t)}
                            >
                              <MessageSquare className="mr-2 h-3.5 w-3.5" />
                              Add comment
                            </DropdownMenuItem>
                            {canUpdateStatus ? (
                              <DropdownMenuItem
                                className="text-xs cursor-pointer"
                                onClick={() => openStatusDialog(t)}
                              >
                                <ListChecks className="mr-2 h-3.5 w-3.5" />
                                Update status
                              </DropdownMenuItem>
                            ) : null}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-xs cursor-pointer"
                                onClick={() => void copyText("Ticket number", t.ticketNumber)}
                              >
                                <Copy className="mr-2 h-3.5 w-3.5" />
                                Copy ticket number
                              </DropdownMenuItem>
                              {t.temporalWorkflowId ? (
                                <DropdownMenuItem
                                  className="text-xs cursor-pointer"
                                  onClick={() => void copyText("Workflow ID", t.temporalWorkflowId!)}
                                >
                                  <Copy className="mr-2 h-3.5 w-3.5" />
                                  Copy workflow ID
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-4 pt-4 flex-wrap">
              <p className="text-xs text-muted-foreground tabular-nums">
                Showing{" "}
                <span className="font-medium text-foreground">
                  {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)}
                </span>{" "}
                of <span className="font-medium text-foreground">{filtered.length}</span>
              </p>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="px-3 text-xs tabular-nums text-muted-foreground">
                  Page {safePage} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

