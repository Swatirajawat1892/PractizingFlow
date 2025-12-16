import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  Filter,
  AlertTriangle,
  CheckCircle,
  XCircle,
  Info,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import type { DenialRule, Carc, Rarc } from "@shared/schema";

type DenialRulesApiResponse = {
  data: DenialRule[];
  total: number;
  page: number;
  pageSize: number;
  denialCount: number;
  nonDenialCount: number;
  inactiveCount: number;
};

const CATEGORIES = [
  "Contractual Adjustment",
  "Medical Necessity",
  "Authorization Required",
  "Coding Error",
  "Timely Filing",
  "Duplicate Claim",
  "Patient Responsibility",
  "Coordination of Benefits",
  "Non-Covered Service",
  "Other"
];

const GROUP_CODES = [
  { code: "CO", label: "Contractual Obligation" },
  { code: "PR", label: "Patient Responsibility" },
  { code: "PI", label: "Payer Initiated" },
  { code: "OA", label: "Other Adjustment" },
  { code: "CR", label: "Correction/Reversal" },
];

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export default function DenialRulesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDenialOnly, setFilterDenialOnly] = useState<boolean | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  
  // Dialog state
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<DenialRule | null>(null);
  const [ruleForm, setRuleForm] = useState({
    carcCode: "",
    rarcCode: "",
    groupCode: "",
    isDenial: true,
    category: "",
    priority: 0,
    notes: "",
    isActive: true,
  });
  
  // Delete confirmation
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DenialRule | null>(null);
  const [updatingRuleIds, setUpdatingRuleIds] = useState<Set<number>>(new Set());

  // Queries
  const {
    data: rulesResponse,
    isLoading: rulesLoading,
  } = useQuery<DenialRulesApiResponse>({
    queryKey: [
      "/api/denial-rules",
      { page, pageSize, searchQuery, filterDenialOnly, filterCategory },
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      const trimmedSearch = searchQuery.trim();
      if (trimmedSearch) {
        params.set("search", trimmedSearch);
      }
      if (filterDenialOnly === null) {
        params.set("denial", "all");
      } else {
        params.set("denial", filterDenialOnly ? "denial" : "non-denial");
      }
      if (filterCategory) {
        params.set("category", filterCategory);
      }

      const res = await apiRequest(
        "GET",
        `/api/denial-rules?${params.toString()}`,
      );
      return res.json();
    },
  });

  const rules: DenialRule[] = rulesResponse?.data ?? [];
  const totalRules = rulesResponse?.total ?? 0;
  const denialCount = rulesResponse?.denialCount ?? 0;
  const nonDenialCount = rulesResponse?.nonDenialCount ?? 0;
  const inactiveCount = rulesResponse?.inactiveCount ?? 0;

  const totalPages =
    totalRules > 0 ? Math.ceil(totalRules / pageSize) : 0;
  const startIndex = (page - 1) * pageSize;

  const { data: carcs = [] } = useQuery<Carc[]>({
    queryKey: ["/api/carc"],
  });

  const { data: rarcs = [] } = useQuery<Rarc[]>({
    queryKey: ["/api/rarc"],
  });

  // Mutations
  const createRuleMutation = useMutation({
    mutationFn: async (data: typeof ruleForm) => {
      const res = await apiRequest("POST", "/api/denial-rules", {
        ...data,
        rarcCode: data.rarcCode || null,
        groupCode: data.groupCode || null,
        category: data.category || null,
        notes: data.notes || null,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/denial-rules"] });
      toast({ title: "Success", description: "Denial rule created successfully." });
      setDialogOpen(false);
      resetForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const updateRuleMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: Partial<typeof ruleForm> }) => {
      const res = await apiRequest("PATCH", `/api/denial-rules/${id}`, {
        ...data,
        rarcCode: data.rarcCode || null,
        groupCode: data.groupCode || null,
        category: data.category || null,
        notes: data.notes || null,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/denial-rules"] });
      toast({ title: "Success", description: "Denial rule updated successfully." });
      setDialogOpen(false);
      resetForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/denial-rules/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/denial-rules"] });
      toast({ title: "Success", description: "Denial rule deleted successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const toggleDenialMutation = useMutation({
    mutationFn: async ({ id, isDenial }: { id: number; isDenial: boolean }) => {
      const res = await apiRequest("PATCH", `/api/denial-rules/${id}`, { isDenial });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/denial-rules"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Helper functions
  const resetForm = () => {
    setRuleForm({
      carcCode: "",
      rarcCode: "",
      groupCode: "",
      isDenial: true,
      category: "",
      priority: 0,
      notes: "",
      isActive: true,
    });
    setEditingRule(null);
  };

  const openEdit = (rule: DenialRule) => {
    setEditingRule(rule);
    setRuleForm({
      carcCode: rule.carcCode,
      rarcCode: rule.rarcCode || "",
      groupCode: rule.groupCode || "",
      isDenial: rule.isDenial,
      category: rule.category || "",
      priority: rule.priority || 0,
      notes: rule.notes || "",
      isActive: rule.isActive,
    });
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (!ruleForm.carcCode) {
      toast({ title: "Error", description: "CARC code is required", variant: "destructive" });
      return;
    }

    if (editingRule) {
      updateRuleMutation.mutate({ id: editingRule.id, data: ruleForm });
    } else {
      createRuleMutation.mutate(ruleForm);
    }
  };

  const handleDelete = () => {
    if (deleteTarget) {
      deleteRuleMutation.mutate(deleteTarget.id);
      setDeleteConfirmOpen(false);
      setDeleteTarget(null);
    }
  };

  const getCarcDescription = (code: string): string => {
    const carc = carcs.find(c => c.carcCode === code);
    return carc?.description || "";
  };

  const getRarcDescription = (code: string): string => {
    const rarc = rarcs.find(r => r.rarcCode === code);
    return rarc?.description || "";
  };

  const handlePageChange = (newPage: number) => {
    if (newPage < 1) return;
    if (totalPages > 0 && newPage > totalPages) return;
    setPage(newPage);
  };

  const handlePageSizeChange = (value: string) => {
    const nextSize = Number(value) || 10;
    setPageSize(nextSize);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">Denial Rules</h1>
          <p className="text-muted-foreground mt-1">
            Configure which CARC+RARC combinations should be classified as denials
          </p>
        </div>
        <Button
          onClick={() => { resetForm(); setDialogOpen(true); }}
          data-testid="button-add-rule"
          className="cursor-pointer"
        >
          <Plus className="mr-2 h-4 w-4" />
          Add Rule
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Denial Rules</p>
                <p className="text-2xl font-bold text-red-600" data-testid="stat-denial-count">{denialCount}</p>
              </div>
              <AlertTriangle className="h-8 w-8 text-red-500 opacity-80" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Non-Denial Rules</p>
                <p className="text-2xl font-bold text-green-600" data-testid="stat-non-denial-count">{nonDenialCount}</p>
              </div>
              <CheckCircle className="h-8 w-8 text-green-500 opacity-80" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-muted-foreground">Inactive Rules</p>
                <p className="text-2xl font-bold text-gray-500" data-testid="stat-inactive-count">{inactiveCount}</p>
              </div>
              <XCircle className="h-8 w-8 text-gray-400 opacity-80" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Filter className="h-5 w-5" />
            Filters
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <Label>Search</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search CARC, RARC, notes..."
                  className="pl-9 cursor-pointer"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  data-testid="input-search"
                />
              </div>
            </div>
            <div>
              <Label>Denial Status</Label>
              <Select
                value={
                  filterDenialOnly === null
                    ? "all"
                    : filterDenialOnly
                    ? "denial"
                    : "non-denial"
                }
                onValueChange={(v) => {
                  setFilterDenialOnly(v === "all" ? null : v === "denial");
                  setPage(1);
                }}
              >
                <SelectTrigger data-testid="select-denial-filter" className="cursor-pointer">
                  <SelectValue placeholder="All" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="all">All Rules</SelectItem>
                  <SelectItem className="cursor-pointer" value="denial">Denials Only</SelectItem>
                  <SelectItem className="cursor-pointer" value="non-denial">Non-Denials Only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Category</Label>
              <Select
                value={filterCategory || "_all"}
                onValueChange={(v) => {
                  setFilterCategory(v === "_all" ? "" : v);
                  setPage(1);
                }}
              >
                <SelectTrigger data-testid="select-category-filter" className="cursor-pointer">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent className="cursor-pointer">
                  <SelectItem className="cursor-pointer" value="_all">All Categories</SelectItem>
                  {CATEGORIES.map(cat => (
                    <SelectItem className="cursor-pointer" key={cat} value={cat}>{cat}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <Button
                variant="outline"
                onClick={() => {
                  setSearchQuery("");
                  setFilterDenialOnly(null);
                  setFilterCategory("");
                  setPage(1);
                }}
                data-testid="button-clear-filters"
                className="cursor-pointer"
              >
                Clear Filters
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Rules Table */}
      <Card>
          <CardHeader>
          <CardTitle>Denial Classification Rules</CardTitle>
          <CardDescription>
            Showing {rules.length} of {totalRules} rules
          </CardDescription>
        </CardHeader>
        <CardContent>
          {rulesLoading ? (
            <div className="flex justify-center py-8">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : totalRules === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              {searchQuery || filterDenialOnly !== null || filterCategory ? (
                <p>No rules match your search criteria.</p>
              ) : (
                <>
                  <AlertTriangle className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No denial rules configured yet.</p>
                  <p className="text-sm mt-2">
                    Click "Add Rule" to create your first denial classification rule.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[100px]">CARC</TableHead>
                    <TableHead className="w-[100px]">RARC</TableHead>
                    <TableHead className="w-[80px]">Group</TableHead>
                    <TableHead className="w-[120px]">Category</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="w-[100px] text-center">Is Denial?</TableHead>
                    <TableHead className="w-[80px] text-center">Active</TableHead>
                    <TableHead className="w-[100px] text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rules.map((rule) => (
                    <TableRow key={rule.id} data-testid={`row-rule-${rule.id}`}>
                      <TableCell className="font-mono font-medium">
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="cursor-help">{rule.carcCode}</span>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs">
                              <p className="font-normal">{getCarcDescription(rule.carcCode) || "No description"}</p>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </TableCell>
                      <TableCell className="font-mono">
                        {rule.rarcCode ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="cursor-help">{rule.rarcCode}</span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-xs">
                                <p className="font-normal">{getRarcDescription(rule.rarcCode) || "No description"}</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <span className="text-muted-foreground text-sm">Any</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {rule.groupCode ? (
                          <Badge variant="outline">{rule.groupCode}</Badge>
                        ) : (
                          <span className="text-muted-foreground text-sm">-</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {rule.category ? (
                          <Badge variant="secondary" className="text-xs">{rule.category}</Badge>
                        ) : (
                          <span className="text-muted-foreground text-sm">-</span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate">
                        {rule.notes ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="cursor-help text-sm text-muted-foreground">{rule.notes}</span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-md">
                                <p>{rule.notes}</p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <span className="text-muted-foreground text-sm">-</span>
                        )}
                      </TableCell>
                      <TableCell className="text-center">
                        <div className="flex items-center justify-center gap-2">
                          {updatingRuleIds.has(rule.id) && (
                            <Loader2 className="h-4 w-4 text-muted-foreground animate-spin" />
                          )}
                          <Switch
                            checked={rule.isDenial}
                            onCheckedChange={(checked) => {
                              setUpdatingRuleIds((prev) => {
                                const next = new Set(prev);
                                next.add(rule.id);
                                return next;
                              });
                              toggleDenialMutation.mutate(
                                { id: rule.id, isDenial: checked },
                                {
                                  onSettled: () => {
                                    setUpdatingRuleIds((prev) => {
                                      const next = new Set(prev);
                                      next.delete(rule.id);
                                      return next;
                                    });
                                  },
                                },
                              );
                            }}
                            disabled={updatingRuleIds.has(rule.id)}
                            data-testid={`switch-denial-${rule.id}`}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant={rule.isActive ? "default" : "secondary"}>
                          {rule.isActive ? "Yes" : "No"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => openEdit(rule)}
                            data-testid={`button-edit-${rule.id}`}
                            className="cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => {
                              setDeleteTarget(rule);
                              setDeleteConfirmOpen(true);
                            }}
                            data-testid={`button-delete-${rule.id}`}
                            className="cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Pagination */}
          {totalRules > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mt-4">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>Show</span>
                <Select
                  value={String(pageSize)}
                  onValueChange={handlePageSizeChange}
                >
                  <SelectTrigger className="w-[70px] h-8 cursor-pointer">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    {PAGE_SIZE_OPTIONS.map((option) => (
                      <SelectItem
                        className="cursor-pointer"
                        key={option}
                        value={String(option)}
                      >
                        {option}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span>per page</span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  Showing {totalRules === 0 ? 0 : startIndex + 1} to{" "}
                  {Math.min(startIndex + rules.length, totalRules)} of{" "}
                  {totalRules}
                </span>
                <div className="flex items-center gap-1 ml-4">
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 cursor-pointer"
                    onClick={() => handlePageChange(page - 1)}
                    disabled={page === 1}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  {Array.from(
                    { length: Math.min(5, totalPages) },
                    (_, i) => {
                      let pageNum: number;
                      if (totalPages <= 5) {
                        pageNum = i + 1;
                      } else if (page <= 3) {
                        pageNum = i + 1;
                      } else if (page >= totalPages - 2) {
                        pageNum = totalPages - 4 + i;
                      } else {
                        pageNum = page - 2 + i;
                      }

                      return (
                        <Button
                          key={pageNum}
                          variant={
                            page === pageNum ? "default" : "outline"
                          }
                          size="icon"
                          className="h-8 w-8 cursor-pointer"
                          onClick={() => handlePageChange(pageNum)}
                        >
                          {pageNum}
                        </Button>
                      );
                    },
                  )}
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8 cursor-pointer"
                    onClick={() => handlePageChange(page + 1)}
                    disabled={page === totalPages || totalPages === 0}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingRule ? "Edit Denial Rule" : "Add Denial Rule"}</DialogTitle>
            <DialogDescription>
              Configure which CARC and RARC code combinations should be classified as denials.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="carcCode">CARC Code *</Label>
                <Select
                  value={ruleForm.carcCode}
                  onValueChange={(v) => setRuleForm({ ...ruleForm, carcCode: v })}
                  disabled={!!editingRule}
                >
                  <SelectTrigger data-testid="select-carc" className="cursor-pointer">
                    <SelectValue placeholder="Select CARC" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[300px] cursor-pointer">
                    {carcs.map(c => (
                      <SelectItem className="cursor-pointer" key={c.carcCode} value={c.carcCode}>
                        <span className="font-mono">{c.carcCode}</span>
                        <span className="text-muted-foreground ml-2 text-xs truncate max-w-[200px]">
                          {c.description.substring(0, 50)}...
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="rarcCode">RARC Code (Optional)</Label>
                <Select
                  value={ruleForm.rarcCode || "_any"}
                  onValueChange={(v) => setRuleForm({ ...ruleForm, rarcCode: v === "_any" ? "" : v })}
                >
                  <SelectTrigger data-testid="select-rarc" className="cursor-pointer">
                    <SelectValue placeholder="Any RARC" />
                  </SelectTrigger>
                  <SelectContent className="max-h-[300px] cursor-pointer">
                    <SelectItem className="cursor-pointer" value="_any">Any RARC</SelectItem>
                    {rarcs.map(r => (
                      <SelectItem className="cursor-pointer" key={r.rarcCode} value={r.rarcCode}>
                        <span className="font-mono">{r.rarcCode}</span>
                        <span className="text-muted-foreground ml-2 text-xs truncate max-w-[200px]">
                          {r.description.substring(0, 50)}...
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="groupCode">Group Code</Label>
                <Select
                  value={ruleForm.groupCode || "_none"}
                  onValueChange={(v) => setRuleForm({ ...ruleForm, groupCode: v === "_none" ? "" : v })}
                >
                  <SelectTrigger data-testid="select-group" className="cursor-pointer">
                    <SelectValue placeholder="Select Group" />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="_none">None</SelectItem>
                    {GROUP_CODES.map(g => (
                      <SelectItem className="cursor-pointer" key={g.code} value={g.code}>
                        <span className="font-mono">{g.code}</span>
                        <span className="text-muted-foreground ml-2 text-xs">- {g.label}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="category">Category</Label>
                <Select
                  value={ruleForm.category || "_none"}
                  onValueChange={(v) => setRuleForm({ ...ruleForm, category: v === "_none" ? "" : v })}
                >
                  <SelectTrigger data-testid="select-category" className="cursor-pointer">
                    <SelectValue placeholder="Select Category" />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="_none">None</SelectItem>
                    {CATEGORIES.map(cat => (
                      <SelectItem className="cursor-pointer" key={cat} value={cat}>{cat}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes</Label>
              <Textarea
                id="notes"
                placeholder="Optional notes about this rule..."
                value={ruleForm.notes}
                onChange={(e) => setRuleForm({ ...ruleForm, notes: e.target.value })}
                rows={2}
                data-testid="input-notes"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <div className="flex items-center gap-2">
                <Switch
                  checked={ruleForm.isDenial}
                  onCheckedChange={(checked) => setRuleForm({ ...ruleForm, isDenial: checked })}
                  data-testid="switch-is-denial"
                />
                <Label className="cursor-pointer">
                  {ruleForm.isDenial ? (
                    <span className="text-red-600 font-medium">Classify as Denial</span>
                  ) : (
                    <span className="text-green-600 font-medium">NOT a Denial</span>
                  )}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch
                  checked={ruleForm.isActive}
                  onCheckedChange={(checked) => setRuleForm({ ...ruleForm, isActive: checked })}
                  data-testid="switch-is-active"
                />
                <Label className="cursor-pointer">Active</Label>
              </div>
            </div>

            {!ruleForm.rarcCode && (
              <div className="flex items-start gap-2 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                <Info className="h-4 w-4 text-blue-500 mt-0.5 flex-shrink-0" />
                <p className="text-sm text-blue-700 dark:text-blue-300">
                  No RARC specified. This rule will apply to <strong>all</strong> combinations with CARC {ruleForm.carcCode || "(not selected)"}.
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setDialogOpen(false); resetForm(); }}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={createRuleMutation.isPending || updateRuleMutation.isPending}
              data-testid="button-save-rule"
              className="cursor-pointer"
            >
              {(createRuleMutation.isPending || updateRuleMutation.isPending) ? "Saving..." : "Save Rule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Denial Rule</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this denial rule for CARC {deleteTarget?.carcCode}
              {deleteTarget?.rarcCode ? ` + RARC ${deleteTarget.rarcCode}` : " (any RARC)"}?
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 cursor-pointer"
              data-testid="button-confirm-delete"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
