import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { useState } from "react";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ExternalLink, RefreshCw } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { lifecycleStatusDisplayLabel } from "@shared/systemTicketStatus";

type PendingWriteOffRow = {
  id: number;
  ticketNumber: string;
  processType: string;
  status: string;
  automationStatus: string;
  createdAt: string;
  updatedAt: string;
  writeOffApproverUserIds?: number[];
  writeOffApproverUserId: number | null;
  writeOffApproverName: string | null;
  writeOffRequestedByName: string | null;
  writeOffRequestedAt: string | null;
  canViewerApprove: boolean;
  canViewerReject: boolean;
};

type PendingResponse = { data: PendingWriteOffRow[] };

export default function AdminPendingWriteOffsPage() {
  const queryClient = useQueryClient();
  const [rejectTicket, setRejectTicket] = useState<PendingWriteOffRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery<PendingResponse>({
    queryKey: ["/api/tickets/pending-writeoffs"],
    queryFn: async () => {
      const res = await fetch("/api/tickets/pending-writeoffs", { credentials: "include" });
      if (!res.ok) {
        const raw = (await res.text()) || res.statusText;
        throw new Error(raw.slice(0, 500));
      }
      return (await res.json()) as PendingResponse;
    },
  });

  const rows = data?.data ?? [];

  const approveMutation = useMutation({
    mutationFn: async (ticketId: number) => {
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
    onSuccess: async (_data, ticketId) => {
      toast({ title: "Write-off approved", description: "Ticket closed." });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/tickets/pending-writeoffs"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${ticketId}/history`] }),
      ]);
    },
    onError: (err: Error) => {
      toast({ title: "Approve failed", description: err.message.slice(0, 400), variant: "destructive" });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async ({ ticketId, reason }: { ticketId: number; reason: string }) => {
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
    onSuccess: async (_data, vars) => {
      toast({ title: "Write-off rejected", description: "Ticket closed with write-off rejected." });
      setRejectTicket(null);
      setRejectReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/tickets/pending-writeoffs"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tickets"] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}`] }),
        queryClient.invalidateQueries({ queryKey: [`/api/tickets/${vars.ticketId}/history`] }),
      ]);
    },
    onError: (err: Error) => {
      toast({ title: "Reject failed", description: err.message.slice(0, 400), variant: "destructive" });
    },
  });

  const busy = approveMutation.isPending || rejectMutation.isPending;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-xl font-heading font-semibold tracking-tight">Pending write-offs</h1>
          <p className="text-xs text-muted-foreground mt-1 leading-relaxed max-w-xl">
            Tickets in <span className="font-medium text-foreground">WRITE OFF</span> awaiting approval. You can
            approve only when you are the designated approver; practice admins may also reject, which closes the ticket
            with write-off rejected.
          </p>
        </div>
        <Button variant="outline" onClick={() => refetch()} disabled={isFetching} className="text-xs h-9 shrink-0">
          <RefreshCw className={isFetching ? "mr-2 h-4 w-4 animate-spin" : "mr-2 h-4 w-4"} />
          Refresh
        </Button>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
          <CardTitle className="text-sm font-semibold">Queue</CardTitle>
          <div className="text-xs text-muted-foreground tabular-nums">
            {isLoading ? "Loading…" : `${rows.length} pending`}
          </div>
        </CardHeader>
        <CardContent>
          {isError ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
              <div className="font-medium text-destructive">Could not load queue</div>
              <div className="text-muted-foreground mt-1 break-words">
                {(error instanceof Error ? error.message : String(error)).slice(0, 600)}
              </div>
            </div>
          ) : (
            <div className="rounded-md border bg-card overflow-x-auto">
              <Table className="min-w-[900px]">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="text-xs font-medium text-muted-foreground">Ticket</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Process</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Requested by</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground">Designated approver</TableHead>
                    <TableHead className="text-xs font-medium text-muted-foreground whitespace-nowrap">Requested</TableHead>
                    <TableHead className="text-right text-xs font-medium text-muted-foreground">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="text-sm text-muted-foreground py-8 text-center">
                        No tickets are pending write-off approval.
                      </TableCell>
                    </TableRow>
                  ) : (
                    rows.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="text-xs">
                          <div className="flex flex-col gap-1">
                            <span className="font-medium text-foreground">{r.ticketNumber}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className="text-[10px] font-normal">
                                {lifecycleStatusDisplayLabel(r.status)}
                              </Badge>
                              <Link href={`/tickets/${r.id}`}>
                                <Button variant="ghost" size="sm" className="h-7 px-2 text-[11px] gap-1">
                                  <ExternalLink className="h-3 w-3" />
                                  Details
                                </Button>
                              </Link>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-xs max-w-[200px] truncate" title={r.processType}>
                          {r.processType}
                        </TableCell>
                        <TableCell className="text-xs">{r.writeOffRequestedByName ?? "—"}</TableCell>
                        <TableCell className="text-xs">{r.writeOffApproverName ?? "—"}</TableCell>
                        <TableCell className="text-xs tabular-nums whitespace-nowrap">
                          {r.writeOffRequestedAt ? new Date(r.writeOffRequestedAt).toLocaleString() : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {r.canViewerApprove ? (
                              <Button
                                type="button"
                                size="sm"
                                className="h-8 text-xs"
                                disabled={busy}
                                onClick={() => approveMutation.mutate(r.id)}
                              >
                                {approveMutation.isPending && approveMutation.variables === r.id ? "…" : "Approve"}
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs"
                                disabled
                                title="Only the designated approver can approve this ticket"
                              >
                                Approve
                              </Button>
                            )}
                            {r.canViewerReject ? (
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                className="h-8 text-xs"
                                disabled={busy}
                                onClick={() => {
                                  setRejectTicket(r);
                                  setRejectReason("");
                                }}
                              >
                                Reject
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={rejectTicket !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRejectTicket(null);
            setRejectReason("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject write-off</DialogTitle>
            <DialogDescription className="text-xs text-left">
              {rejectTicket ? (
                <>
                  Close <span className="font-medium text-foreground">{rejectTicket.ticketNumber}</span> as{" "}
                  <span className="font-medium text-foreground">CLOSED</span> with write-off rejected.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 py-1">
            <Label htmlFor="admin-reject-reason" className="text-xs">
              Reason (optional)
            </Label>
            <Input
              id="admin-reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Shown on the ticket timeline"
              maxLength={2000}
              disabled={rejectMutation.isPending}
              className="text-sm"
            />
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rejectMutation.isPending}
              onClick={() => {
                setRejectTicket(null);
                setRejectReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={rejectMutation.isPending || !rejectTicket}
              onClick={() => {
                if (!rejectTicket) return;
                rejectMutation.mutate({ ticketId: rejectTicket.id, reason: rejectReason });
              }}
            >
              {rejectMutation.isPending ? "Rejecting…" : "Confirm reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
