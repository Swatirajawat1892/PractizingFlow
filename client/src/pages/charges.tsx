import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { ChargeReportData } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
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
  Search,
  MoreHorizontal,
  Eye,
  FileEdit,
  Send,
  ChevronLeft,
  ChevronRight,
  Filter,
  Download,
  RefreshCw
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { EditChargeDialog } from "@/components/charges/EditChargeDialog";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateOnly } from "@/lib/date";

const ITEMS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

interface ChargesListResponse {
  data: ChargeReportData[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function ChargesPage() {
  const { isViewer } = usePermissions();
  const [, navigate] = useLocation();
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [statusFilter, setStatusFilter] = useState<string>("denied");
  const [isExporting, setIsExporting] = useState(false);

  const [selectedCharge, setSelectedCharge] = useState<ChargeReportData | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);

  const {
    data: chargesResponse,
    isLoading,
    isFetching,
    refetch,
  } = useQuery<ChargesListResponse>({
    queryKey: ["/api/charges", { page: currentPage, pageSize: itemsPerPage, searchTerm, statusFilter }],
    placeholderData: keepPreviousData,
    queryFn: async ({ queryKey }) => {
      const [, params] = queryKey as [string, { page: number; pageSize: number; searchTerm: string; statusFilter: string }];
      const searchParams = new URLSearchParams();
      searchParams.set("page", String(params.page));
      searchParams.set("pageSize", String(params.pageSize));
      if (params.searchTerm.trim()) {
        searchParams.set("search", params.searchTerm.trim());
      }
      if (params.statusFilter !== "all") {
        searchParams.set("status", params.statusFilter);
      }

      const res = await fetch(`/api/charges?${searchParams.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) {
        const text = (await res.text()) || res.statusText;
        throw new Error(text);
      }
      return res.json() as Promise<ChargesListResponse>;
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

  const handleViewDetails = (id: number) => {
    navigate(`/charges/${id}`);
  };

  const handleAction = async (action: string, id: number) => {
    const charge = paginatedData.find((c: ChargeReportData) => (c as any).Id === id);
    if (!charge) return;

    if (action === "Edit") {
      setSelectedCharge(charge);
      setIsEditOpen(true);
      return;
    }

    if (action === "Resubmit Appeal") {
      // Direct API call for appeal
      try {
        await fetch(`/api/charges/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ReviewNeeded: true,
            ReviewComments: `Appeal resubmitted on ${new Date().toLocaleDateString()}`,
            Denial: "Yes", // Ensure it stays denied until resolved
          }),
        });
        toast({
          title: "Appeal Resubmitted",
          description: `Charge #${id} has been flagged for review.`,
        });
        refetch();
      } catch (e) {
        toast({
          title: "Error",
          description: "Failed to resubmit appeal",
          variant: "destructive"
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

      const searchParams = new URLSearchParams();
      if (searchTerm.trim()) {
        searchParams.set("search", searchTerm.trim());
      }
      if (statusFilter !== "all") {
        searchParams.set("status", statusFilter);
      }

      const res = await fetch(`/api/charges/export?${searchParams.toString()}`, {
        credentials: "include",
      });

      if (!res.ok) {
        const text = (await res.text()) || res.statusText;
        throw new Error(text);
      }

      const exportResponse = (await res.json()) as { data: ChargeReportData[]; total: number };
      const filteredData: ChargeReportData[] = exportResponse?.data ?? [];

      // Export all filtered rows (not just current page)
      if (filteredData.length === 0) {
        toast({
          title: "No data to export",
          description: "There are no records matching the current filters.",
        });
        return;
      }

      // Build headers dynamically from all keys so we export every field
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

      const csvContent =
        [headers.map(escapeCsv).join(","), ...rows.map((r) => r.join(","))].join("\n");

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const date = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `charges-${date}.csv`);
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

  // Only full-page spinner on first load. When search/filters change, keepPreviousData avoids
  // unmounting the page (which felt like a full refresh on every keystroke).
  if (isLoading && chargesResponse === undefined) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading charges...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Charges & Denials</h2>
          <p className="text-muted-foreground">
            Manage and track all medical charges and denial claims.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-2 cursor-pointer">
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {
            !isViewer && (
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
          )
          }
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <CardTitle className="text-lg">
              All Records ({totalItems})
              {isFetching ? (
                <RefreshCw className="inline-block h-4 w-4 ml-2 animate-spin align-[-2px] text-muted-foreground" aria-hidden />
              ) : null}
            </CardTitle>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  type="search"
                  placeholder="Search patient, payer, CPT..."
                  className="pl-9 h-9"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  autoComplete="off"
                  data-testid="input-search"
                />
              </div>
              <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setCurrentPage(1); }}>
                <SelectTrigger className="w-full sm:w-[140px] h-9 cursor-pointer">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="all">All Status</SelectItem>
                  <SelectItem className="cursor-pointer" value="paid">Paid Only</SelectItem>
                  <SelectItem className="cursor-pointer" value="denied">Denied Only</SelectItem>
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
                  <TableHead className="w-[80px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedData.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="h-24 text-center text-muted-foreground">
                      {searchTerm || statusFilter !== "all"
                        ? "No records match your search criteria."
                        : "No charge records found."}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedData.map((row: ChargeReportData) => {
                    const r = row as any;
                    return (
                    <TableRow key={r.Id} data-testid={`row-charge-${r.Id}`}>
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
                      <TableCell className="text-sm tabular-nums whitespace-nowrap">
                        {formatDateOnly(r.DosDate)}
                      </TableCell>
                      <TableCell className="text-sm max-w-[150px] truncate" title={r.InsuranceCompanyName || undefined}>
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
                          <Badge variant="destructive" className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200 shadow-none">
                            Denied
                          </Badge>
                        ) : (
                          <Badge variant="default" className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200 shadow-none">
                            Paid
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[180px]">
                        {r.ReasonCode1 ? (
                          <div className="flex flex-col">
                            <span className="font-medium text-xs">{r.ReasonCode1}</span>
                            <span className="text-xs text-muted-foreground truncate" title={r.ReasonCodeDescription || undefined}>
                              {r.ReasonCodeDescription || "-"}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu >
                          <DropdownMenuTrigger asChild className="cursor-pointer">
                            <Button variant="ghost" className="h-8 w-8 p-0" data-testid={`button-actions-${r.Id}`}>
                              <span className="sr-only cursor-pointer">Open menu</span>
                              <MoreHorizontal className="h-4 w-4 cursor-pointer" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuItem className="cursor-pointer" onClick={() => handleViewDetails(r.Id)}>
                              <Eye className="mr-2 h-4 w-4" />
                              View Details
                            </DropdownMenuItem>
                            {!isViewer && (
                            <DropdownMenuItem className="cursor-pointer" onClick={() => handleAction("Edit", r.Id)}>
                                <FileEdit className="mr-2 h-4 w-4 cursor-pointer" />
                                Edit Record
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            {r.Denial === "Yes" && !isViewer && (
                              <DropdownMenuItem className="cursor-pointer" onClick={() => handleAction("Resubmit Appeal", r.Id)}>
                                <Send className="mr-2 h-4 w-4 cursor-pointer" />
                                Resubmit Appeal
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  )})
                )}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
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
                Showing {totalItems === 0 ? 0 : startIndex + 1} to {Math.min(endIndex, totalItems)} of {totalItems}
              </span>
              <div className="flex items-center gap-1 ml-4">
                <Button
                  variant="outline"
                  size="icon"
                  className="h-8 w-8 cursor-pointer"
                  onClick={() => handlePageChange(currentPage - 1)}
                  disabled={currentPage === 1}
                  data-testid="button-prev-page"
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
                      data-testid={`button-page-${pageNum}`}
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
                  data-testid="button-next-page"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <EditChargeDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        charge={selectedCharge}
      />
    </div>
  );
}
