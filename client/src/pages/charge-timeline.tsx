import { useMemo, useState } from "react";
import { useRoute, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Loader2,
  MessageSquare,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

type ChargeNoteRecord = {
  Id: number;
  Note: string | null;
  NoteCategoryName: string | null;
  CreatedBy: string | null;
  CreatedDate: string | null;
  ModifiedBy?: string | null;
  ModifiedDate?: string | null;
};

export default function ChargeTimelinePage() {
  const [, params] = useRoute("/charges/:id/timeline");
  const chargeId = Number(params?.id);
  const [rawNotesOpen, setRawNotesOpen] = useState(false);
  const [temporalEventHistoryOpen, setTemporalEventHistoryOpen] = useState(false);

  const { data: charge, isLoading: chargeLoading } = useQuery<any>({
    queryKey: [`/api/charges/${chargeId}`],
    enabled: Number.isFinite(chargeId),
    queryFn: async () => {
      const res = await fetch(`/api/charges/${chargeId}`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return res.json();
    },
  });

  const { data: notes, isLoading: notesLoading } = useQuery<ChargeNoteRecord[]>({
    queryKey: [`/api/charges/${chargeId}/notes`],
    enabled: Number.isFinite(chargeId),
    queryFn: async () => {
      const res = await fetch(`/api/charges/${chargeId}/notes`, { credentials: "include" });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return res.json();
    },
  });

  const temporalInfo = useMemo(() => {
    const temporalNotes = (notes ?? []).filter((n) => (n.NoteCategoryName || "") === "Temporal");
    const blob = temporalNotes.map((n) => n.Note || "").join("\n");
    const workflowId = blob.match(/workflowId=([^\s]+)/i)?.[1] ?? null;
    const workflowUrl = blob.match(/workflowUrl=([^\s]+)/i)?.[1] ?? null;
    return { workflowId, workflowUrl };
  }, [notes]);

  const { data: temporalHistory, error: temporalError } = useQuery<{
    workflowId: string;
    runId: string | null;
    workflow: { startedAt: string | null; closedAt: string | null; closeEventType: string | null; resultMessage: string | null };
    historyError?: string | null;
    activities: Array<{
      scheduledEventId: number;
      activityId: string | null;
      activityType: string | null;
      scheduledAt: string | null;
      startedAt: string | null;
      completedAt: string | null;
      failedAt: string | null;
      canceledAt: string | null;
      timedOutAt: string | null;
      status: string;
    }>;
    events: any[];
  } | null>({
    queryKey: temporalInfo.workflowId
      ? [`/api/temporal/workflows/${temporalInfo.workflowId}/history`]
      : ["temporal-history-none"],
    enabled: Boolean(temporalInfo.workflowId),
    refetchInterval: 5000,
    queryFn: async () => {
      if (!temporalInfo.workflowId) return null;
      const res = await fetch(`/api/temporal/workflows/${temporalInfo.workflowId}/history`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error((await res.text()) || res.statusText);
      return res.json();
    },
  });

  const timelineItems = useMemo(() => {
    const list = (notes ?? []).map((n) => {
      const created = n.CreatedDate ? new Date(n.CreatedDate) : null;
      return {
        id: n.Id,
        at: created,
        atLabel: created ? created.toLocaleString() : "-",
        category: n.NoteCategoryName || "General",
        note: n.Note || "",
        by: n.CreatedBy || "SYSTEM",
      };
    });

    // API returns desc; render asc for a timeline feel
    list.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    return list;
  }, [notes]);

  const temporalProcessSteps = useMemo(() => {
    const order = [
      "ohidPlaywrightLogin",
      "ohidPlaywrightEligibility",
      "ohidParseEligibility",
      "ohidFetchBillingAuth",
      "ohidFetchLookupData",
      "ohidAddNonEncounterTask",
    ] as const;

    const LABELS: Record<(typeof order)[number], string> = {
      ohidPlaywrightLogin: "OHID login",
      ohidPlaywrightEligibility: "Check eligibility (OHID)",
      ohidParseEligibility: "Parse eligibility response",
      ohidFetchBillingAuth: "Fetch billing authorization",
      ohidFetchLookupData: "Fetch lookup data",
      ohidAddNonEncounterTask: "Create non-encounter task",
    };

    type StepStatus = "PENDING" | "SCHEDULED" | "STARTED" | "COMPLETED" | "FAILED";
    const normalizeStatus = (s: string | null | undefined): StepStatus => {
      const v = (s ?? "").toUpperCase();
      if (v === "COMPLETED") return "COMPLETED";
      if (v === "FAILED" || v === "TIMED_OUT" || v === "CANCELED") return "FAILED";
      if (v === "STARTED") return "STARTED";
      if (v === "SCHEDULED") return "SCHEDULED";
      return "PENDING";
    };

    const pickLatest = (name: string) => {
      const needle = name.toLowerCase();
      const matches = (temporalHistory?.activities ?? []).filter((a) => {
        const type = (a.activityType ?? "").toString().toLowerCase();
        const id = (a.activityId ?? "").toString().toLowerCase();
        // Temporal activity names can vary by casing/format; match loosely.
        return type === needle || type.includes(needle) || id === needle || id.includes(needle);
      });
      if (matches.length === 0) return null;
      // Higher scheduledEventId == later in history
      return matches.sort((a, b) => (a.scheduledEventId ?? 0) - (b.scheduledEventId ?? 0)).at(-1) ?? null;
    };

    const toTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : null);
    const workflowClosed = Boolean(temporalHistory?.workflow?.closedAt);

    return order.map((name) => {
      const act = pickLatest(name);
      const status = normalizeStatus(act?.status);
      // If the workflow is already closed and this step never ran, mark it Aborted
      const effectiveStatus = status === "PENDING" && workflowClosed ? "ABORTED" : status;
      const at = toTime(act?.completedAt ?? act?.failedAt ?? act?.startedAt ?? act?.scheduledAt ?? null);
      return {
        key: name,
        label: LABELS[name] ?? name,
        status: effectiveStatus,
        at,
        details:
          effectiveStatus === "ABORTED"
            ? "Aborted"
            : effectiveStatus === "FAILED"
              ? "Failed"
              : effectiveStatus === "COMPLETED"
                ? "Completed"
                : effectiveStatus === "STARTED"
                  ? "Running"
                  : effectiveStatus === "SCHEDULED"
                    ? "Queued"
                    : "Pending",
      };
    });
  }, [temporalHistory]);

  const workflowClosedInfo = useMemo(() => {
    const closedAt = temporalHistory?.workflow?.closedAt ?? null;
    if (!closedAt) return null;
    return {
      at: new Date(closedAt).toLocaleString(),
      type: temporalHistory?.workflow?.closeEventType ?? "unknown",
    };
  }, [temporalHistory]);

  const badgeFor = (status: string) => {
    switch (status) {
      case "COMPLETED":
        return { variant: "default" as const, label: "Completed" };
      case "FAILED":
        return { variant: "destructive" as const, label: "Failed" };
      case "ABORTED":
        return { variant: "outline" as const, label: "Aborted" };
      case "STARTED":
        return { variant: "secondary" as const, label: "Running" };
      case "SCHEDULED":
        return { variant: "secondary" as const, label: "Queued" };
      default:
        return { variant: "secondary" as const, label: "Pending" };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href={`/charges/${chargeId}`}>
            <Button variant="outline" size="sm" className="gap-2 cursor-pointer">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          </Link>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Timeline</h2>
            <p className="text-muted-foreground">
              {chargeLoading ? "Loading charge..." : `Charge #${charge?.Id ?? chargeId}`}
            </p>
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Clock className="h-4 w-4 text-muted-foreground" />
            Timeline
          </CardTitle>
        </CardHeader>
        <CardContent>
          {notesLoading ? <div className="text-sm text-muted-foreground">Loading timeline...</div> : null}

          <div className="space-y-3">
            {temporalInfo.workflowUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="text-sm text-muted-foreground font-medium">
                  <span className="font-semibold text-foreground">Temporal workflow:</span>{" "}
                  <span className="font-mono text-xs font-semibold text-foreground">{temporalInfo.workflowId}</span>
                </div>
                <a
                  href={temporalInfo.workflowUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex"
                >
                  <Button variant="outline" size="sm" className="gap-2 cursor-pointer">
                    <ExternalLink className="h-4 w-4" />
                    Open in Temporal
                  </Button>
                </a>
              </div>
            ) : null}
            {temporalError ? (
              <div className="text-sm text-red-600">
                Failed to load Temporal data: {(temporalError as Error).message}
              </div>
            ) : null}
            {temporalHistory?.historyError ? (
              <div className="text-sm text-red-600">
                Temporal history error: {temporalHistory.historyError}
              </div>
            ) : null}
            <div className="text-sm font-medium">Temporal process</div>
            {temporalInfo.workflowId ? (
              <div className="text-xs text-muted-foreground">
                Auto-refreshing every 5s. Steps update from Temporal activity status.
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                No Temporal workflow linked to this charge yet. Click “Start Now” from Task Manager.
              </div>
            )}

            {temporalProcessSteps.map((s, idx) => {
              const badge = badgeFor(s.status);
              const icon =
                s.status === "COMPLETED" ? (
                  <CheckCircle2 className="h-5 w-5 text-green-600" />
                ) : s.status === "FAILED" ? (
                  <XCircle className="h-5 w-5 text-red-600" />
                ) : s.status === "ABORTED" ? (
                  <XCircle className="h-5 w-5 text-muted-foreground" />
                ) : s.status === "STARTED" ? (
                  <Loader2 className="h-5 w-5 text-muted-foreground animate-spin" />
                ) : (
                  <Circle className="h-5 w-5 text-muted-foreground" />
                );

              return (
                <div key={s.key} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <div className="h-7 w-7 rounded-full bg-background flex items-center justify-center">
                      {icon}
                    </div>
                    {idx < temporalProcessSteps.length - 1 ? (
                      <div className="w-px flex-1 bg-border mt-1" />
                    ) : null}
                  </div>
                  <div className="flex-1 pb-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="font-medium">{s.label}</div>
                          <Badge variant={badge.variant}>{badge.label}</Badge>
                        </div>
                      </div>
                      {s.at ? (
                        <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap text-right">
                          {s.at}
                        </span>
                      ) : null}
                    </div>
                    {s.details ? <div className="text-xs text-muted-foreground mt-1">{s.details}</div> : null}
                  </div>
                </div>
              );
            })}

            {workflowClosedInfo ? (
              <div className="mt-2 text-xs text-muted-foreground">
                Workflow closed at {workflowClosedInfo.at} ({workflowClosedInfo.type})
              </div>
            ) : null}

            {temporalHistory?.workflow?.resultMessage ? (
              <div className="mt-3">
                <div className="text-xs font-medium text-muted-foreground mb-1">Result message</div>
                <div
                  className={[
                    "rounded-md border px-3 py-2 text-sm font-medium",
                    temporalHistory.workflow.resultMessage.includes("❌") ||
                    temporalHistory.workflow.resultMessage.toLowerCase().includes("not found") ||
                    temporalHistory.workflow.resultMessage.toLowerCase().includes("error") ||
                    temporalHistory.workflow.resultMessage.toLowerCase().includes("fail")
                      ? "border-red-200 bg-red-50 text-red-700"
                      : "border-green-200 bg-green-50 text-green-700",
                  ].join(" ")}
                >
                  {temporalHistory.workflow.resultMessage}
                </div>
              </div>
            ) : null}
          </div>

          <div className="mt-6 pt-4 border-t">
            <button
              type="button"
              className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
              onClick={() => setRawNotesOpen((v) => !v)}
            >
              <div className="text-sm font-medium">Raw activity (notes)</div>
              {rawNotesOpen ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
              )}
            </button>

            {rawNotesOpen ? (
              <div className="mt-3">
                {timelineItems.length === 0 ? (
                  <div className="text-sm text-muted-foreground">No notes yet.</div>
                ) : (
                  <div className="space-y-4">
                    {timelineItems.map((item) => (
                      <div key={item.id} className="flex gap-3">
                        <div className="mt-1 h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                          <MessageSquare className="h-4 w-4 text-muted-foreground" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <Badge variant="secondary">{item.category}</Badge>
                            </div>
                            <div className="text-xs text-muted-foreground tabular-nums whitespace-nowrap text-right">
                              <div>{item.atLabel}</div>
                              <div>by {item.by}</div>
                            </div>
                          </div>
                          <div className="mt-1 text-sm whitespace-pre-wrap break-words">{item.note || "-"}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {temporalInfo.workflowId ? (
            <div className="mt-6 pt-4 border-t">
              <button
                type="button"
                className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                onClick={() => setTemporalEventHistoryOpen((v) => !v)}
              >
                <div className="text-sm font-medium">Temporal event history</div>
                {temporalEventHistoryOpen ? (
                  <ChevronUp className="h-4 w-4 text-muted-foreground" aria-hidden />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden />
                )}
              </button>

              {temporalEventHistoryOpen ? (
                <div className="mt-3">
                  <div className="text-xs text-muted-foreground mb-2">
                    Auto-refreshing every 5s from Temporal.
                  </div>
                  <div className="text-xs text-muted-foreground mb-2">Activities</div>
                  <pre className="text-xs bg-muted/40 border rounded-md p-3 overflow-auto max-h-[260px]">
                    {JSON.stringify(temporalHistory?.activities ?? [], null, 2)}
                  </pre>
                  <div className="text-xs text-muted-foreground my-2">Events</div>
                  <pre className="text-xs bg-muted/40 border rounded-md p-3 overflow-auto max-h-[260px]">
                    {JSON.stringify(temporalHistory?.events ?? [], null, 2)}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

