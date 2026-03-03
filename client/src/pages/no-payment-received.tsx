import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Wallet,
  Search,
  Calendar,
  Filter,
  X,
  Eye,
  ChevronLeft,
  ChevronRight,
  FileWarning,
  FileDown,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { format } from "date-fns";
import type { ChargeReportData } from "@shared/schema";

const getDefaultDateRange = () => {
  const today = new Date();
  const oneYearAgo = new Date();
  oneYearAgo.setFullYear(today.getFullYear() - 1);
  return { fromDate: oneYearAgo, toDate: today };
};

const defaultDates = getDefaultDateRange();

interface Filters {
  search: string;
  fromDate: Date | undefined;
  toDate: Date | undefined;
  payer: string;
}

const initialFilters: Filters = {
  search: "",
  fromDate: defaultDates.fromDate,
  toDate: defaultDates.toDate,
  payer: "",
};

const pageSize = 20;

export default function NoPaymentReceivedPage() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(initialFilters);
  const [page, setPage] = useState(1);
  const [payerComboboxOpen, setPayerComboboxOpen] = useState(false);

  const buildQueryString = (f: Filters, p: number) => {
    const params = new URLSearchParams();
    if (f.search) params.set("search", f.search);
    if (f.fromDate) params.set("fromDate", format(f.fromDate, "yyyy-MM-dd"));
    if (f.toDate) params.set("toDate", format(f.toDate, "yyyy-MM-dd"));
    if (f.payer) params.set("payer", f.payer);
    params.set("page", String(p));
    params.set("pageSize", String(pageSize));
    return params.toString();
  };

  const { data: listData, isLoading } = useQuery<{
    data: ChargeReportData[];
    total: number;
    page: number;
    pageSize: number;
  }>({
    queryKey: ["/api/nopaymentsposted/search", appliedFilters, page],
    queryFn: async () => {
      const res = await fetch(
        `/api/nopaymentsposted/search?${buildQueryString(appliedFilters, page)}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error("Failed to fetch no-payment list");
      return res.json();
    },
  });

  const { data: payers } = useQuery<string[]>({
    queryKey: ["/api/payers"],
  });

  const handleApplyFilters = () => {
    setAppliedFilters({ ...filters });
    setPage(1);
  };

  const handleClearFilters = () => {
    setFilters(initialFilters);
    setAppliedFilters(initialFilters);
    setPage(1);
  };

  const totalPages = Math.ceil((listData?.total ?? 0) / pageSize);

  const formatCurrency = (value: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

  const [isExporting, setIsExporting] = useState(false);

  const handleDownloadExcel = async () => {
    if (!appliedFilters) return;
    setIsExporting(true);
    try {
      const params = new URLSearchParams();
      if (appliedFilters.search) params.set("search", appliedFilters.search);
      if (appliedFilters.fromDate) params.set("fromDate", format(appliedFilters.fromDate, "yyyy-MM-dd"));
      if (appliedFilters.toDate) params.set("toDate", format(appliedFilters.toDate, "yyyy-MM-dd"));
      if (appliedFilters.payer) params.set("payer", appliedFilters.payer);
      params.set("page", "1");
      params.set("pageSize", String(Math.max(listData?.total ?? 0, 1)));
      const res = await fetch(
        `/api/nopaymentsposted/search?${params.toString()}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error("Export failed");
      const json = await res.json();
      const rows = (json.data ?? []) as any[];

      const headers = ["Claim ID", "Patient", "Payer", "Service Date", "Due Amount"];
      const escapeCsv = (v: unknown) => {
        const s = v == null ? "" : String(v).trim();
        if (s.includes(",") || s.includes('"') || s.includes("\n")) return `"${s.replace(/"/g, '""')}"`;
        return s;
      };
      const csvLines = [headers.join(",")];
      for (const r of rows) {
        csvLines.push(
          [
            escapeCsv(r.ClaimId),
            escapeCsv(r.PatientName),
            escapeCsv(r.PrimaryInsuranceCompanyName ?? r.InsuranceCompanyName),
            escapeCsv(r.DosDate),
            escapeCsv(r.DueAmount),
          ].join(",")
        );
      }
      const bom = "\uFEFF";
      const blob = new Blob([bom + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `NoPaymentReceived_${format(new Date(), "yyyy-MM-dd")}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
    } finally {
      setIsExporting(false);
    }
  };

  const totalDueAmount =
    listData?.data?.reduce(
      (sum, row) => sum + Number((row as any).DueAmount ?? 0),
      0
    ) ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">No Payment Received</h1>
          <p className="text-muted-foreground mt-1">
            Charges where payment has not been received (excluding patient responsibility)
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4" />
            <CardTitle className="text-lg">Filters</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-1">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search claim ID, patient..."
                  className="pl-9"
                  value={filters.search}
                  onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                />
              </div>
            </div>

            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full justify-start text-left font-normal cursor-pointer">
                  <Calendar className="mr-2 h-4 w-4" />
                  {filters.fromDate ? format(filters.fromDate, "PP") : "From Date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <CalendarComponent
                  mode="single"
                  selected={filters.fromDate}
                  onSelect={(date) => setFilters({ ...filters, fromDate: date })}
                  initialFocus
                />
              </PopoverContent>
            </Popover>

            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full justify-start text-left font-normal cursor-pointer">
                  <Calendar className="mr-2 h-4 w-4" />
                  {filters.toDate ? format(filters.toDate, "PP") : "To Date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <CalendarComponent
                  mode="single"
                  selected={filters.toDate}
                  onSelect={(date) => setFilters({ ...filters, toDate: date })}
                  initialFocus
                />
              </PopoverContent>
            </Popover>

            <Popover open={payerComboboxOpen} onOpenChange={setPayerComboboxOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={payerComboboxOpen}
                  className="w-full justify-between cursor-pointer min-w-0"
                >
                  <span className="truncate text-left flex-1 min-w-0">
                    {filters.payer === "" || filters.payer === "all"
                      ? "All Payers"
                      : filters.payer}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[300px] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search payers..." />
                  <CommandList>
                    <CommandEmpty>No payer found.</CommandEmpty>
                    <CommandGroup>
                      <CommandItem
                        value="all"
                        onSelect={() => {
                          setFilters({ ...filters, payer: "" });
                          setPayerComboboxOpen(false);
                        }}
                        className="cursor-pointer"
                      >
                        All Payers
                      </CommandItem>
                      {payers?.map((p) => (
                        <CommandItem
                          key={p}
                          value={p}
                          onSelect={() => {
                            setFilters({ ...filters, payer: p });
                            setPayerComboboxOpen(false);
                          }}
                          className="cursor-pointer"
                        >
                          {p}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={handleClearFilters} className="cursor-pointer">
              <X className="mr-2 h-4 w-4" />
              Clear
            </Button>
            <Button onClick={handleApplyFilters} className="cursor-pointer">
              Apply Filters
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <CardTitle>
              No Payment Received ({listData?.total ?? 0} total)
              {listData && listData.total > 0 && (
                <span className="text-sm font-normal text-muted-foreground ml-2">
                  — Due amount on this page: {formatCurrency(totalDueAmount)}
                </span>
              )}
            </CardTitle>
            <Button
              variant="outline"
              size="sm"
              onClick={handleDownloadExcel}
              disabled={isExporting || (listData?.total ?? 0) === 0}
              className="cursor-pointer shrink-0"
            >
              {isExporting ? (
                <>
                  <span className="animate-spin mr-2 inline-block size-4 rounded-full border-2 border-current border-t-transparent" />
                  Exporting...
                </>
              ) : (
                <>
                  <FileDown className="h-4 w-4 mr-2" />
                  Download Excel
                </>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-12">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
            </div>
          ) : !listData?.data?.length ? (
            <div className="text-center py-12 text-muted-foreground">
              <FileWarning className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No records found where payment has not been received.</p>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Claim ID</TableHead>
                    <TableHead>Patient</TableHead>
                    <TableHead>Payer</TableHead>
                    <TableHead>Service Date</TableHead>
                    <TableHead className="text-right">Due Amount</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {listData.data.map((row) => {
                    const r = row as any;
                    return (
                      <TableRow key={r.Id}>
                        <TableCell className="font-medium">{r.ClaimId ?? "-"}</TableCell>
                        <TableCell>{r.PatientName ?? "-"}</TableCell>
                        <TableCell className="max-w-[180px] truncate">
                          {r.PrimaryInsuranceCompanyName ?? r.InsuranceCompanyName ?? "-"}
                        </TableCell>
                        <TableCell>{r.DosDate ?? "-"}</TableCell>
                        <TableCell className="text-right font-medium text-amber-600">
                          {formatCurrency(Number(r.DueAmount ?? 0))}
                        </TableCell>
                        <TableCell className="text-right">
                          <Link href={`/charges/${r.Id}`}>
                            <Button variant="ghost" size="sm" className="cursor-pointer">
                              <Eye className="h-4 w-4 mr-1" />
                              View
                            </Button>
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              {totalPages > 1 && (
                <div className="flex items-center justify-between mt-4">
                  <p className="text-sm text-muted-foreground">
                    Showing {(page - 1) * pageSize + 1} to{" "}
                    {Math.min(page * pageSize, listData?.total ?? 0)} of {listData?.total ?? 0}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page === 1}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Previous
                    </Button>
                    <span className="text-sm">
                      Page {page} of {totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={page === totalPages}
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
