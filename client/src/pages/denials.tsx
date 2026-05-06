import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { 
  AlertTriangle, 
  Users, 
  TrendingUp, 
  Clock, 
  FileWarning, 
  RefreshCcw,
  Search,
  Calendar,
  Filter,
  X,
  Eye,
  ChevronLeft,
  ChevronRight,
  Bot,
  Check,
  ChevronsUpDown
} from "lucide-react";
import { AiAssistantDialog } from "@/components/AiAssistantDialog";
import { NoPaymentCharts } from "@/components/dashboard/NoPaymentCharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateOnly } from "@/lib/date";
import { Badge } from "@/components/ui/badge";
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
import { cn } from "@/lib/utils";
import type { ChargeReportData } from "@shared/schema";

interface DenialsSummary {
  actualDenials: { count: number; amount: number };
  patientResponsibility: { count: number; amount: number };
  denialRate: number;
  avgResolutionDays: number;
  topDenialReason: { code: string; description: string; count: number } | null;
  pendingReview: number;
}

interface DenialFilters {
  search: string;
  fromDate: Date | undefined;
  toDate: Date | undefined;
  payer: string;
  status: string;
  severity: string;
  carcCode: string;
  rarcCode: string;
  workedStatus: string;
  showContractualAdjustments: boolean;
  showPatientResponsibility: boolean;
}

// Default date range: last 1 year
const getDefaultDateRange = () => {
  const today = new Date();
  const oneYearAgo = new Date();
  oneYearAgo.setFullYear(today.getFullYear() - 1);
  return { fromDate: oneYearAgo, toDate: today };
};

const defaultDates = getDefaultDateRange();

const WORKED_STATUS_OPTIONS = [
  { value: "", label: "All Statuses" },
  { value: "Worked", label: "Worked" },
  { value: "Unworked", label: "Unworked" },
];

const initialFilters: DenialFilters = {
  search: "",
  fromDate: defaultDates.fromDate,
  toDate: defaultDates.toDate,
  payer: "",
  status: "",
  severity: "",
  carcCode: "",
  rarcCode: "",
  workedStatus: "",
  showContractualAdjustments: false,
  showPatientResponsibility: true,
};

const STATUS_OPTIONS = ["Pending", "Denied", "Appealed", "In Review", "Closed"];
const SEVERITY_OPTIONS = ["High", "Medium", "Low"];

export default function DenialsPage() {
  const [filters, setFilters] = useState<DenialFilters>(initialFilters);
  const [appliedFilters, setAppliedFilters] = useState<DenialFilters>(initialFilters);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [selectedDenial, setSelectedDenial] = useState<ChargeReportData | null>(null);
  const [carcComboboxOpen, setCarcComboboxOpen] = useState(false);
  const [rarcComboboxOpen, setRarcComboboxOpen] = useState(false);
  const [payerComboboxOpen, setPayerComboboxOpen] = useState(false);
  const [workedStatusComboboxOpen, setWorkedStatusComboboxOpen] = useState(false);

  const buildQueryString = (f: DenialFilters, p: number) => {
    const params = new URLSearchParams();
    if (f.search) params.set("search", f.search);
    if (f.fromDate) params.set("fromDate", format(f.fromDate, "yyyy-MM-dd"));
    if (f.toDate) params.set("toDate", format(f.toDate, "yyyy-MM-dd"));
    if (f.payer) params.set("payer", f.payer);
    if (f.status) params.set("status", f.status);
    if (f.severity) params.set("severity", f.severity);
    if (f.carcCode) params.set("carcCode", f.carcCode.replace(/-/g, ""));
    if (f.rarcCode) params.set("rarcCode", f.rarcCode);
    if (f.workedStatus) params.set("workedStatus", f.workedStatus);
    params.set("showContractualAdjustments", String(f.showContractualAdjustments));
    params.set("showPatientResponsibility", String(f.showPatientResponsibility));
    params.set("page", String(p));
    params.set("pageSize", String(pageSize));
    return params.toString();
  };

  const { data: summary, isLoading: summaryLoading } = useQuery<DenialsSummary>({
    queryKey: ["/api/denials/summary", appliedFilters],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (appliedFilters.fromDate) params.set("fromDate", format(appliedFilters.fromDate, "yyyy-MM-dd"));
      if (appliedFilters.toDate) params.set("toDate", format(appliedFilters.toDate, "yyyy-MM-dd"));
      if (appliedFilters.payer) params.set("payer", appliedFilters.payer);
      if (appliedFilters.status) params.set("status", appliedFilters.status);
      if (appliedFilters.carcCode) params.set("carcCode", appliedFilters.carcCode.replace(/-/g, ""));
      if (appliedFilters.rarcCode) params.set("rarcCode", appliedFilters.rarcCode);
      if (appliedFilters.workedStatus ) params.set("workedStatus", appliedFilters.workedStatus);
      params.set("showContractualAdjustments", String(appliedFilters.showContractualAdjustments));
      params.set("showPatientResponsibility", String(appliedFilters.showPatientResponsibility));
      const res = await fetch(`/api/denials/summary?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch summary");
      return res.json();
    },
  });

  const { data: denialsData, isLoading: denialsLoading } = useQuery<{
    data: ChargeReportData[];
    total: number;
    page: number;
    pageSize: number;
  }>({
    queryKey: ["/api/denials/search", appliedFilters, page],
    queryFn: async () => {
      const res = await fetch(`/api/denials/search?${buildQueryString(appliedFilters, page)}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch denials");
      return res.json();
    },
  });

  const { data: payers } = useQuery<string[]>({
    queryKey: ["/api/payers"],
  });

  const { data: carcs } = useQuery<{ carcCode: string; description: string }[]>({
    queryKey: ["/api/carc/all"],
  });

  const { data: rarcs } = useQuery<{ rarcCode: string; description: string }[]>({
    queryKey: ["/api/rarc"],
  });

  

  const { data: chargesData } = useQuery<{
    data: ChargeReportData[];
    total: number    
  }>({
    queryKey: ["/api/nopayments/search", appliedFilters, page],
    queryFn: async () => {
      const res = await fetch(`/api/nopayments/search?${buildQueryString(appliedFilters, page)}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch denials");
      return res.json();
    },
  });

  const { data: chargesNoPostedpayment } = useQuery<{
    data: ChargeReportData[];
    total: number    
  }>({
    queryKey: ["/api/nopaymentsposted/search", appliedFilters, page],
    queryFn: async () => {
      const res = await fetch(`/api/nopaymentsposted/search?${buildQueryString(appliedFilters, page)}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch denials");
      return res.json();
    },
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

  const totalPages = Math.ceil((denialsData?.total || 0) / pageSize);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  };

  const getTotalDueAmount = (records?: ChargeReportData[]) => {
    if (!records || records.length === 0) return 0;
    return records.reduce((sum, curr) => sum + Number((curr as any).DueAmount ?? 0), 0);
  };

  const getAgingBadgeVariant = (aging: string | null) => {
    if (!aging) return "secondary";
    if (aging.includes("0-30")) return "default";
    if (aging.includes("31-60")) return "secondary";
    if (aging.includes("61-90")) return "outline";
    return "destructive";
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Denials Workbench</h1>
          <p className="text-muted-foreground mt-1">Track, analyze, and resolve claim denials</p>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <Card className="bg-gradient-to-br from-red-50 to-red-100 dark:from-red-950/20 dark:to-red-900/20 border-red-200 dark:border-red-800">
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Actual Denials</p>
              <AlertTriangle className="h-4 w-4 text-red-500" />
            </div>
            <p className="text-2xl font-bold mt-1" data-testid="stat-actual-denials">
              {summary?.actualDenials.count || 0}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatCurrency(summary?.actualDenials.amount || 0)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Patient Resp</p>
              <Badge variant="outline" className="text-xs">PR</Badge>
            </div>
            <p className="text-2xl font-bold mt-1" data-testid="stat-patient-resp">
              {summary?.patientResponsibility.count || 0}
            </p>
            <p className="text-xs text-muted-foreground">
              {formatCurrency(summary?.patientResponsibility.amount || 0)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Denial Rate</p>
              <TrendingUp className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="text-2xl font-bold mt-1" data-testid="stat-denial-rate">
              {summary?.denialRate || 0}%
            </p>
            <p className="text-xs text-muted-foreground">Of total claims</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Avg Resolution Days</p>
              <Clock className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="text-2xl font-bold mt-1" data-testid="stat-avg-days">
              {summary?.avgResolutionDays || 0}
            </p>
            <p className="text-xs text-muted-foreground">Days to resolve</p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Top Denial Reason</p>
              <FileWarning className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="text-lg font-bold mt-1 truncate" data-testid="stat-top-reason">
              {summary?.topDenialReason?.code || "-"}
            </p>
            <p className="text-xs text-muted-foreground truncate">
              {summary?.topDenialReason?.description?.substring(0, 30) || "Most common issue"}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-muted-foreground">Pending Review</p>
              <RefreshCcw className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="text-2xl font-bold mt-1" data-testid="stat-pending-review">
              {summary?.pendingReview || 0}
            </p>
            <p className="text-xs text-muted-foreground">Require attention</p>
          </CardContent>
        </Card>
      </div>

      {/* No Payment Charts - Monthly breakdown */}
      <NoPaymentCharts
        data={chargesData?.data || []}
        header="Monthly Denial Trend"
        cardDescription=""
        totalSum={getTotalDueAmount(chargesData?.data)}
      />
      <NoPaymentCharts
        data={chargesNoPostedpayment?.data || []}
        header="Monthly No-Payment Posted"
        cardDescription=""
        totalSum={getTotalDueAmount(chargesNoPostedpayment?.data)}
      />

      {/* Advanced Filters */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4" />
            <CardTitle className="text-lg">Advanced Filters</CardTitle>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-1">
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by claim ID, patient, or CARC/RARC..."
                  className="pl-9"
                  value={filters.search}
                  onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                  data-testid="input-search"
                />
              </div>
            </div>

            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full justify-start text-left font-normal cursor-pointer" data-testid="button-from-date">
                  <Calendar className="mr-2 h-4 w-4 cursor-pointer" />
                  {filters.fromDate ? format(filters.fromDate, "PP") : "From Date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 cursor-pointer">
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
                <Button variant="outline" className="w-full justify-start text-left font-normal cursor-pointer" data-testid="button-to-date">
                  <Calendar className="mr-2 h-4 w-4" />
                  {filters.toDate ? format(filters.toDate, "PP") : "To Date"}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0 cursor-pointer">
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
                  data-testid="select-payer"
                >
                  <span className="truncate text-left flex-1 min-w-0">
                    {filters.payer === "" || filters.payer === "all"
                      ? "All Payers"
                      : filters.payer}
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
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
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            filters.payer === "" || filters.payer === "all"
                              ? "opacity-100"
                              : "opacity-0"
                          )}
                        />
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
                          <Check
                            className={cn(
                              "mr-2 h-4 w-4",
                              filters.payer === p ? "opacity-100" : "opacity-0"
                            )}
                          />
                          {p}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>

            <Select value={filters.status} onValueChange={(v) => setFilters({ ...filters, status: v === "all" ? "" : v })}>
              <SelectTrigger data-testid="select-status" className="cursor-pointer">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                {STATUS_OPTIONS.map((s) => (
                  <SelectItem className="cursor-pointer" key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            <Select value={filters.severity} onValueChange={(v) => setFilters({ ...filters, severity: v === "all" ? "" : v })}>
              <SelectTrigger data-testid="select-severity" className="cursor-pointer">
                <SelectValue placeholder="All Severities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem className="cursor-pointer" value="all">All Severities</SelectItem>
                {SEVERITY_OPTIONS.map((s) => (
                  <SelectItem className="cursor-pointer" key={s} value={s}>{s}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Popover open={carcComboboxOpen} onOpenChange={setCarcComboboxOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={carcComboboxOpen}
                  className="w-full justify-between cursor-pointer min-w-0"
                  data-testid="select-carc"
                >
                  <span className="truncate text-left flex-1 min-w-0">
                    {filters.carcCode === "" || filters.carcCode === "all"
                      ? "All CARC Codes"
                      : carcs?.find((c) => c.carcCode === filters.carcCode)
                        ? `${carcs.find((c) => c.carcCode === filters.carcCode)?.carcCode} - ${carcs.find((c) => c.carcCode === filters.carcCode)?.description?.substring(0, 30)}`
                        : "CARC Code"}
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[300px] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search CARC codes..." />
                  <CommandList>
                    <CommandEmpty>No CARC code found.</CommandEmpty>
                    <CommandGroup>
                      <CommandItem
                        value="all"
                        onSelect={() => {
                          setFilters({ ...filters, carcCode: "" });
                          setCarcComboboxOpen(false);
                        }}
                        className="cursor-pointer"
                      >
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            filters.carcCode === "" || filters.carcCode === "all"
                              ? "opacity-100"
                              : "opacity-0"
                          )}
                        />
                        All CARC Codes
                      </CommandItem>
                      {carcs?.map((c) => (
                        <CommandItem
                          key={c.carcCode}
                          value={`${c.carcCode} ${c.description || ""}`}
                          onSelect={() => {
                            setFilters({ ...filters, carcCode: c.carcCode });
                            setCarcComboboxOpen(false);
                          }}
                          className="cursor-pointer"
                        >
                          <Check
                            className={cn(
                              "mr-2 h-4 w-4",
                              filters.carcCode === c.carcCode
                                ? "opacity-100"
                                : "opacity-0"
                            )}
                          />
                          {c.carcCode} - {c.description?.substring(0, 30)}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>

            <Popover open={rarcComboboxOpen} onOpenChange={setRarcComboboxOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={rarcComboboxOpen}
                  className="w-full justify-between cursor-pointer min-w-0"
                  data-testid="select-rarc"
                >
                  <span className="truncate text-left flex-1 min-w-0">
                    {filters.rarcCode === "" || filters.rarcCode === "all"
                      ? "All RARC Codes"
                      : rarcs?.find((r) => r.rarcCode === filters.rarcCode)
                        ? `${rarcs.find((r) => r.rarcCode === filters.rarcCode)?.rarcCode} - ${rarcs.find((r) => r.rarcCode === filters.rarcCode)?.description?.substring(0, 30)}`
                        : "RARC Code"}
                  </span>
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[300px] p-0" align="start">
                <Command>
                  <CommandInput placeholder="Search RARC codes..." />
                  <CommandList>
                    <CommandEmpty>No RARC code found.</CommandEmpty>
                    <CommandGroup>
                      <CommandItem
                        value="all"
                        onSelect={() => {
                          setFilters({ ...filters, rarcCode: "" });
                          setRarcComboboxOpen(false);
                        }}
                        className="cursor-pointer"
                      >
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            filters.rarcCode === "" || filters.rarcCode === "all"
                              ? "opacity-100"
                              : "opacity-0"
                          )}
                        />
                        All RARC Codes
                      </CommandItem>
                      {rarcs?.map((r) => (
                        <CommandItem
                          key={r.rarcCode}
                          value={`${r.rarcCode} ${r.description || ""}`}
                          onSelect={() => {
                            setFilters({ ...filters, rarcCode: r.rarcCode });
                            setRarcComboboxOpen(false);
                          }}
                          className="cursor-pointer"
                        >
                          <Check
                            className={cn(
                              "mr-2 h-4 w-4",
                              filters.rarcCode === r.rarcCode
                                ? "opacity-100"
                                : "opacity-0"
                            )}
                          />
                          {r.rarcCode} - {r.description?.substring(0, 30)}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>

            {/* Worked Status combobox */}
            <Popover open={workedStatusComboboxOpen} onOpenChange={setWorkedStatusComboboxOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={workedStatusComboboxOpen}
                  className="w-[160px] justify-between"
                >
                  {WORKED_STATUS_OPTIONS.find((o) => o.value === filters.workedStatus)?.label ?? "All"}
                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[160px] p-0">
                <Command>
                  <CommandInput placeholder="Search status..." />
                  <CommandList>
                    <CommandEmpty>No option found.</CommandEmpty>
                    <CommandGroup>
                      {WORKED_STATUS_OPTIONS.map((option) => (
                        <CommandItem
                          key={option.value}
                          value={option.label}
                          onSelect={() => {
                            setFilters({ ...filters, workedStatus: option.value });
                            setWorkedStatusComboboxOpen(false);
                          }}
                          className="cursor-pointer"
                        >
                          <Check
                            className={cn(
                              "mr-2 h-4 w-4",
                              filters.workedStatus === option.value ? "opacity-100" : "opacity-0"
                            )}
                          />
                          {option.label}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>

            <div className="flex items-center space-x-2">
              <Switch
                id="co45"
                checked={filters.showContractualAdjustments}
                onCheckedChange={(checked) => setFilters({ ...filters, showContractualAdjustments: checked })}
                data-testid="switch-co45"
              />
              <Label htmlFor="co45" className="text-sm">
                <Badge variant="outline" className="mr-1">CO-45</Badge>
                Show Contractual Adjustments
              </Label>
            </div>

            <div className="flex items-center space-x-2">
              <Switch
                id="pr"
                checked={filters.showPatientResponsibility}
                onCheckedChange={(checked) => setFilters({ ...filters, showPatientResponsibility: checked })}
                data-testid="switch-pr"
              />
              <Label htmlFor="pr" className="text-sm">
                <Badge variant="outline" className="mr-1">PR</Badge>
                Show Patient Responsibility
              </Label>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" className="cursor-pointer" onClick={handleClearFilters} data-testid="button-clear-filters">
              <X className="mr-2 h-4 w-4" />
              Clear Filters
            </Button>
            <Button className="cursor-pointer" onClick={handleApplyFilters} data-testid="button-apply-filters">
              Apply Filters
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Denied Claims Table */}
      <Card>
        <CardHeader className="pb-4">
          <div className="flex items-center justify-between">
            <CardTitle>Denied Claims ({denialsData?.total || 0} total)</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          {denialsLoading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : denialsData?.data.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <FileWarning className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>No denied claims found matching your filters.</p>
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
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Adj Codes</TableHead>
                    <TableHead>Denial Bucket</TableHead>
                    <TableHead>Days</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {denialsData?.data.map((denial) => {
                    const d = denial as any;
                    return (
                    <TableRow key={d.Id} data-testid={`row-denial-${d.Id}`}>
                      <TableCell className="font-medium">{d.ClaimId || "-"}</TableCell>
                      <TableCell>{d.PatientName || "-"}</TableCell>
                      <TableCell className="max-w-[150px] truncate">{d.PrimaryInsuranceCompanyName || "-"}</TableCell>
                      <TableCell className="tabular-nums whitespace-nowrap">{formatDateOnly(d.DosDate)}</TableCell>
                      <TableCell className="text-right font-medium text-red-600">
                        {formatCurrency(parseFloat((d.DenialAmount ?? 0).toString()))}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {d.ReasonCode1 && (
                            <Badge variant="secondary" className="text-xs">{d.ReasonCode1}</Badge>
                          )}
                          {d.RemarkCode1 && (
                            <Badge variant="outline" className="text-xs">{d.RemarkCode1}</Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={getAgingBadgeVariant(d.Aging)}>{d.Aging || "-"}</Badge>
                      </TableCell>
                      <TableCell>
                        {d.Aging?.match(/(\d+)/)?.[1] || "-"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={d.ClaimStatus === "Denied" ? "destructive" : "secondary"}>
                          {d.ClaimStatus || "-"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <Link href={`/charges/${d.Id}`}>
                            <Button variant="ghost" size="sm" data-testid={`button-view-${d.Id}`} className="cursor-pointer">
                              <Eye className="h-4 w-4 mr-1" />
                              View
                            </Button>
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setSelectedDenial(denial);
                              setAiDialogOpen(true);
                            }}
                            disabled={!(denial as any).ReasonCode1}
                            title={(denial as any).ReasonCode1 ? "Get AI recommendations" : "No CARC code available"}
                            data-testid={`button-ai-${d.Id}`}
                            className="cursor-pointer"
                          >
                            <Bot className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )})}
                </TableBody>
              </Table>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between mt-4">
                  <p className="text-sm text-muted-foreground">
                    Showing {((page - 1) * pageSize) + 1} to {Math.min(page * pageSize, denialsData?.total || 0)} of {denialsData?.total || 0} results
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={page === 1}
                      data-testid="button-prev-page"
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
                      data-testid="button-next-page"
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

      {/* AI Assistant Dialog */}
      <AiAssistantDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        charge={selectedDenial}
        carcDescription={
          selectedDenial
            ? carcs?.find((c) => c.carcCode === (selectedDenial as any).ReasonCode1)?.description
            : undefined
        }
        rarcDescription={
          selectedDenial
            ? rarcs?.find((r) => r.rarcCode === (selectedDenial as any).RemarkCode1)?.description
            : undefined
        }
      />
    </div>
  );
}
