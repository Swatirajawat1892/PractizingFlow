"use client";

import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Paperclip, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

type UserRow = { id: number; name: string };

type TicketDetail = {
  Id: number;
  TicketNumber: string;
  PatientId: number | null;
  ClaimId: number | null;
  Subject: string | null;
  Priority: string | null;
  Description: string | null;
  Status: string;
  assignedUsers?: { id: number; name: string }[];
  createdBy?: { id: number; name: string } | null;
};

export default function EditTicketPage() {
  const [, navigate] = useLocation();
  const [, params] = useRoute("/tickets/:id/edit");
  const ticketId = params?.id ? Number(params.id) : null;
  const { toast } = useToast();
  const { user: authUser } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [subject, setSubject] = useState("");
  const [subjectError, setSubjectError] = useState("");
  const [patientId, setPatientId] = useState("");
  const [claimId, setClaimId] = useState("");
  const [priority, setPriority] = useState<"High" | "Medium" | "Low">("Medium");
  const [description, setDescription] = useState("");
  const [selectedAssignees, setSelectedAssignees] = useState<UserRow[]>([]);
  const [assigneeError, setAssigneeError] = useState("");
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([]);
  const [initialized, setInitialized] = useState(false);

  const isAdminUser = Number((authUser as any)?.positionId) === 3;
  const isManagerUser = Number((authUser as any)?.positionId) === 5;

  // Fetch existing ticket
  const { data: ticket, isLoading: isTicketLoading } = useQuery<TicketDetail>({
    queryKey: [`/api/tickets/${ticketId}`],
    enabled: !!ticketId,
    queryFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load ticket");
      return (await res.json()) as TicketDetail;
    },
  });

  // Pre-populate form once ticket loads
  useEffect(() => {
    if (ticket && !initialized) {
      setSubject(ticket.Subject ?? "");
      setPatientId(ticket.PatientId != null ? String(ticket.PatientId) : "");
      setClaimId(ticket.ClaimId != null ? String(ticket.ClaimId) : "");
      setPriority((["High", "Medium", "Low"].includes(ticket.Priority ?? "") ? ticket.Priority : "Medium") as "High" | "Medium" | "Low");
      setDescription(ticket.Description ?? "");
      setSelectedAssignees(ticket.assignedUsers ?? []);
      setInitialized(true);
    }
  }, [ticket, initialized]);

  // All users for assignee picker
  const { data: usersPayload } = useQuery<{ data: UserRow[] }>({
    queryKey: ["/api/users/all"],
    enabled: isAdminUser || isManagerUser,
    queryFn: async () => {
      const res = await fetch("/api/users/all", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load users");
      return (await res.json()) as { data: UserRow[] };
    },
  });
  const allUsers = usersPayload?.data ?? [];

  const filteredUsers = allUsers.filter(
    (u) =>
      !selectedAssignees.some((s) => s.id === u.id) &&
      u.name.toLowerCase().includes(assigneeSearch.toLowerCase()),
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/tickets/${ticketId}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: subject.trim() || null,
          patientId: patientId.trim() ? Number(patientId.trim()) : null,
          claimId: claimId.trim() ? Number(claimId.trim()) : null,
          priority,
          description: description.trim() || null,
          assigneeIds: selectedAssignees.map((u) => u.id),
        }),
      });
      if (!res.ok) {
        const raw = await res.text();
        let msg = raw.slice(0, 400);
        try { const p = JSON.parse(raw) as { message?: string }; if (p.message) msg = p.message; } catch { /* keep */ }
        throw new Error(msg);
      }
      return (await res.json()) as { ok: boolean };
    },
    onSuccess: async () => {
      // Upload new attachments if any
      if (attachmentFiles.length > 0) {
        try {
          const fd = new FormData();
          attachmentFiles.forEach((f) => fd.append("files", f));
          await fetch(`/api/tickets/${ticketId}/attachments`, {
            method: "POST",
            credentials: "include",
            body: fd,
          });
        } catch { /* non-fatal */ }
      }
      // Invalidate caches so the detail page reflects changes immediately
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/attachments`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
      ]);
      toast({ title: "Ticket updated", description: `Changes to ${ticket?.TicketNumber} have been saved.` });
      navigate(`/tickets/${ticketId}`);
    },
    onError: (err) => {
      toast({ title: "Failed to save changes", description: (err as Error).message, variant: "destructive" });
    },
  });

  const priorityColors: Record<string, string> = {
    High: "border-red-600/80 bg-red-600/10 text-red-700 dark:text-red-300",
    Medium: "border-amber-500/80 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    Low: "border-emerald-600/80 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300",
  };

  if (isTicketLoading) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-muted-foreground">
        Loading ticket...
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-screen bg-background">
      {/* Top bar */}
      <div className="border-b px-6 py-4 flex items-center justify-between gap-4 bg-background sticky top-0 z-10">
        <div className="flex items-center gap-4">
          <Link href={`/tickets/${ticketId}`}>
            <Button variant="ghost" size="sm" className="gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          </Link>
          <div className="h-5 w-px bg-border" />
          <div>
            <h1 className="text-base font-semibold leading-tight">Edit ticket</h1>
            <p className="text-xs text-muted-foreground">{ticket?.TicketNumber ?? "Loading..."}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Link href={`/tickets/${ticketId}`}>
            <Button variant="outline" size="sm" className="cursor-pointer" disabled={saveMutation.isPending}>
              Cancel
            </Button>
          </Link>
          <Button
            size="sm"
            className="cursor-pointer min-w-[120px]"
            disabled={saveMutation.isPending}
            onClick={() => {
              let valid = true;
              if (!subject.trim()) {
                setSubjectError("Subject is required.");
                valid = false;
              } else {
                setSubjectError("");
              }
              if (selectedAssignees.length === 0) {
                setAssigneeError("At least one assignee is required.");
                valid = false;
              } else {
                setAssigneeError("");
              }
              if (!valid) return;
              saveMutation.mutate();
            }}
          >
            {saveMutation.isPending ? "Saving..." : "Save changes"}
          </Button>
        </div>
      </div>

      {/* Body — 3-column layout */}
      <div className="flex-1 grid grid-cols-12 gap-0" style={{ height: "calc(100vh - 65px)" }}>

        {/* Column 1: Ticket Info */}
        <div className="col-span-3 border-r p-6 space-y-6 overflow-y-auto">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">Ticket Info</p>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="subject" className="text-xs">Subject <span className="text-red-500">*</span></Label>
              <Input
                id="subject"
                type="text"
                placeholder="Enter a brief subject"
                value={subject}
                onChange={(e) => { setSubject(e.target.value); if (e.target.value.trim()) setSubjectError(""); }}
                maxLength={500}
                className={`h-9 text-sm ${subjectError ? "border-red-500 focus-visible:ring-red-500" : ""}`}
              />
              <div className="flex justify-between items-center">
                {subjectError ? (
                  <p className="text-[11px] text-red-500">{subjectError}</p>
                ) : (
                  <span />
                )}
                <p className="text-[11px] text-muted-foreground">{subject.length} / 500</p>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="patientId" className="text-xs">Patient ID <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input
                id="patientId"
                type="number"
                placeholder="e.g. 4137"
                value={patientId}
                onChange={(e) => setPatientId(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="claimId" className="text-xs">Claim ID <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Input
                id="claimId"
                type="number"
                placeholder="e.g. 190645"
                value={claimId}
                onChange={(e) => setClaimId(e.target.value)}
                className="h-9 text-sm"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Priority</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as "High" | "Medium" | "Low")}>
                <SelectTrigger className="h-9 text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="High">High</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="Low">Low</SelectItem>
                </SelectContent>
              </Select>
              <Badge variant="outline" className={cn("text-xs mt-1", priorityColors[priority])}>
                {priority} priority
              </Badge>
            </div>
          </div>
        </div>

        {/* Column 2: Description + Attachments */}
        <div className="col-span-6 border-r p-6 space-y-6 overflow-y-auto">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-4">Description</p>
            <Textarea
              placeholder="Describe the issue or reason for this ticket..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={10}
              maxLength={2000}
              className="text-sm resize-none w-full"
            />
            <p className="text-[11px] text-muted-foreground mt-1.5 text-right">{description.length} / 2000</p>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground mb-4">
              Add Attachments <span className="font-normal normal-case">(optional)</span>
            </p>
            <div
              className="flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-muted-foreground/25 bg-muted/10 px-6 py-8 cursor-pointer hover:border-primary/40 hover:bg-muted/20 transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <Paperclip className="h-7 w-7 text-muted-foreground/40" />
              <p className="text-sm font-medium text-muted-foreground">Click to browse files</p>
              <p className="text-xs text-muted-foreground/70">Images, PDFs, documents — max 15 MB each, up to 5 files</p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).slice(0, 5);
                  setAttachmentFiles((prev) => [...prev, ...picked].slice(0, 5));
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
              />
            </div>
            {attachmentFiles.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {attachmentFiles.map((f, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs bg-muted/20">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                      <span className="truncate font-medium">{f.name}</span>
                      <span className="shrink-0 text-muted-foreground">{(f.size / 1024).toFixed(0)} KB</span>
                    </div>
                    <button
                      type="button"
                      className="shrink-0 rounded-full p-0.5 hover:bg-destructive/20 cursor-pointer"
                      onClick={() => setAttachmentFiles((prev) => prev.filter((_, idx) => idx !== i))}
                    >
                      <X className="h-3 w-3 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Column 3: Assignees */}
        <div className="col-span-3 p-6 flex flex-col gap-4 overflow-hidden h-full">
          <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Assignees <span className="text-red-500">*</span>
          </p>
          {selectedAssignees.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selectedAssignees.map((u) => (
                <span key={u.id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium">
                  {u.name}
                  <button
                    type="button"
                    className="ml-0.5 rounded-full hover:bg-destructive/20 cursor-pointer"
                    onClick={() => setSelectedAssignees((prev) => prev.filter((s) => s.id !== u.id))}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="space-y-1">
            <Input
              placeholder="Search users..."
              value={assigneeSearch}
              onChange={(e) => setAssigneeSearch(e.target.value)}
              className={`h-8 text-xs ${assigneeError ? "border-red-500 focus-visible:ring-red-500" : ""}`}
            />
            {assigneeError && (
              <p className="text-[11px] text-red-500">{assigneeError}</p>
            )}
          </div>
          <div className="overflow-y-auto rounded-md border divide-y" style={{ maxHeight: "calc(100vh - 280px)" }}>
            {filteredUsers.length === 0 ? (
              <p className="text-xs text-muted-foreground px-3 py-6 text-center">
                {assigneeSearch ? "No users match your search." : allUsers.length === 0 ? "Loading..." : "All users already selected."}
              </p>
            ) : (
              filteredUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="w-full text-left px-3 py-2 text-sm hover:bg-muted/60 transition-colors flex items-center justify-between gap-2 cursor-pointer"
                  onClick={() => { setSelectedAssignees((prev) => [...prev, u]); setAssigneeSearch(""); setAssigneeError(""); }}
                >
                  <span>{u.name}</span>
                  <Plus className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
