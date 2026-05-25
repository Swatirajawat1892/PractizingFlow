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
import { AlertTriangle, ChevronLeft, ChevronRight, Copy, Download, Eye, FileCheck2, Filter, ListChecks, MessageSquare, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Tickets, Trash2, X } from "lucide-react";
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
  priority: "High" | "Medium" | "Low";
  createdAt: string;
  updatedAt: string;
  assignedUsers?: TicketAssignee[];
  assignedTo?: TicketAssignee | null;
  createdBy?: TicketAssignee | null;
};

type TicketsResponse = { data: TicketRow[] };

/** Server `SYSTEM_TICKET_SOURCE_BILLING_SUMMARY` — OHID billing summary spin-off tickets. */
const SOURCE_BILLING_AUTOMATION_SUMMARY = "BILLING_AUTOMATION_SUMMARY";

function reporterUserId(row: TicketRow): number | null {
  const joined = row.createdBy?.id;
  if (typeof joined === "number" && Number.isFinite(joined)) return joined;
  const raw = row.createdById;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

/** "System" filter should include workflow automation and billing-summary tickets. */
function matchesTicketSourceFilter(
  row: TicketRow,
  sourceFilter: "ALL" | "MANUAL" | "AUTOMATION",
): boolean {
  if (sourceFilter === "ALL") return true;
  if (sourceFilter === "MANUAL") return row.source === "MANUAL";
  return row.source === "AUTOMATION" || row.source === SOURCE_BILLING_AUTOMATION_SUMMARY;
}

/** Max assignee names shown in the table cell; remainder opens a modal. */
const ASSIGNEES_PREVIEW_LIMIT = 3;

function statusBadgeVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  const s = normalizeLegacyTicketStatus(status);
  switch (s) {
    case "FAILED":
    case "ESCALATED":
      return "destructive";
    case "COMPLETED":
    case "CANCELLED":
      return "outline";
    case "WAITING_FOR_SYSTEM":
      return "default";
    default:
      return "outline";
  }
}

function statusBadgeClassName(status: string): string {
  const s = normalizeLegacyTicketStatus(status);
  switch (s) {
    case "WAITING_FOR_USER":
      return "border-blue-500 bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300";
    case "COMPLETED":
      return "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300";
    case "WRITE_OFF":
      return "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300";
    case "ESCALATED":
      return "border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300";
    case "FAILED":
      return "border-red-500 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300";
    default:
      return "";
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
  const isAdminUser = Number((authUser as { positionId?: unknown } | null)?.positionId) === 3;
  const isManagerUser = Number((authUser as { positionId?: unknown } | null)?.positionId) === 5;
  const PAGE_SIZE = 20;
  const [statusFilter, setStatusFilter] = useState<SystemTicketStatus | "ALL">("WAITING_FOR_USER");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [assigneeFilter, setAssigneeFilter] = useState<string>("ALL");
  const [reporterFilter, setReporterFilter] = useState<string>("ALL");
  const [priorityFilter, setPriorityFilter] = useState<"ALL" | "High" | "Medium" | "Low">("ALL");
  const [myTicketsOnly, setMyTicketsOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<"ALL" | "MANUAL" | "AUTOMATION">("ALL");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const lastErrorRef = useRef<string | null>(null);
  const [noteTicket, setNoteTicket] = useState<TicketRow | null>(null);
  const [noteText, setNoteText] = useState("");
  const [priorityTicket, setPriorityTicket] = useState<TicketRow | null>(null);
  const [priorityChoice, setPriorityChoice] = useState<"High" | "Medium" | "Low">("Medium");
  const [deleteTicket, setDeleteTicket] = useState<TicketRow | null>(null);
  const [assigneesModalTicket, setAssigneesModalTicket] = useState<TicketRow | null>(null);
  const [statusTicket, setStatusTicket] = useState<TicketRow | null>(null);
  const [statusChoice, setStatusChoice] = useState<SystemTicketStatus>("CREATED");
  const [statusCloseNote, setStatusCloseNote] = useState("");
  const [statusClosureFiles, setStatusClosureFiles] = useState<File[]>([]);
  const [closureError, setClosureError] = useState("");
  const statusClosureFileInputRef = useRef<HTMLInputElement | null>(null);
  const [statusWriteOffApproverIds, setStatusWriteOffApproverIds] = useState<number[]>([]);
  const [statusWriteOffRequestNote, setStatusWriteOffRequestNote] = useState("");
  const [statusWriteOffFiles, setStatusWriteOffFiles] = useState<File[]>([]);
  const [writeOffError, setWriteOffError] = useState("");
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

  type UserRow = { id: number; name: string };
  const { data: allUsersPayload } = useQuery<{ data: UserRow[] }>({
    queryKey: ["/api/users/all"],
    enabled: isAdminUser || isManagerUser,
    queryFn: async () => {
      const res = await fetch("/api/users/all", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load users");
      return (await res.json()) as { data: UserRow[] };
    },
  });
  const allUsers = allUsersPayload?.data ?? [];

  const addMessageMutation = useMutation({
    mutationFn: async ({ ticketId, text }: { ticketId: number; text: string }) => {
      const res = await fetch(`/api/tickets/${ticketId}/notes`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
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
        title: "Note saved",
        description: "Your note was saved to ActionNote. Ticket status was not changed.",
      });
      setNoteTicket(null);
      setNoteText("");
    },
    onError: (err: Error) => {
      toast({
        title: "Could not save note",
        description: err.message.slice(0, 400),
        variant: "destructive",
      });
    },
  });

  const deleteTicketMutation = useMutation({
    mutationFn: async (ticketId: number) => {
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        let msg = raw.slice(0, 400);
        try { const p = JSON.parse(raw) as { message?: string }; if (p.message) msg = p.message; } catch { /* keep */ }
        throw new Error(msg);
      }
      return ticketId;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/tickets"] });
      toast({ title: "Ticket deleted" });
      setDeleteTicket(null);
    },
    onError: (err) => {
      toast({ title: "Failed to delete ticket", description: (err as Error).message, variant: "destructive" });
    },
  });

  const updatePriorityMutation = useMutation({
    mutationFn: async ({ ticketId, priority }: { ticketId: number; priority: string }) => {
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
      return (await res.json()) as { ok: boolean; priority: string };
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/tickets"] });
      toast({ title: "Priority updated" });
      setPriorityTicket(null);
    },
    onError: (err) => {
      toast({ title: "Failed to update priority", description: (err as Error).message, variant: "destructive" });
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

  const statusCounts = useMemo(() => {
    const counts = { all: 0, open: 0, closed: 0, writeOff: 0, escalated: 0 };
    const myId = Number((authUser as any)?.id);
    let base = myTicketsOnly && myId
      ? rows.filter((r) => reporterUserId(r) === myId)
      : [...rows];
    // Apply same non-status filters so cards match the visible list
    const q = searchQuery.trim().toLowerCase();
    if (q) base = base.filter((r) =>
      r.ticketNumber.toLowerCase().includes(q) ||
      String(r.patientId ?? "").includes(q) ||
      String(r.claimId ?? "").includes(q),
    );
    if (assigneeFilter !== "ALL") {
      const aid = Number(assigneeFilter);
      base = base.filter((r) => r.assignedUsers?.some((u) => u.id === aid));
    }
    if (priorityFilter !== "ALL") {
      base = base.filter((r) => r.priority === priorityFilter);
    }
    if (sourceFilter !== "ALL") {
      base = base.filter((r) => matchesTicketSourceFilter(r, sourceFilter));
    }
    for (const r of base) {
      const s = normalizeLegacyTicketStatus(r.status);
      counts.all++;
      if (s === "WAITING_FOR_USER") counts.open++;
      else if (s === "COMPLETED") counts.closed++;
      else if (s === "WRITE_OFF") counts.writeOff++;
      else if (s === "ESCALATED") counts.escalated++;
    }
    return counts;
  }, [rows, myTicketsOnly, authUser, searchQuery, assigneeFilter, priorityFilter, sourceFilter]);

  const filtered = useMemo(() => {
    let result = statusFilter === "ALL" ? rows : rows.filter((r) => normalizeLegacyTicketStatus(r.status) === statusFilter);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      result = result.filter((r) =>
        r.ticketNumber.toLowerCase().includes(q) ||
        String(r.patientId ?? "").includes(q) ||
        String(r.claimId ?? "").includes(q),
      );
    }
    if (assigneeFilter !== "ALL") {
      const aid = Number(assigneeFilter);
      result = result.filter((r) => r.assignedUsers?.some((u) => u.id === aid));
    }
    if (reporterFilter !== "ALL") {
      const rid = Number(reporterFilter);
      result = result.filter((r) => reporterUserId(r) === rid);
    }
    if (priorityFilter !== "ALL") {
      result = result.filter((r) => (r.priority || "Medium") === priorityFilter);
    }
    if (myTicketsOnly) {
      const myId = Number((authUser as any)?.id);
      if (myId) result = result.filter((r) => reporterUserId(r) === myId);
    }
    if (sourceFilter !== "ALL") {
      result = result.filter((r) => matchesTicketSourceFilter(r, sourceFilter));
    }
    result = [...result].sort((a, b) => {
      const diff = new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      return sortOrder === "newest" ? diff : -diff;
    });
    return result;
  }, [rows, statusFilter, searchQuery, sortOrder, assigneeFilter, reporterFilter, priorityFilter, myTicketsOnly, sourceFilter, authUser]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const isFiltered =
    statusFilter !== "ALL" ||
    searchQuery.trim() !== "" ||
    assigneeFilter !== "ALL" ||
    reporterFilter !== "ALL" ||
    priorityFilter !== "ALL" ||
    sourceFilter !== "ALL";

  function exportToCsv() {
    const headers = ["Ticket No", "Status", "Patient Id", "Claim Id", "Assignees", "Reporter", "Updated"];
    const escapeCell = (v: unknown) => {
      const s = String(v ?? "").replace(/"/g, '""');
      return `"${s}"`;
    };
    const csvRows = [
      headers.map(escapeCell).join(","),
      ...filtered.map((r) =>
        [
          r.ticketNumber,
          lifecycleStatusDisplayLabel(r.status),
          r.patientId ?? "",
          r.claimId ?? "",
          r.assignedUsers?.map((u) => u.name).join("; ") ?? "",
          r.createdBy?.name ?? "",
          new Date(r.updatedAt).toLocaleString(),
        ]
          .map(escapeCell)
          .join(","),
      ),
    ];
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tickets-export-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  useEffect(() => { setPage(1); }, [statusFilter, searchQuery, sortOrder, assigneeFilter, reporterFilter, priorityFilter]);

  function openNoteDialog(t: TicketRow) {
    setNoteTicket(t);
    setNoteText("");
  }

  return (
    <div className="space-y-6">
      {/* Update Priority Dialog */}
      {/* Delete ticket confirmation */}
      <Dialog open={deleteTicket !== null} onOpenChange={(open) => { if (!open) setDeleteTicket(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete ticket</DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete{" "}
              <span className="font-medium">{deleteTicket?.ticketNumber}</span>?
              This action <span className="font-semibold text-destructive">cannot be undone</span>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="cursor-pointer" onClick={() => setDeleteTicket(null)} disabled={deleteTicketMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="cursor-pointer"
              disabled={deleteTicketMutation.isPending}
              onClick={() => deleteTicket && deleteTicketMutation.mutate(deleteTicket.id)}
            >
              {deleteTicketMutation.isPending ? "Deleting..." : "Delete ticket"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={assigneesModalTicket !== null} onOpenChange={(open) => { if (!open) setAssigneesModalTicket(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Assignees</DialogTitle>
            <DialogDescription className="text-xs">
              {assigneesModalTicket?.ticketNumber ? (
                <span className="font-mono text-foreground">{assigneesModalTicket.ticketNumber}</span>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-[min(60vh,420px)] space-y-2 overflow-y-auto pr-1 text-sm">
            {assigneesModalTicket?.assignedUsers?.map((u) => (
              <li key={u.id} className="leading-snug border-b border-border/50 pb-2 last:border-0 last:pb-0">
                {u.name}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button type="button" variant="outline" className="cursor-pointer" onClick={() => setAssigneesModalTicket(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={priorityTicket !== null} onOpenChange={(open) => { if (!open) setPriorityTicket(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Update priority</DialogTitle>
            <DialogDescription>
              Set a new priority for ticket{" "}
              <span className="font-medium">{priorityTicket?.ticketNumber}</span>.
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
            <Button variant="outline" className="text-xs h-9" onClick={() => setPriorityTicket(null)}>
              Cancel
            </Button>
            <Button
              className="text-xs h-9"
              disabled={updatePriorityMutation.isPending}
              onClick={() => {
                if (!priorityTicket) return;
                updatePriorityMutation.mutate({ ticketId: priorityTicket.id, priority: priorityChoice });
              }}
            >
              {updatePriorityMutation.isPending ? "Saving…" : "Save priority"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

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
            <DialogTitle className="text-base">Add Note</DialogTitle>
            <DialogDescription className="text-xs text-left">
              {noteTicket ? (
                <>
                  Saved to <span className="font-medium text-foreground">ActionNote</span> and the timeline for{" "}
                  <span className="font-medium text-foreground">{noteTicket.ticketNumber}</span>. This does not change
                  ticket status — use Update status from the row menu if needed.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="ticket-manager-note" className="text-xs">
              Note
            </Label>
            <Textarea
              id="ticket-manager-note"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Enter your note or next step…"
              rows={5}
              className="text-sm resize-y min-h-[100px]"
              disabled={addMessageMutation.isPending}
              maxLength={2000}
            />
            <div className="text-[11px] text-muted-foreground tabular-nums text-right">
              {noteText.length} / 2000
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
              {addMessageMutation.isPending ? "Saving…" : "Save Note"}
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
                  setClosureError("");
                  if (statusClosureFileInputRef.current) statusClosureFileInputRef.current.value = "";
                }
                if (v !== "WRITE_OFF") {
                  setStatusWriteOffApproverIds([]);
                  setStatusWriteOffRequestNote("");
                  setStatusWriteOffFiles([]);
                  setWriteOffError("");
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
                    Request note <span className="text-muted-foreground font-normal">(required if no document)</span>
                  </Label>
                  <Textarea
                    id="ticket-status-writeoff-note"
                    value={statusWriteOffRequestNote}
                    onChange={(e) => { setStatusWriteOffRequestNote(e.target.value); if (e.target.value.trim()) setWriteOffError(""); }}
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
                    Supporting documents <span className="text-muted-foreground font-normal">(required if no note)</span>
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
                      if (next.length > 0) setWriteOffError("");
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
                  {writeOffError && (
                    <p className="text-[11px] text-red-500">{writeOffError}</p>
                  )}
                </div>
              </div>
            ) : null}
            {statusChoice === "COMPLETED" ? (
              <div className="grid gap-2 pt-2">
                <Label htmlFor="ticket-status-closure-note" className="text-xs">
                  Closure Note <span className="text-muted-foreground font-normal">(required if no attachment)</span>
                </Label>
                <Textarea
                  id="ticket-status-closure-note"
                  value={statusCloseNote}
                  onChange={(e) => { setStatusCloseNote(e.target.value); if (e.target.value.trim()) setClosureError(""); }}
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
                      if (next.length > 0) setClosureError("");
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

      {/* Page header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-heading font-semibold tracking-tight">
            {myTicketsOnly ? "My Tickets" : "All Tickets"}
          </h1>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
            {myTicketsOnly ? "Showing tickets created by you." : "View and manage all tickets across the system."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {(isAdminUser || isManagerUser) && (
            <Link href="/tickets/new">
              <Button size="sm" className="text-xs h-9 gap-1.5 cursor-pointer">
                <Plus className="h-3.5 w-3.5" />
                Create Ticket
              </Button>
            </Link>
          )}
          <Button
            variant={myTicketsOnly ? "default" : "outline"}
            size="sm"
            className="text-xs h-9 cursor-pointer"
            onClick={() => { setMyTicketsOnly((v) => !v); setPage(1); }}
          >
            My Tickets
          </Button>
          <Button variant="outline" onClick={() => refetch()} disabled={isFetching} className="text-xs h-9 cursor-pointer">
            <RefreshCw className={isFetching ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-5 gap-3">
        {[
          {
            label: "All",
            count: statusCounts.all,
            filter: "ALL" as const,
            icon: <Tickets className="h-5 w-5" />,
            color: "text-blue-600",
            bg: "bg-blue-50 dark:bg-blue-950/40",
          },
          {
            label: "Open",
            count: statusCounts.open,
            filter: "WAITING_FOR_USER" as const,
            icon: <ListChecks className="h-5 w-5" />,
            color: "text-emerald-600",
            bg: "bg-emerald-50 dark:bg-emerald-950/40",
          },
          {
            label: "Closed",
            count: statusCounts.closed,
            filter: "COMPLETED" as const,
            icon: <FileCheck2 className="h-5 w-5" />,
            color: "text-slate-500",
            bg: "bg-slate-100 dark:bg-slate-800/40",
          },
          {
            label: "Write Off",
            count: statusCounts.writeOff,
            filter: "WRITE_OFF" as const,
            icon: <Copy className="h-5 w-5" />,
            color: "text-amber-600",
            bg: "bg-amber-50 dark:bg-amber-950/40",
          },
          {
            label: "Escalated",
            count: statusCounts.escalated,
            filter: "ESCALATED" as const,
            icon: <AlertTriangle className="h-5 w-5" />,
            color: "text-red-600",
            bg: "bg-red-50 dark:bg-red-950/40",
          },
        ].map(({ label, count, filter, icon, color, bg }) => (
          <button
            key={label}
            type="button"
            onClick={() => { setStatusFilter(filter); setPage(1); }}
            className={cn(
              "flex items-center justify-between rounded-xl border bg-card px-4 py-3 text-left transition-all hover:shadow-md",
              statusFilter === filter && "ring-2 ring-primary border-primary",
            )}
          >
            <div>
              <p className="text-xs text-muted-foreground font-medium mb-0.5">{label}</p>
              <p className="text-2xl font-bold tabular-nums">{isLoading ? "—" : count}</p>
            </div>
            <div className={cn("rounded-lg p-2", bg, color)}>{icon}</div>
          </button>
        ))}
      </div>

      {/* Search / filter toolbar */}
      <div className="mt-3 space-y-2">
        {/* Row 1: Inline filter bar (toggled) — appears above the search row */}
        {filtersOpen && (
          <div className="rounded-lg border bg-muted/40 px-4 py-3">
            <div className={cn(
              "grid gap-4 items-end",
              (isAdminUser || isManagerUser) ? "grid-cols-6" : "grid-cols-5"
            )}>
              {/* Status */}
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Status</Label>
                <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v as any); setPage(1); }}>
                  <SelectTrigger className="h-8 text-xs bg-background">
                    <SelectValue placeholder="All statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All statuses</SelectItem>
                    {TICKET_LIFECYCLE_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>{statusSelectLabel(s)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Sort */}
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Sort by</Label>
                <Select value={sortOrder} onValueChange={(v) => { setSortOrder(v as "newest" | "oldest"); setPage(1); }}>
                  <SelectTrigger className="h-8 text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="newest">Latest first</SelectItem>
                    <SelectItem value="oldest">Oldest first</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Assignee */}
              {(isAdminUser || isManagerUser) && allUsers.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Assignee</Label>
                  <Select value={assigneeFilter} onValueChange={(v) => { setAssigneeFilter(v); setPage(1); }}>
                    <SelectTrigger className="h-8 text-xs bg-background">
                      <SelectValue placeholder="All assignees" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL">All assignees</SelectItem>
                      {allUsers.map((u) => (
                        <SelectItem key={u.id} value={String(u.id)}>{u.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* Priority */}
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Priority</Label>
                <Select value={priorityFilter} onValueChange={(v) => { setPriorityFilter(v as any); setPage(1); }}>
                  <SelectTrigger className="h-8 text-xs bg-background">
                    <SelectValue placeholder="All priorities" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All priorities</SelectItem>
                    <SelectItem value="High">High</SelectItem>
                    <SelectItem value="Medium">Medium</SelectItem>
                    <SelectItem value="Low">Low</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Source */}
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Source</Label>
                <Select value={sourceFilter} onValueChange={(v) => { setSourceFilter(v as any); setPage(1); }}>
                  <SelectTrigger className="h-8 text-xs bg-background">
                    <SelectValue placeholder="All sources" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All sources</SelectItem>
                    <SelectItem value="MANUAL">Manual</SelectItem>
                    <SelectItem value="AUTOMATION">System</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Clear all */}
              <div className="flex items-end">
                {isFiltered && (
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:text-foreground underline h-8 flex items-center"
                    onClick={() => {
                      setStatusFilter("ALL");
                      setAssigneeFilter("ALL");
                      setPriorityFilter("ALL");
                      setSourceFilter("ALL");
                      setSortOrder("newest");
                      setPage(1);
                    }}
                  >
                    Clear all
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Row 2: Search + action buttons */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              type="text"
              placeholder="Search ticket no…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-8 h-9 text-xs w-[220px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              className={cn("h-9 text-xs gap-2 relative cursor-pointer", filtersOpen && "border-primary text-primary")}
              onClick={() => setFiltersOpen((v) => !v)}
            >
              <Filter className="h-3.5 w-3.5" />
              Filters
              {(() => {
                const count =
                  (statusFilter !== "ALL" ? 1 : 0) +
                  (assigneeFilter !== "ALL" ? 1 : 0) +
                  (priorityFilter !== "ALL" ? 1 : 0) +
                  (sourceFilter !== "ALL" ? 1 : 0) +
                  (sortOrder !== "newest" ? 1 : 0);
                return count > 0 ? (
                  <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                    {count}
                  </span>
                ) : null;
              })()}
            </Button>

            <Button
              variant="outline"
              className="text-xs h-9 shrink-0 cursor-pointer"
              disabled={!isFiltered || filtered.length === 0}
              onClick={exportToCsv}
              title={!isFiltered ? "Apply a filter first to export" : `Export ${filtered.length} rows`}
            >
              <Download className="mr-2 h-3.5 w-3.5" />
              Export
            </Button>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <CardTitle className="text-sm font-semibold">Tickets</CardTitle>
          <div className="text-xs text-muted-foreground tabular-nums">
            {isLoading ? "Loading…" : searchQuery.trim() ? `${filtered.length} of ${rows.length}` : `${filtered.length} total`}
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
                  <TableHead className="w-[140px] text-xs font-medium text-muted-foreground">Status</TableHead>
                  {isAdminUser && (
                    <TableHead className="w-[200px] text-xs font-medium text-muted-foreground">Automation</TableHead>
                  )}
                  <TableHead className="min-w-[160px] max-w-[220px] text-xs font-medium text-muted-foreground">
                    Assignees
                  </TableHead>
                  <TableHead className="min-w-[140px] w-[140px] text-xs font-medium text-muted-foreground">
                    Reporter
                  </TableHead>
                  <TableHead className="w-[100px] text-xs font-medium text-muted-foreground">
                    Priority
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
                    <TableCell colSpan={isAdminUser ? 8 : 7} className="text-center py-10 text-muted-foreground">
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
                                wo === "approved"
                                  ? "border-emerald-600/80 bg-emerald-600/10 text-emerald-900 dark:text-emerald-100"
                                  : statusBadgeClassName(t.status),
                              )}
                              title={TICKET_STATUS_MEANINGS[norm]}
                            >
                              {label}
                            </Badge>
                          );
                        })()}
                      </TableCell>
                      {isAdminUser && (
                        <TableCell className="py-3 align-top">
                          <Badge variant={automationBadgeVariant(t.automationStatus)} className="text-[11px] px-2 py-0.5">
                            {t.automationStatus}
                          </Badge>
                        </TableCell>
                      )}
                      <TableCell className="py-3 align-top max-w-[220px]">
                        {t.assignedUsers && t.assignedUsers.length > 0 ? (
                          <div className="text-xs text-muted-foreground space-y-0.5">
                            <ul className="space-y-0.5">
                              {t.assignedUsers.slice(0, ASSIGNEES_PREVIEW_LIMIT).map((u) => (
                                <li key={u.id} className="leading-snug truncate" title={u.name}>
                                  {u.name}
                                </li>
                              ))}
                            </ul>
                            {t.assignedUsers.length > ASSIGNEES_PREVIEW_LIMIT ? (
                              <Button
                                type="button"
                                variant="link"
                                className="h-auto p-0 text-xs font-medium text-primary"
                                onClick={() => setAssigneesModalTicket(t)}
                              >
                                +{t.assignedUsers.length - ASSIGNEES_PREVIEW_LIMIT} more
                              </Button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-amber-700 dark:text-amber-500/90">None yet</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 align-top min-w-[140px] w-[140px]">
                        {t.createdBy ? (
                          <span className="text-xs text-muted-foreground truncate block" title={t.createdBy.name}>
                            {t.createdBy.name}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground/50">—</span>
                        )}
                      </TableCell>
                      <TableCell className="py-3 align-top w-[100px]">
                        {(() => {
                          const p = (t.priority as string) || "Medium";
                          const cls =
                            p === "High"
                              ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                              : p === "Low"
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"
                                : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
                          return (
                            <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium", cls)}>
                              {p}
                            </span>
                          );
                        })()}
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
                            {(() => {
                              const myId = Number((authUser as any)?.id);
                              const canEdit = myId && (
                                t.createdById === myId ||
                                t.assignedUsers?.some((u) => u.id === myId)
                              );
                              return canEdit ? (
                                <DropdownMenuItem
                                  className="text-xs cursor-pointer"
                                  onClick={() => navigate(`/tickets/${t.id}/edit`)}
                                >
                                  <Pencil className="mr-2 h-3.5 w-3.5" />
                                  Edit ticket
                                </DropdownMenuItem>
                              ) : null;
                            })()}
                            <DropdownMenuItem
                              className="text-xs cursor-pointer"
                              onClick={() => openNoteDialog(t)}
                            >
                              <MessageSquare className="mr-2 h-3.5 w-3.5" />
                              Add Note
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
                            {isAdminUser && t.createdById === Number((authUser as any)?.id) && (
                              <DropdownMenuItem
                                className="text-xs cursor-pointer"
                                onClick={() => {
                                  setPriorityTicket(t);
                                  setPriorityChoice((t.priority as "High" | "Medium" | "Low") || "Medium");
                                }}
                              >
                                <AlertTriangle className="mr-2 h-3.5 w-3.5" />
                                Update priority
                              </DropdownMenuItem>
                            )}
                            {t.createdById === Number((authUser as any)?.id) && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="text-xs cursor-pointer text-destructive focus:text-destructive"
                                  onClick={() => setDeleteTicket(t)}
                                >
                                  <Trash2 className="mr-2 h-3.5 w-3.5" />
                                  Delete ticket
                                </DropdownMenuItem>
                              </>
                            )}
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

