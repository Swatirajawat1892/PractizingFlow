import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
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

const ITEMS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

export default function ChargesPage() {
  const [, navigate] = useLocation();
  const [searchTerm, setSearchTerm] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [selectedCharge, setSelectedCharge] = useState<ChargeReportData | null>(null);
  const [isEditOpen, setIsEditOpen] = useState(false);

  const { data: charges = [], isLoading, refetch } = useQuery<ChargeReportData[]>({
    queryKey: ["/api/charges"],
  });

  // Filter data
  const filteredData = charges.filter(item => {
    const matchesSearch =
      (item.patientName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.insuranceCompanyName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.cptCode || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (item.reasonCode1 || "").toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "denied" && item.denial === "Yes") ||
      (statusFilter === "paid" && item.denial === "No");

    return matchesSearch && matchesStatus;
  });

  // Pagination calculations
  const totalItems = filteredData.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedData = filteredData.slice(startIndex, endIndex);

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
    const charge = charges.find(c => c.id === id);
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
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reviewNeeded: true,
            reviewComments: `Appeal resubmitted on ${new Date().toLocaleDateString()}`,
            denial: "Yes" // Ensure it stays denied until resolved
          })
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

  const handleExport = () => {
    toast({
      title: "Export started",
      description: "Your data export is being prepared. You'll be notified when it's ready.",
    });
  };

  if (isLoading) {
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
          <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-2">
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport} className="gap-2">
            <Download className="h-4 w-4" />
            Export
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <CardTitle className="text-lg">All Records ({totalItems})</CardTitle>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search patient, payer, CPT..."
                  className="pl-9 h-9"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  data-testid="input-search"
                />
              </div>
              <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setCurrentPage(1); }}>
                <SelectTrigger className="w-full sm:w-[140px] h-9">
                  <Filter className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="paid">Paid Only</SelectItem>
                  <SelectItem value="denied">Denied Only</SelectItem>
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
                  paginatedData.map((row) => (
                    <TableRow key={row.id} data-testid={`row-charge-${row.id}`}>
                      <TableCell className="font-medium">#{row.id}</TableCell>
                      <TableCell>
                        <div className="flex flex-col">
                          <span className="font-medium text-sm">{row.patientName || "-"}</span>
                          <span className="text-xs text-muted-foreground">{row.cptCode || "-"}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{row.dosDate || "-"}</TableCell>
                      <TableCell className="text-sm max-w-[150px] truncate" title={row.insuranceCompanyName || undefined}>
                        {row.insuranceCompanyName || "-"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-xs">
                          {row.cptCode || "-"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        ${Number(row.chargeAmount || 0).toFixed(2)}
                      </TableCell>
                      <TableCell>
                        {row.denial === "Yes" ? (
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
                        {row.reasonCode1 ? (
                          <div className="flex flex-col">
                            <span className="font-medium text-xs">{row.reasonCode1}</span>
                            <span className="text-xs text-muted-foreground truncate" title={row.reasonCodeDescription || undefined}>
                              {row.reasonCodeDescription || "-"}
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" className="h-8 w-8 p-0" data-testid={`button-actions-${row.id}`}>
                              <span className="sr-only">Open menu</span>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuItem onClick={() => handleViewDetails(row.id)}>
                              <Eye className="mr-2 h-4 w-4" />
                              View Details
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleAction("Edit", row.id)}>
                              <FileEdit className="mr-2 h-4 w-4" />
                              Edit Record
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {row.denial === "Yes" && (
                              <DropdownMenuItem onClick={() => handleAction("Resubmit Appeal", row.id)}>
                                <Send className="mr-2 h-4 w-4" />
                                Resubmit Appeal
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {/* Pagination */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Show</span>
              <Select value={String(itemsPerPage)} onValueChange={handleItemsPerPageChange}>
                <SelectTrigger className="w-[70px] h-8">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ITEMS_PER_PAGE_OPTIONS.map((option) => (
                    <SelectItem key={option} value={String(option)}>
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
                  className="h-8 w-8"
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
                      className="h-8 w-8"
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
                  className="h-8 w-8"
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
