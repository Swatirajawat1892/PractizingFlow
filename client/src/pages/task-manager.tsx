import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { ChargeReportData } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MoreHorizontal,
  Eye,
  FileEdit,
  Send,
  Play,
  Clock,
  ChevronLeft,
  ChevronRight,
  Filter,
  Download,
  RefreshCw,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { EditChargeDialog } from "@/components/charges/EditChargeDialog";
import { usePermissions } from "@/hooks/usePermissions";

const ITEMS_PER_PAGE_OPTIONS = [10, 25, 50, 100];
const REASON_CODE_TABS = ["PR27", "CO27", "PR200", "PR26"] as const;
type ReasonCodeTab = (typeof REASON_CODE_TABS)[number];
const REASON_CODE_FILTERS = ["ALL", ...REASON_CODE_TABS] as const;
type ReasonCodeFilter = (typeof REASON_CODE_FILTERS)[number];
const DEFAULT_REASON_CODE: ReasonCodeFilter = "ALL";

interface ChargesListResponse {
  data: ChargeReportData[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function TaskManagerPage() {
  const { isViewer } = usePermissions();
  const [location, navigate] = useLocation();
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>("denied");
  const [medicaidFilter, setMedicaidFilter] = useState<"ALL" | "YES" | "NO">("ALL");
  const [isExporting, setIsExporting] = useState(false);

  const initialReasonCode = useMemo((): ReasonCodeFilter => {
    const query = location.includes("?") ? location.split("?")[1] : "";
    const params = new URLSearchParams(query);
    const fromUrl = (params.get("reasonCode") ?? params.get("reasoncode") ?? "").toUpperCase();
    return (REASON_CODE_FILTERS as readonly string[]).includes(fromUrl) ? (fromUrl as ReasonCodeFilter) : DEFAULT_REASON_CODE;
  }, [location]);

  const [reasonCode, setReasonCode] = useState<ReasonCodeFilter>(initialReasonCode);

  const [selectedCharge, setSelectedCharge] = useState<ChargeReportData | null>(
    null,
  );
  const [isEditOpen, setIsEditOpen] = useState(false);

  const fetchChargesPage = async (params: {
    page: number;
    pageSize: number;
    statusFilter: string;
    reasonCode: string;
  }): Promise<ChargesListResponse> => {
    const searchParams = new URLSearchParams();
    searchParams.set("page", String(params.page));
    searchParams.set("pageSize", String(params.pageSize));
    if (params.statusFilter !== "all") {
      searchParams.set("status", params.statusFilter);
    }
    // Server accepts both `reasonCode` and `reasoncode` (defensive for proxies/casing).
    searchParams.set("reasonCode", params.reasonCode);
    searchParams.set("reasoncode", params.reasonCode);

    const res = await fetch(`/api/charges?${searchParams.toString()}`, {
      credentials: "include",
    });
    if (!res.ok) {
      const text = (await res.text()) || res.statusText;
      throw new Error(text);
    }
    return res.json() as Promise<ChargesListResponse>;
  };

  const {
    data: chargesResponse,
    isLoading,
    isFetching,
    refetch,
  } = useQuery<ChargesListResponse>({
    queryKey: [
      "/api/charges",
      {
        page: currentPage,
        pageSize: itemsPerPage,
        statusFilter,
        reasonCode,
        medicaidFilter,
      },
    ],
    placeholderData: keepPreviousData,
    queryFn: async ({ queryKey }) => {
      const [, params] = queryKey as [
        string,
        {
          page: number;
          pageSize: number;
          statusFilter: string;
          reasonCode: string;
          medicaidFilter: "ALL" | "YES" | "NO";
        },
      ];

      const isAllReasonCode = (params.reasonCode ?? "").toUpperCase() === "ALL";
      const needsBulk = isAllReasonCode || params.medicaidFilter !== "ALL";

      if (!needsBulk) {
        // Fast path: pure server-side pagination, no client-side filtering needed.
        return fetchChargesPage(params);
      }

      // Bulk fetch so we can filter/paginate entirely client-side.
      const BULK_PAGE_SIZE = 1000;
      let allRecords: ChargeReportData[] = [];

      if (isAllReasonCode) {
        const list = await Promise.all(
          REASON_CODE_TABS.map((rc) =>
            fetchChargesPage({
              page: 1,
              pageSize: BULK_PAGE_SIZE,
              statusFilter: params.statusFilter,
              reasonCode: rc,
            }),
          ),
        );
        allRecords = list.flatMap((r) => r.data ?? []);
      } else {
        const result = await fetchChargesPage({
          page: 1,
          pageSize: BULK_PAGE_SIZE,
          statusFilter: params.statusFilter,
          reasonCode: params.reasonCode,
        });
        allRecords = result.data ?? [];
      }

      // Apply medicaid filter.
      let filtered = allRecords;
      if (params.medicaidFilter === "YES") {
        filtered = allRecords.filter((r: any) => r.IsMedicaidCharge === true);
      } else if (params.medicaidFilter === "NO") {
        filtered = allRecords.filter((r: any) => r.IsMedicaidCharge !== true);
      }

      // Sort by Id descending for consistent ordering.
      filtered.sort((a: any, b: any) => Number(b?.Id ?? 0) - Number(a?.Id ?? 0));

      // Client-side pagination.
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
      const safePage = Math.max(1, Math.min(params.page, totalPages));
      const start = (safePage - 1) * params.pageSize;
      const data = filtered.slice(start, start + params.pageSize);

      return { data, total, page: safePage, pageSize: params.pageSize, totalPages };
    },
  });

  const paginatedData = chargesResponse?.data ?? [];
  const totalItems = chargesResponse?.total ?? 0;
  const totalPages = chargesResponse?.totalPages ?? 0;
  const effectivePage = chargesResponse?.page ?? currentPage;
  const effectivePageSize = chargesResponse?.pageSize ?? itemsPerPage;
  const startIndex = (effectivePage - 1) * effectivePageSize;
  const endIndex = startIndex + paginatedData.length;

  const handlePageChange = (page: number) => {
    setCurrentPage(Math.max(1, Math.min(page, totalPages)));
  };

  const handleItemsPerPageChange = (value: string) => {
    setItemsPerPage(Number(value));
    setCurrentPage(1);
  };

  const handleReasonCodeChange = (next: string) => {
    const upper = next.toUpperCase();
    if (!(REASON_CODE_FILTERS as readonly string[]).includes(upper)) return;
    const nextReasonCode = upper as ReasonCodeFilter;
    setReasonCode(nextReasonCode);
    setCurrentPage(1);

    const pathname = location.includes("?") ? location.split("?")[0] : location;
    const query = location.includes("?") ? location.split("?")[1] : "";
    const params = new URLSearchParams(query);
    if (nextReasonCode === "ALL") {
      params.delete("reasonCode");
      params.delete("reasoncode");
      const qs = params.toString();
      navigate(qs ? `${pathname}?${qs}` : pathname);
    } else {
      params.set("reasonCode", nextReasonCode);
      params.delete("reasoncode");
      navigate(`${pathname}?${params.toString()}`);
    }
  };

  const handleViewDetails = (id: number) => {
    navigate(`/charges/${id}`);
  };

  const handleViewTimeline = (id: number) => {
    navigate(`/charges/${id}/timeline`);
  };

  const formatMmDdYyyy = (value: unknown): string | null => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(d.getTime())) return null;
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const yyyy = String(d.getFullYear());
    return `${mm}/${dd}/${yyyy}`;
  };

  const formatYyyyMmDd = (value: unknown): string | null => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(d.getTime())) return null;
    const yyyy = String(d.getFullYear());
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  const handleAction = async (action: string, id: number) => {
    const charge = paginatedData.find((c: ChargeReportData) => (c as any).Id === id);
    if (!charge) return;

    if (action === "Edit") {
      setSelectedCharge(charge);
      setIsEditOpen(true);
      return;
    }

    if (action === "Start Now") {
      try {
        // Fetch full charge details so we can pick up policy no + DOB.
        const chargeRes = await fetch(`/api/charges/${id}`, { credentials: "include" });
        if (!chargeRes.ok) {
          const text = (await chargeRes.text()) || chargeRes.statusText;
          throw new Error(text);
        }
        const full = (await chargeRes.json()) as any;

        const medicaidBillingNumber =
          (full?.PrimaryPolicyNo ?? full?.SecondaryPolicyNo ?? "").toString().trim();
        const dateOfBirth = formatMmDdYyyy(full?.DOB);
        const dos = formatMmDdYyyy(full?.DosDate);
        const companyName = (full?.InsuranceCompanyName ?? "").toString().trim();

        if (!medicaidBillingNumber || !dateOfBirth || !dos || !companyName) {
          toast({
            title: "Missing required data",
            description:
              "Policy No, DOB, DOS, and Company Name are required to run availability check.",
            variant: "destructive",
          });
          return;
        }

        const billingId = full?.BillingID != null ? String(full.BillingID).trim() : "";
        if (!billingId) {
          toast({
            title: "Missing Billing ID",
            description: "This charge must have a Billing ID for the insurance policy step.",
            variant: "destructive",
          });
          return;
        }

        const billingCharge = {
          BillingID: billingId,
          PatientId: full?.PatientId != null ? full.PatientId : null,
          ChargePrimaryCompanyId: full?.ChargePrimaryCompanyId ?? null,
          PrimaryInsuranceCompanyId: full?.PrimaryInsuranceCompanyId ?? null,
          InsuranceCompanyId: full?.InsuranceCompanyId ?? null,
          PrimaryPolicyNo: full?.PrimaryPolicyNo ?? null,
          DosDate: full?.DosDate ?? null,
          FirstName: full?.FirstName ?? null,
          LastName: full?.LastName ?? null,
          DOB: full?.DOB ?? null,
          PrimaryPolicyHolderDOB: full?.PrimaryPolicyHolderDOB ?? null,
          PatientPhone: full?.PatientPhone ?? null,
        };

        const availabilityRes = await fetch("/api/medicate-availability-check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            chargesReportDataId: id,
            billingCharge,
            medicateSearch: {
              medicaidBillingNumber,
              dateOfBirth,
              fromDos: dos,
              toDos: dos,
              companyName,
            },
          }),
        });

        const availabilityJson = (await availabilityRes.json().catch(async () => {
          const t = await availabilityRes.text();
          throw new Error(t || availabilityRes.statusText);
        })) as any;
        if (!availabilityRes.ok) {
          throw new Error(JSON.stringify(availabilityJson));
        }

        // Add timeline step notes (avoid storing PHI in notes).
        await fetch(`/api/charges/${id}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            noteCategoryName: "Task Timeline",
            note: "Step: Started",
          }),
        });
        if (availabilityJson?.ticket?.ticketNumber) {
          await fetch(`/api/charges/${id}/notes`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              noteCategoryName: "System Ticket",
              note: `ticketNumber=${availabilityJson.ticket.ticketNumber}\nstatus=${availabilityJson.ticket.status}\nautomationStatus=${availabilityJson.ticket.automationStatus}`,
            }),
          }).catch(() => {});
        }
        await fetch(`/api/charges/${id}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            noteCategoryName: "Task Timeline",
            note: "Step: Availability Check (SUCCESS)",
          }),
        });
        if (availabilityJson?.workflowId || availabilityJson?.temporal?.workflowUrl) {
          await fetch(`/api/charges/${id}/notes`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              noteCategoryName: "Temporal",
              note: `workflowId=${availabilityJson?.workflowId ?? ""}\nworkflowUrl=${availabilityJson?.temporal?.workflowUrl ?? ""}`,
            }),
          }).catch(() => {});
        }

        await fetch(`/api/charges/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ReviewNeeded: true,
            ReviewComments: `Task started on ${new Date().toLocaleDateString()}`,
          }),
        });
        toast({
          title: "Task started",
          description: `Charge #${id} marked as in progress. Availability check succeeded.`,
        });
        refetch();
      } catch {
        await fetch(`/api/charges/${id}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            noteCategoryName: "Task Timeline",
            note: "Step: Availability Check (FAILED)",
          }),
        }).catch(() => {});

        toast({
          title: "Error",
          description: "Failed to start task / availability check",
          variant: "destructive",
        });
      }
      return;
    }

    if (action === "Resubmit Appeal") {
      try {
        await fetch(`/api/charges/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ReviewNeeded: true,
            ReviewComments: `Appeal resubmitted on ${new Date().toLocaleDateString()}`,
            Denial: "Yes",
          }),
        });
        await fetch(`/api/charges/${id}/notes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            noteCategoryName: "Task Timeline",
            note: "Step: Resubmitted",
          }),
        }).catch(() => {});
        toast({
          title: "Appeal Resubmitted",
          description: `Charge #${id} has been flagged for review.`,
        });
        refetch();
      } catch {
        toast({
          title: "Error",
          description: "Failed to resubmit appeal",
          variant: "destructive",
        });
      }
      return;
    }

    toast({
      title: `${action} initiated`,
      description: `Action "${action}" for charge #${id} has been initiated.`,
    });
  };

  const handleExport = async () => {
    try {
      setIsExporting(true);

      const fetchExport = async (rc: string) => {
        const searchParams = new URLSearchParams();
        if (statusFilter !== "all") {
          searchParams.set("status", statusFilter);
        }
        searchParams.set("reasonCode", rc);
        searchParams.set("reasoncode", rc);

        const res = await fetch(`/api/charges/export?${searchParams.toString()}`, {
          credentials: "include",
        });

        if (!res.ok) {
          const text = (await res.text()) || res.statusText;
          throw new Error(text);
        }

        return (await res.json()) as { data: ChargeReportData[]; total: number };
      };

      const exportResponses =
        reasonCode === "ALL"
          ? await Promise.all(REASON_CODE_TABS.map((rc) => fetchExport(rc)))
          : [await fetchExport(reasonCode)];

      const filteredData: ChargeReportData[] = exportResponses.flatMap((r) => r?.data ?? []);

      if (filteredData.length === 0) {
        toast({
          title: "No data to export",
          description: "There are no records matching the current filters.",
        });
        return;
      }

      const allKeys = new Set<string>();
      for (const row of filteredData as any[]) {
        Object.keys(row ?? {}).forEach((key) => allKeys.add(key));
      }
      const headers = Array.from(allKeys);

      const escapeCsv = (value: unknown) => {
        if (value === null || value === undefined) return "";
        const str = String(value);
        if (/[",\n]/.test(str)) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const rows = (filteredData as any[]).map((row) =>
        headers.map((key) => escapeCsv(row?.[key])),
      );

      const csvContent = [headers.map(escapeCsv).join(","), ...rows.map((r) => r.join(","))].join(
        "\n",
      );

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `task-manager-${reasonCode === "ALL" ? "all" : reasonCode}-${date}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      toast({
        title: "Export complete",
        description: `Exported ${filteredData.length} record(s) to CSV.`,
      });
    } catch (error) {
      console.error(error);
      toast({
        title: "Export failed",
        description: "There was a problem exporting charges. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  };

  if (isLoading && chargesResponse === undefined) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-muted-foreground">Loading tasks...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Task Manager</h2>
          <p className="text-muted-foreground">
            {reasonCode === "ALL" ? (
              <>Showing tasks for <span className="font-medium">all reason codes</span>.</>
            ) : (
              <>
                Showing tasks for reason code <span className="font-mono font-medium">{reasonCode}</span>.
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            className="gap-2 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {!isViewer && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExport}
              className="gap-2 cursor-pointer"
              disabled={isExporting}
            >
              {isExporting ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {isExporting ? "Exporting..." : "Export"}
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <Tabs value={reasonCode} onValueChange={handleReasonCodeChange}>
          <div className="space-y-2">
            <div className="text-sm font-medium text-muted-foreground">Filter by</div>
            <TabsList className="w-fit">
              {REASON_CODE_FILTERS.map((code) => (
                <TabsTrigger
                  key={code}
                  value={code}
                  className="cursor-pointer data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-none"
                >
                  {code === "ALL" ? "All" : code}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>

        <div className="space-y-2">
          <div className="text-sm font-medium text-muted-foreground">Is Medicaid Charge</div>
          <div className="flex items-center gap-1 rounded-md bg-muted p-1">
            {(["ALL", "YES", "NO"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => { setMedicaidFilter(opt); setCurrentPage(1); }}
                className={`px-3 py-1 rounded text-sm font-medium transition-colors cursor-pointer ${
                  medicaidFilter === opt
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt === "ALL" ? "All" : opt === "YES" ? "Yes" : "No"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <CardTitle className="text-lg">
              {reasonCode === "ALL" ? `All Records (${totalItems})` : `${reasonCode} Records (${totalItems})`}
              {isFetching ? (
                <RefreshCw
                  className="inline-block h-4 w-4 ml-2 animate-spin align-[-2px] text-muted-foreground"
                  aria-hidden
                />
              ) : null}
            </CardTitle>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v);
                  setCurrentPage(1);
                }}
              >
                <SelectTrigger className="w-full sm:w-[160px] h-9 cursor-pointer">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="all">
                    All Status
                  </SelectItem>
                  <SelectItem className="cursor-pointer" value="paid">
                    Paid Only
                  </SelectItem>
                  <SelectItem className="cursor-pointer" value="denied">
                    Denied Only
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-[80px]">ID</TableHead>
                  <TableHead>Patient</TableHead>
                  <TableHead>DOS</TableHead>
                  <TableHead>Payer</TableHead>
                  <TableHead>CPT</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason Code</TableHead>
                  <TableHead className="whitespace-nowrap">Medicaid</TableHead>
                  <TableHead className="w-[80px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="h-24 text-center text-muted-foreground">
                      {reasonCode === "ALL" ? "No records found." : `No ${reasonCode} records found.`}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedData.map((row: ChargeReportData) => {
                    const r = row as any;
                    const dosLabel = formatYyyyMmDd(r.DosDate) ?? "-";
                    return (
                      <TableRow key={r.Id} data-testid={`row-task-${r.Id}`}>
                        <TableCell className="font-medium">
                          <button
                            type="button"
                            className="text-blue-700 hover:underline underline-offset-4 cursor-pointer"
                            onClick={() => handleViewDetails(r.Id)}
                            title="View details"
                          >
                            #{r.Id}
                          </button>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col">
                            <span className="font-medium text-sm">{r.PatientName || "-"}</span>
                            <span className="text-xs text-muted-foreground">{r.CptCode || "-"}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm tabular-nums whitespace-nowrap">{dosLabel}</TableCell>
                        <TableCell
                          className="text-sm max-w-[150px] truncate"
                          title={r.InsuranceCompanyName || undefined}
                        >
                          {r.InsuranceCompanyName || "-"}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-xs">
                            {r.CptCode || "-"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          ${Number(r.ChargeAmount ?? 0).toFixed(2)}
                        </TableCell>
                        <TableCell>
                          {r.Denial === "Yes" ? (
                            <Badge
                              variant="destructive"
                              className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200 shadow-none"
                            >
                              Denied
                            </Badge>
                          ) : (
                            <Badge
                              variant="default"
                              className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200 shadow-none"
                            >
                              Paid
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="max-w-[180px]">
                          {r.ReasonCode1 ? (
                            <div className="flex flex-col">
                              <span className="font-medium text-xs">{r.ReasonCode1}</span>
                              <span
                                className="text-xs text-muted-foreground truncate"
                                title={r.ReasonCodeDescription || undefined}
                              >
                                {r.ReasonCodeDescription || "-"}
                              </span>
                            </div>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {r.IsMedicaidCharge ? (
                            <Badge
                              variant="outline"
                              className="bg-blue-50 text-blue-700 border-blue-200 shadow-none text-xs"
                            >
                              Yes
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground text-xs">No</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild className="cursor-pointer">
                              <Button
                                variant="ghost"
                                className="h-8 w-8 p-0"
                                data-testid={`button-actions-${r.Id}`}
                              >
                                <span className="sr-only cursor-pointer">Open menu</span>
                                <MoreHorizontal className="h-4 w-4 cursor-pointer" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>Actions</DropdownMenuLabel>
                              <DropdownMenuItem
                                className="cursor-pointer"
                                onClick={() => handleViewDetails(r.Id)}
                              >
                                <Eye className="mr-2 h-4 w-4" />
                                View Details
                              </DropdownMenuItem>
                            <DropdownMenuItem
                              className="cursor-pointer"
                              onClick={() => handleViewTimeline(r.Id)}
                            >
                              <Clock className="mr-2 h-4 w-4" />
                              View Timeline
                            </DropdownMenuItem>
                              {!isViewer && (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => handleAction("Edit", r.Id)}
                                >
                                  <FileEdit className="mr-2 h-4 w-4 cursor-pointer" />
                                  Edit Record
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="cursor-pointer"
                              onClick={() => handleAction("Start Now", r.Id)}
                            >
                              <Play className="mr-2 h-4 w-4" />
                              Start Now
                            </DropdownMenuItem>
                              {r.Denial === "Yes" && !isViewer && (
                                <DropdownMenuItem
                                  className="cursor-pointer"
                                  onClick={() => handleAction("Resubmit Appeal", r.Id)}
                                >
                                  <Send className="mr-2 h-4 w-4 cursor-pointer" />
                                  Resubmit Appeal
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Show</span>
              <Select value={String(itemsPerPage)} onValueChange={handleItemsPerPageChange}>
                <SelectTrigger className="w-[70px] h-8 cursor-pointer">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  {ITEMS_PER_PAGE_OPTIONS.map((option) => (
                    <SelectItem className="cursor-pointer" key={option} value={String(option)}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span>per page</span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-sm text-muted-foreground">
                Showing {totalItems === 0 ? 0 : startIndex + 1} to {Math.min(endIndex, totalItems)} of{" "}
                {totalItems}
              </span>
              <div className="flex items-center gap-1 ml-4">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={currentPage === 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum;
                  if (totalPages <= 5) {
                    pageNum = i + 1;
                  } else if (currentPage <= 3) {
                    pageNum = i + 1;
                  } else if (currentPage >= totalPages - 2) {
                    pageNum = totalPages - 4 + i;
                  } else {
                    pageNum = currentPage - 2 + i;
                  }
                  return (
                    <Button
                      key={pageNum}
                      variant={currentPage === pageNum ? "default" : "outline"}
                      size="icon"
                      className="h-8 w-8 cursor-pointer"
                      onClick={() => handlePageChange(pageNum)}
                    >
                      {pageNum}
                    </Button>
                  );
                })}
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  onClick={() => handlePageChange(currentPage + 1)}
                  disabled={currentPage === totalPages || totalPages === 0}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <EditChargeDialog open={isEditOpen} onOpenChange={setIsEditOpen} charge={selectedCharge} />
    </div>
  );
}

