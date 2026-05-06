import { useState, useEffect } from "react";
import { useRoute, Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ChargeReportData, CarcRarcAction, Carc, Rarc, CarcGroupRule, CarcRarcLlmCache } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowLeft,
  Calendar,
  DollarSign,
  FileText,
  Building2,
  User,
  AlertCircle,
  CheckCircle,
  Send,
  FileEdit,
  Printer,
  Stethoscope,
  CreditCard,
  ClipboardList,
  Users,
  Activity,
  Clock,
  MessageSquare,
  Save,
  Loader2,
  Zap,
  ChevronRight,
  Lightbulb,
  Bot,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "@/hooks/use-toast";
import { usePermissions } from "@/hooks/usePermissions";
import { formatDateOnly } from "@/lib/date";

function DetailRow({ label, value, className = "" }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-sm text-muted-foreground">{label}</div>
      <div className="font-medium text-sm">{value || "-"}</div>
    </div>
  );
}

function MoneyValue({ amount }: { amount: string | number | null | undefined }) {
  const num = Number(amount || 0);
  return <span>${num.toFixed(2)}</span>;
}

function CodeBadge({ code, description }: { code: string | null | undefined; description?: string | null }) {
  if (!code) return null;
  return (
    <div className="bg-white rounded-md p-3 border">
      <Badge variant="outline" className="font-mono mb-1">{code}</Badge>
      {description && <p className="text-xs text-muted-foreground mt-1">{description}</p>}
    </div>
  );
}

const CLAIM_STATUS_OPTIONS = [
  "Pending",
  "Submitted",
  "In Progress",
  "Approved",
  "Denied",
  "Appealed",
  "Closed",
];

const NOTE_CATEGORY_OPTIONS = [
  "General",
  "Billing",
  "Clinical",
  "Follow-up",
  "Insurance",
  "Patient Communication",
  "Internal",
];

type ChargeNoteRecord = {
  Id: number;
  ChargeReportDataId: number | string;
  NoteCategoryName: string | null;
  Note: string;
  CreatedBy: string;
  CreatedDate: string;
  ModifiedBy?: string | null;
  ModifiedDate?: string | null;
};

export default function ChargeDetailsPage() {
  const { isViewer } = usePermissions();
  const [, params] = useRoute("/charges/:id");
  const chargeId = params?.id;
  const queryClient = useQueryClient();

  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editFormData, setEditFormData] = useState({
    patientName: "",
    firstName: "",
    lastName: "",
    claimStatus: "",
    assignedTo: "",
    reviewNeeded: false,
    reviewComments: "",
  });

  const [noteFormData, setNoteFormData] = useState({
    chargeNote: "",
    noteCategoryName: "",
  });
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [noteErrors, setNoteErrors] = useState<{ note: string; category: string }>({
    note: "",
    category: "",
  });
  const [noteDialogOpen, setNoteDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [noteToDeleteId, setNoteToDeleteId] = useState<number | null>(null);

  const { data: charge, isLoading, error } = useQuery<ChargeReportData>({
    queryKey: [`/api/charges/${chargeId}`],
    enabled: !!chargeId,
  });

  const { data: chargeNotes, isLoading: notesLoading, error: notesError } = useQuery<ChargeNoteRecord[]>({
    queryKey: [`/api/charges/${chargeId}/notes`],
    enabled: !!chargeId,
  });

  interface DenialActionsResponse {
    staticActions: CarcRarcAction[];
    llmCache: CarcRarcLlmCache | null;
    carcInfo: Carc | null;
    rarcInfo: Rarc | null;
    groupRule: CarcGroupRule | null;
  }

  const { data: denialActions, isLoading: actionsLoading, refetch: refetchActions } = useQuery<DenialActionsResponse>({
    queryKey: ["/api/denial-actions", (charge as any)?.ReasonCode1, (charge as any)?.RemarkCode1],
    queryFn: async () => {
      const carcCode = (charge as any)?.ReasonCode1;
      const rarcCode = (charge as any)?.RemarkCode1;
      if (!carcCode) throw new Error("No CARC code");
      const res = await fetch(`/api/denial-actions/${carcCode}/${rarcCode || "none"}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to fetch actions");
      return res.json();
    },
    enabled: !!(charge as any)?.ReasonCode1 && (charge as any)?.Denial === "Yes",
  });

  // State for AI-generated recommendations
  const [aiResponse, setAiResponse] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);

  // Initialize aiResponse from cached data when denial actions load
  useEffect(() => {
    if (denialActions?.llmCache?.llmResponse && !aiResponse) {
      setAiResponse(denialActions.llmCache.llmResponse);
    }
  }, [denialActions?.llmCache]);

  // Mutation for generating AI recommendations
  const generateAiMutation = useMutation({
    mutationFn: async (skipCache: boolean = false) => {
      setAiError(null);
      const res = await fetch('/api/llm/generate-actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          carcCode: (charge as any)?.ReasonCode1,
          rarcCode: (charge as any)?.RemarkCode1,
          carcDescription: denialActions?.carcInfo?.description,
          rarcDescription: denialActions?.rarcInfo?.description,
          cptCode: (charge as any)?.CptCode,
          cptDescription: (charge as any)?.Description,
          icdCodes: [(charge as any)?.ICD1, (charge as any)?.ICD2, (charge as any)?.ICD3, (charge as any)?.ICD4].filter(Boolean),
          modifiers: [(charge as any)?.Mod1, (charge as any)?.Mod2].filter(Boolean),
          placeOfService: (charge as any)?.POS,
          chargeAmount: (charge as any)?.ChargeAmount?.toString(),
          denialAmount: (charge as any)?.DenialAmount?.toString(),
          payerName: (charge as any)?.InsuranceCompanyName,
          skipCache,
        }),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || 'Failed to generate AI recommendations');
      }
      return res.json();
    },
    onSuccess: (data) => {
      setAiResponse(data.response);
      if (data.cached) {
        toast({
          title: "Cached Response",
          description: `Retrieved previously generated recommendations from ${data.model || 'AI cache'}.`,
        });
      } else {
        const timeInfo = data.responseTimeMs ? ` in ${data.responseTimeMs}ms` : '';
        toast({
          title: "AI Recommendations Generated",
          description: `Generated${timeInfo} using ${data.model || 'AI'}`,
        });
      }
      // Refetch to update the llmCache in denialActions
      refetchActions();
    },
    onError: (error: Error) => {
      setAiError(error.message);
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const updateChargeMutation = useMutation({
    mutationFn: async (data: Partial<ChargeReportData>) => {
      const response = await apiRequest("PATCH", `/api/charges/${chargeId}`, data);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/charges/${chargeId}`] });
      toast({
        title: "Success",
        description: "Charge record updated successfully.",
      });
      setEditDialogOpen(false);
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update charge record.",
        variant: "destructive",
      });
    },
  });

  const saveNoteMutation = useMutation({
    mutationFn: async (payload: { id?: number | null; note: string; noteCategoryName: string }) => {
      const body = {
        note: payload.note,
        noteCategoryName: payload.noteCategoryName,
      };

      if (payload.id) {
        const response = await apiRequest("PATCH", `/api/charge-notes/${payload.id}`, body);
        return response.json();
      }

      const response = await apiRequest("POST", `/api/charges/${chargeId}/notes`, body);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/charges/${chargeId}/notes`] });
      setEditingNoteId(null);
      setNoteFormData({ chargeNote: "", noteCategoryName: "" });
      setNoteDialogOpen(false);
      setNoteErrors({ note: "", category: "" });
      toast({
        title: "Note Saved",
        description: "Charge note has been saved successfully.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to save note.",
        variant: "destructive",
      });
    },
  });

  const deleteNoteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/charge-notes/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/charges/${chargeId}/notes`] });
      setDeleteDialogOpen(false);
      setNoteToDeleteId(null);
      toast({
        title: "Note Deleted",
        description: "Charge note has been deleted.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to delete note.",
        variant: "destructive",
      });
    },
  });

  const openEditDialog = () => {
    if (charge) {
      const c = charge as any;
      setEditFormData({
        patientName: c.PatientName || "",
        firstName: c.FirstName || "",
        lastName: c.LastName || "",
        claimStatus: c.ClaimStatus || "",
        assignedTo: c.AssignedTo || "",
        reviewNeeded: c.ReviewNeeded || false,
        reviewComments: c.ReviewComments || "",
      });
      setEditDialogOpen(true);
    }
  };

  const handleEditSubmit = () => {
    // Map camelCase form fields to raw Prisma field names
    updateChargeMutation.mutate({
      PatientName: editFormData.patientName,
      FirstName: editFormData.firstName,
      LastName: editFormData.lastName,
      ClaimStatus: editFormData.claimStatus,
      AssignedTo: editFormData.assignedTo,
      ReviewNeeded: editFormData.reviewNeeded,
      ReviewComments: editFormData.reviewComments,
    } as any);
  };

  const handleSaveNote = () => {
    const errors = { note: "", category: "" };
    let hasError = false;

    if (!noteFormData.chargeNote.trim()) {
      errors.note = "Charge Note is required.";
      hasError = true;
    }

    if (!noteFormData.noteCategoryName || !noteFormData.noteCategoryName.trim()) {
      errors.category = "Note Category is required.";
      hasError = true;
    }

    setNoteErrors(errors);
    if (hasError) return;

    saveNoteMutation.mutate({
      id: editingNoteId ?? undefined,
      note: noteFormData.chargeNote,
      noteCategoryName: noteFormData.noteCategoryName,
    });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading charge details...</p>
        </div>
      </div>
    );
  }

  if (error || !charge) {
    return (
      <div className="space-y-6">
        <Link href="/charges">
          <Button variant="ghost" className="gap-2" data-testid="button-back-charges">
            <ArrowLeft className="h-4 w-4" />
            Back to Charges
          </Button>
        </Link>
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <AlertCircle className="h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium">Charge Not Found</h3>
            <p className="text-muted-foreground mt-1">The requested charge record could not be found.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const c = charge as any;
  const isDenied = c.Denial === "Yes";

  const handleAction = (action: string) => {
    if (action === "Print") {
      if (typeof window !== "undefined") {
        window.print();
      }
      return;
    }

    if (action === "Resubmit Appeal") {
      // Mirror the behavior from the Charges list page:
      // flag the charge for review and keep it marked as denied.
      updateChargeMutation.mutate({
        ReviewNeeded: true,
        ReviewComments: `Appeal resubmitted on ${new Date().toLocaleDateString()}`,
        Denial: "Yes",
      } as any);
      return;
    }

    toast({
      title: `${action} initiated`,
      description: `Action "${action}" for charge #${c.Id} has been initiated.`,
    });
  };

  return (
    <div className="space-y-6">
      {/* Edit Charge Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="sm:max-w-[500px]" data-testid="dialog-edit-charge">
          <DialogHeader>
            <DialogTitle>Edit Charge #{c.Id}</DialogTitle>
            <DialogDescription>
              Make changes to the charge record. Click save when you're done.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="patientName">Patient Name</Label>
              <Input
                id="patientName"
                value={editFormData.patientName}
                onChange={(e) => setEditFormData({ ...editFormData, patientName: e.target.value })}
                data-testid="input-patient-name"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="firstName">First Name</Label>
                <Input
                  id="firstName"
                  value={editFormData.firstName}
                  onChange={(e) => setEditFormData({ ...editFormData, firstName: e.target.value })}
                  data-testid="input-first-name"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="lastName">Last Name</Label>
                <Input
                  id="lastName"
                  value={editFormData.lastName}
                  onChange={(e) => setEditFormData({ ...editFormData, lastName: e.target.value })}
                  data-testid="input-last-name"
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="claimStatus">Claim Status</Label>
              <Select
                value={editFormData.claimStatus}
                onValueChange={(value) => setEditFormData({ ...editFormData, claimStatus: value })}
              >
                <SelectTrigger id="claimStatus" data-testid="select-claim-status">
                  <SelectValue placeholder="Select status" />
                </SelectTrigger>
                <SelectContent>
                  {CLAIM_STATUS_OPTIONS.map((status) => (
                    <SelectItem key={status} value={status} data-testid={`option-status-${status.toLowerCase().replace(' ', '-')}`}>
                      {status}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="assignedTo">Assigned To</Label>
              <Input
                id="assignedTo"
                value={editFormData.assignedTo}
                onChange={(e) => setEditFormData({ ...editFormData, assignedTo: e.target.value })}
                data-testid="input-assigned-to"
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="reviewNeeded"
                checked={editFormData.reviewNeeded}
                onCheckedChange={(checked) =>
                  setEditFormData({ ...editFormData, reviewNeeded: checked === true })
                }
                data-testid="checkbox-review-needed"
              />
              <Label htmlFor="reviewNeeded" className="text-sm font-normal cursor-pointer">
                Review Needed
              </Label>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="reviewComments">Review Comments</Label>
              <Textarea
                id="reviewComments"
                value={editFormData.reviewComments}
                onChange={(e) => setEditFormData({ ...editFormData, reviewComments: e.target.value })}
                placeholder="Enter review comments..."
                rows={3}
                data-testid="textarea-review-comments"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setEditDialogOpen(false)}
              data-testid="button-cancel-edit"
            >
              Cancel
            </Button>
            <Button
              onClick={handleEditSubmit}
              disabled={updateChargeMutation.isPending || isViewer}
              data-testid="button-save-edit"
            >
              {updateChargeMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Note Dialog */}
      <Dialog
        open={noteDialogOpen}
        onOpenChange={(open) => {
          setNoteDialogOpen(open);
          if (!open) {
            setEditingNoteId(null);
            setNoteFormData({ chargeNote: "", noteCategoryName: "" });
            setNoteErrors({ note: "", category: "" });
          }
        }}
      >
        <DialogContent className="sm:max-w-[500px]" data-testid="dialog-charge-note">
          <DialogHeader>
            <DialogTitle>{editingNoteId ? "Update Note" : "Add New Note"}</DialogTitle>
            <DialogDescription>
              {editingNoteId
                ? "Update the selected note for this charge."
                : "Add a new note for this charge."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="noteCategory-modal">Note Category</Label>
              <Select
                value={noteFormData.noteCategoryName || ""}
                onValueChange={(value) => {
                  setNoteFormData({ ...noteFormData, noteCategoryName: value });
                  setNoteErrors((prev) => ({ ...prev, category: "" }));
                }
                }
              >
                <SelectTrigger id="noteCategory-modal" data-testid="select-note-category-modal" className="cursor-pointer">
                  <SelectValue placeholder="Select category" className="cursor-pointer" />
                </SelectTrigger>
                <SelectContent>
                  {NOTE_CATEGORY_OPTIONS.map((category) => (
                    <SelectItem
                      key={category}
                      value={category}
                      data-testid={`option-category-modal-${category
                        .toLowerCase()
                        .replace(" ", "-")}`}
                      className="cursor-pointer"
                    >
                      {category}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {noteErrors.category && (
                <p className="text-xs text-red-500" data-testid="error-note-category">
                  {noteErrors.category}
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="chargeNote-modal">Charge Note</Label>
              <Textarea
                id="chargeNote-modal"
                placeholder="Enter your note here..."
                rows={4}
                value={noteFormData.chargeNote}
                onChange={(e) => {
                  setNoteFormData({ ...noteFormData, chargeNote: e.target.value });
                  if (noteErrors.note) {
                    setNoteErrors((prev) => ({ ...prev, note: "" }));
                  }
                }}
                data-testid="textarea-charge-note-modal"
              />
              {noteErrors.note && (
                <p className="text-xs text-red-500" data-testid="error-charge-note">
                  {noteErrors.note}
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setNoteDialogOpen(false); setNoteErrors({ note: "", category: "" }); }}
              data-testid="button-cancel-note"
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleSaveNote}
              disabled={saveNoteMutation.isPending}
              data-testid="button-save-note-modal"
              className="cursor-pointer"
            >
              {saveNoteMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Save Note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Note Confirmation Dialog */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) {
            setNoteToDeleteId(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-[400px]" data-testid="dialog-delete-note">
          <DialogHeader>
            <DialogTitle>Delete Note</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this note? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              data-testid="button-cancel-delete-note"
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (noteToDeleteId != null) {
                  deleteNoteMutation.mutate(noteToDeleteId);
                }
              }}
              disabled={deleteNoteMutation.isPending}
              data-testid="button-confirm-delete-note"
              className="cursor-pointer"
            >
              {deleteNoteMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href="/charges">
            <Button variant="ghost" size="icon" className="h-9 w-9 cursor-pointer" data-testid="button-back">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-2xl font-bold tracking-tight" data-testid="text-charge-id">Charge #{c.Id}</h2>
              {isDenied ? (
                <Badge variant="destructive" className="bg-red-100 text-red-700 border-red-200" data-testid="badge-denied">
                  <AlertCircle className="h-3 w-3 mr-1" />
                  Denied
                </Badge>
              ) : (
                <Badge variant="default" className="bg-green-100 text-green-700 border-green-200" data-testid="badge-paid">
                  <CheckCircle className="h-3 w-3 mr-1" />
                  Paid
                </Badge>
              )}
              {c.ClaimStatus && (
                <Badge variant="outline" data-testid="badge-claim-status">{c.ClaimStatus}</Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-1" data-testid="text-charge-summary">
              {c.PatientName} • DOS: {formatDateOnly(c.DosDate)} • CPT: {c.CptCode}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => handleAction("Print")} className="gap-2 cursor-pointer" data-testid="button-print">
            <Printer className="h-4 w-4" />
            Print
          </Button>
          {
            !isViewer && (
              <>
                <Button variant="outline" size="sm" onClick={openEditDialog} className="gap-2 cursor-pointer" data-testid="button-edit">
                  <FileEdit className="h-4 w-4" />
                  Edit
                </Button>
                {isDenied && (
                  <Button size="sm" onClick={() => handleAction("Resubmit Appeal")} className="gap-2 cursor-pointer" data-testid="button-resubmit">
                    <Send className="h-4 w-4" />
                    Resubmit Appeal
                  </Button>
                )}
              </>)
          }
        </div>
      </div>

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="grid w-full grid-cols-5 cursor-pointer">
          <TabsTrigger value="overview" data-testid="tab-overview" className="cursor-pointer">Overview</TabsTrigger>
          <TabsTrigger value="financial" data-testid="tab-financial" className="cursor-pointer">Financial</TabsTrigger>
          <TabsTrigger value="insurance" data-testid="tab-insurance" className="cursor-pointer">Insurance</TabsTrigger>
          <TabsTrigger value="providers" data-testid="tab-providers" className="cursor-pointer">Providers</TabsTrigger>
          <TabsTrigger value="workflow" data-testid="tab-workflow" className="cursor-pointer">Workflow</TabsTrigger>
        </TabsList>

        {/* OVERVIEW TAB */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Patient Information */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <User className="h-4 w-4 text-muted-foreground" />
                  Patient Information
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Patient Name" value={c.PatientName} />
                <DetailRow label="Patient ID" value={c.PatientId} />
                <DetailRow label="First Name" value={c.FirstName} />
                <DetailRow label="Last Name" value={c.LastName} />
                <DetailRow label="Date of Birth" value={formatDateOnly(c.DOB)} />
                <DetailRow label="Patient UID" value={c.PatientUId} />
                <DetailRow label="Phone" value={c.PatientPhone} />
                <DetailRow label="SSN" value={c.PatientSSN ? "***-**-" + c.PatientSSN.slice(-4) : null} />
                <DetailRow label="Account Number" value={c.PatientAccountNumber} />
                <DetailRow label="Account # (Secondary)" value={c.PatientAccountNumberSecondary} />
                <DetailRow label="Billing ID" value={c.BillingID} />
                <DetailRow label="EMR Billing ID" value={c.EmrBillingId} />
              </CardContent>
            </Card>

            {/* Service Details */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Calendar className="h-4 w-4 text-muted-foreground" />
                  Service Details
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Date of Service" value={formatDateOnly(c.DosDate)} />
                <DetailRow label="Charge Post Date" value={formatDateOnly(c.ChargePostDate)} />
                <DetailRow label="CPT Code" value={<Badge variant="outline" className="font-mono">{c.CptCode}</Badge>} />
                <DetailRow label="Charge ID" value={c.ChargeId} />
                <DetailRow label="Description" value={c.Description} className="col-span-2" />
                <DetailRow label="Quantity" value={c.QTY} />
                <DetailRow label="Place of Service" value={c.POS} />
                <DetailRow label="Accession Number" value={c.AccessionNumber} />
                <DetailRow label="Authorization #" value={c.AuthorizationNumber} />
                <DetailRow label="Is Billable" value={c.IsBillable ? "Yes" : "No"} />
                <DetailRow label="Is Medicaid Charge" value={c.IsMedicaidCharge ? "Yes" : "No"} />
              </CardContent>
            </Card>

            {/* Diagnosis Codes */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Activity className="h-4 w-4 text-muted-foreground" />
                  Diagnosis & Modifier Codes
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <p className="text-sm font-medium mb-2">ICD Codes</p>
                  <div className="flex flex-wrap gap-2">
                    {charge.ICD1 && <Badge variant="outline" className="font-mono">{charge.ICD1}</Badge>}
                    {charge.ICD2 && <Badge variant="outline" className="font-mono">{charge.ICD2}</Badge>}
                    {charge.ICD3 && <Badge variant="outline" className="font-mono">{charge.ICD3}</Badge>}
                    {charge.ICD4 && <Badge variant="outline" className="font-mono">{charge.ICD4}</Badge>}
                    {!charge.ICD1 && !charge.ICD2 && !charge.ICD3 && !charge.ICD4 && (
                      <span className="text-sm text-muted-foreground">No ICD codes</span>
                    )}
                  </div>
                </div>
                <Separator />
                <div>
                  <p className="text-sm font-medium mb-2">Modifiers</p>
                  <div className="flex flex-wrap gap-2">
                    {charge.Mod1 && <Badge variant="secondary" className="font-mono">{charge.Mod1}</Badge>}
                    {charge.Mod2 && <Badge variant="secondary" className="font-mono">{charge.Mod2}</Badge>}
                    {charge.Mod3 && <Badge variant="secondary" className="font-mono">{charge.Mod3}</Badge>}
                    {charge.Mod4 && <Badge variant="secondary" className="font-mono">{charge.Mod4}</Badge>}
                    {!charge.Mod1 && !charge.Mod2 && !charge.Mod3 && !charge.Mod4 && (
                      <span className="text-sm text-muted-foreground">No modifiers</span>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Aging Information */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Clock className="h-4 w-4 text-muted-foreground" />
                  Aging Information
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Aging" value={c.Aging} />
                <DetailRow label="Aging Text" value={c.AgingText} />
                <DetailRow label="Aging by Post Date" value={c.AgingByPostDate} />
                <DetailRow label="Aging by Post Date Text" value={c.AgingByPostDateText} />
                <DetailRow label="Date 30" value={formatDateOnly(c.Date30)} />
                <DetailRow label="Date 60" value={formatDateOnly(c.Date60)} />
                <DetailRow label="Date 90" value={formatDateOnly(c.Date90)} />
                <DetailRow label="Date 120" value={formatDateOnly(c.Date120)} />
              </CardContent>
            </Card>
          </div>

          {/* Denial Information */}
          {isDenied && (
            <Card className="border-red-200 bg-red-50/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base text-red-800">
                  <AlertCircle className="h-4 w-4" />
                  Denial Information
                </CardTitle>
                <CardDescription className="text-red-700">
                  This claim was denied. Review the reason and remark codes below.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <p className="text-sm text-red-700 font-medium mb-2">Reason Codes (CARC)</p>
                    <div className="space-y-2">
                      <CodeBadge code={charge.ReasonCode1} description={charge.ReasonCodeDescription} />
                      <CodeBadge code={charge.ReasonCode2} />
                      <CodeBadge code={charge.ReasonCode3} />
                      <CodeBadge code={charge.ReasonCode4} />
                      {!charge.ReasonCode1 && !charge.ReasonCode2 && !charge.ReasonCode3 && !charge.ReasonCode4 && (
                        <p className="text-sm text-muted-foreground">No reason codes</p>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-sm text-red-700 font-medium mb-2">Remark Codes (RARC)</p>
                    <div className="space-y-2">
                      <CodeBadge code={charge.RemarkCode1} description={charge.Remark1Desc} />
                      <CodeBadge code={charge.RemarkCode2} description={charge.Remark2Desc} />
                      <CodeBadge code={charge.RemarkCode3} description={charge.Remark3Desc} />
                      <CodeBadge code={charge.RemarkCode4} description={charge.Remark4Desc} />
                      {charge.RemarkCodes && <CodeBadge code={charge.RemarkCodes} />}
                      {!charge.RemarkCode1 && !charge.RemarkCode2 && !charge.RemarkCode3 && !charge.RemarkCode4 && !charge.RemarkCodes && (
                        <p className="text-sm text-muted-foreground">No remark codes</p>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Denial Actions Panel */}
          {isDenied && charge.ReasonCode1 && (
            <Card className="border-blue-200 bg-blue-50/50">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base text-blue-800">
                  <Lightbulb className="h-4 w-4" />
                  Recommended Actions
                </CardTitle>
                <CardDescription className="text-blue-700">
                  Suggested steps to resolve this denial based on {charge.ReasonCode1}{charge.RemarkCode1 ? ` + ${charge.RemarkCode1}` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {actionsLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                    <span className="ml-2 text-blue-600">Loading recommended actions...</span>
                  </div>
                ) : denialActions?.staticActions && denialActions.staticActions.length > 0 ? (
                  <div className="space-y-4">
                    {denialActions.carcInfo && (
                      <div className="p-3 bg-white rounded-lg border">
                        <div className="flex items-center gap-2 mb-1">
                          <Badge variant="outline" className="font-mono">{denialActions.carcInfo.carcCode}</Badge>
                          <span className="text-xs text-muted-foreground">CARC Code</span>
                        </div>
                        <p className="text-sm">{denialActions.carcInfo.description}</p>
                      </div>
                    )}
                    {denialActions.rarcInfo && (
                      <div className="p-3 bg-white rounded-lg border">
                        <div className="flex items-center gap-2 mb-1">
                          <Badge variant="outline" className="font-mono">{denialActions.rarcInfo.rarcCode}</Badge>
                          <span className="text-xs text-muted-foreground">RARC Code</span>
                        </div>
                        <p className="text-sm">{denialActions.rarcInfo.description}</p>
                      </div>
                    )}
                    <Separator className="my-4" />
                    <div className="space-y-3">
                      <p className="text-sm font-medium text-blue-800 flex items-center gap-2">
                        <Zap className="h-4 w-4" />
                        Resolution Steps
                      </p>
                      {denialActions.staticActions.map((action, idx) => (
                        <div key={action.id} className="flex items-start gap-3 p-3 bg-white rounded-lg border" data-testid={`action-step-${idx + 1}`}>
                          <div className="flex-shrink-0 w-6 h-6 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-medium">
                            {action.ActionOrder}
                          </div>
                          <div className="flex-1">
                            <p className="text-sm">{action.ActionText}</p>
                          </div>
                          <ChevronRight className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                        </div>
                      ))}
                    </div>
                    {denialActions.groupRule && (
                      <div className="p-3 bg-amber-50 rounded-lg border border-amber-200 mt-4">
                        <p className="text-xs font-medium text-amber-800 mb-1">Group Rule: {denialActions.groupRule.GroupCode}</p>
                        <p className="text-sm text-amber-700">{denialActions.groupRule.DenialHint}</p>
                      </div>
                    )}

                    {/* AI Recommendations Section */}
                    {(aiResponse || denialActions.llmCache) && (
                      <>
                        <Separator className="my-4" />
                        <div className="space-y-3">
                          <p className="text-sm font-medium text-purple-800 flex items-center gap-2">
                            <Bot className="h-4 w-4" />
                            AI-Generated Recommendations
                            {denialActions.llmCache && (
                              <Badge variant="secondary" className="text-xs ml-2">
                                {denialActions.llmCache.LLMModel}
                              </Badge>
                            )}
                          </p>
                          <div className="p-4 bg-purple-50 rounded-lg border border-purple-200">
                            <div className="prose prose-sm max-w-none text-purple-900 whitespace-pre-wrap">
                              {aiResponse || denialActions.llmCache?.LLMResponse}
                            </div>
                          </div>
                        </div>
                      </>
                    )}

                    {/* Generate AI Button when no AI response yet */}
                    {!aiResponse && !denialActions.llmCache && (
                      <div className="pt-4">
                        <Button
                          variant="outline"
                          className="w-full gap-2 border-purple-300 text-purple-700 hover:bg-purple-50"
                          onClick={() => generateAiMutation.mutate(false)}
                          disabled={generateAiMutation.isPending}
                          data-testid="button-generate-ai"
                        >
                          {generateAiMutation.isPending ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Generating AI Recommendations...
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-4 w-4" />
                              Generate AI Recommendations
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Show CARC/RARC info even when no static actions */}
                    {denialActions?.carcInfo && (
                      <div className="p-3 bg-white rounded-lg border">
                        <div className="flex items-center gap-2 mb-1">
                          <Badge variant="outline" className="font-mono">{denialActions.carcInfo.carcCode}</Badge>
                          <span className="text-xs text-muted-foreground">CARC Code</span>
                        </div>
                        <p className="text-sm">{denialActions.carcInfo.description}</p>
                      </div>
                    )}
                    {denialActions?.rarcInfo && (
                      <div className="p-3 bg-white rounded-lg border">
                        <div className="flex items-center gap-2 mb-1">
                          <Badge variant="outline" className="font-mono">{denialActions.rarcInfo.rarcCode}</Badge>
                          <span className="text-xs text-muted-foreground">RARC Code</span>
                        </div>
                        <p className="text-sm">{denialActions.rarcInfo.description}</p>
                      </div>
                    )}

                    {/* Show AI response if available */}
                    {(aiResponse || denialActions?.llmCache) ? (
                      <div className="space-y-3">
                        <Separator className="my-4" />
                        <p className="text-sm font-medium text-purple-800 flex items-center gap-2">
                          <Bot className="h-4 w-4" />
                          AI-Generated Recommendations
                          {denialActions?.llmCache && (
                            <Badge variant="secondary" className="text-xs ml-2">
                              {denialActions.llmCache.LLMModel}
                            </Badge>
                          )}
                        </p>
                        <div className="p-4 bg-purple-50 rounded-lg border border-purple-200">
                          <div className="prose prose-sm max-w-none text-purple-900 whitespace-pre-wrap">
                            {aiResponse || denialActions?.llmCache?.LLMResponse}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="text-center py-4">
                          <Lightbulb className="h-10 w-10 mx-auto text-muted-foreground/50 mb-2" />
                          <p className="text-muted-foreground text-sm">No predefined actions found for this denial code.</p>
                        </div>

                        {/* Error message */}
                        {aiError && (
                          <Alert variant="destructive">
                            <AlertDescription>{aiError}</AlertDescription>
                          </Alert>
                        )}

                        {/* Generate AI Recommendations Button */}
                        <Button
                          variant="default"
                          className="w-full gap-2 bg-purple-600 hover:bg-purple-700 cursor-pointer"
                          onClick={() => generateAiMutation.mutate(false)}
                          disabled={generateAiMutation.isPending}
                          data-testid="button-generate-ai"
                        >
                          {generateAiMutation.isPending ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Generating AI Recommendations...
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-4 w-4" />
                              Generate AI Recommendations
                            </>
                          )}
                        </Button>

                        <p className="text-xs text-center text-muted-foreground">
                          Or add manual actions in the <Link href="/carc-rarc" className="text-blue-600 hover:underline">CARC/RARC Master</Link> page.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* FINANCIAL TAB */}
        <TabsContent value="financial" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <DollarSign className="h-4 w-4 text-muted-foreground" />
                  Charge & Payment Details
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Charge Amount" value={<span className="text-lg font-semibold"><MoneyValue amount={charge.ChargeAmount} /></span>} />
                <DetailRow label="Fee Amount" value={<MoneyValue amount={charge.FeeAmount} />} />
                <DetailRow label="Payment" value={<span className="text-green-600 font-medium"><MoneyValue amount={charge.Payment} /></span>} />
                <DetailRow label="Patient Payment" value={<MoneyValue amount={charge.PatientPayment} />} />
                <DetailRow label="Adjustment" value={<MoneyValue amount={charge.Adjustment} />} />
                <DetailRow label="Adjustment Code" value={charge.AdjustmentCode} />
                <DetailRow label="Due Amount" value={<span className="text-orange-600 font-medium"><MoneyValue amount={charge.DueAmount} /></span>} />
                <DetailRow label="Due By" value={charge.DueBy} />
                <DetailRow label="Denial Amount" value={<span className="text-red-600 font-medium"><MoneyValue amount={charge.DenialAmount} /></span>} />
                <DetailRow label="COGS" value={<MoneyValue amount={charge.COGs} />} />
                <DetailRow label="Payment Received" value={charge.PaymentReceived} />
                <DetailRow label="Payment Post Date" value={formatDateOnly(charge.PaymentPostDate)} />
                <DetailRow label="Remit Date" value={formatDateOnly(charge.RemitDate)} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  Write-Off Information
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Write-Off Amount" value={<MoneyValue amount={charge.WriteOffAmount} />} />
                <DetailRow label="Write-Off Reason Code" value={charge.WriteOffReasonCode} className="col-span-2" />
                <DetailRow label="In Write-Off Queue" value={charge.inWriteOffQueue ? "Yes" : "No"} />
                <DetailRow label="Request Status" value={charge.WriteOffRequestStatus} />
                <DetailRow label="Request Reason Code" value={charge.WriteOffRequestReasonCode} className="col-span-2" />
                <DetailRow label="Request Reason Desc" value={charge.WriteOffRequestReasonCodeDesc} className="col-span-2" />
                <DetailRow label="Request Comment" value={charge.WriteOffRequestComment} className="col-span-2" />
                <DetailRow label="Request Date" value={formatDateOnly(charge.WriteOffRequestDate)} />
                <DetailRow label="Request By" value={charge.WriteOffRequestBy} />
                <DetailRow label="Modified Date" value={formatDateOnly(charge.WriteOffRequestModifiedDate)} />
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ClipboardList className="h-4 w-4 text-muted-foreground" />
                  Roll-Up Information
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-4 gap-4">
                <DetailRow label="Is Roll-Up" value={charge.IsRollUp} />
                <DetailRow label="Roll-Up Qty" value={charge.RollUpQty} />
                <DetailRow label="Roll-Up Ref Accession" value={charge.RollUpRefAccession} />
                <DetailRow label="Roll-Up Accessions" value={charge.RollUpAccessions} />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* INSURANCE TAB */}
        <TabsContent value="insurance" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Current Insurance */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <CreditCard className="h-4 w-4 text-muted-foreground" />
                  Current Insurance
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Company ID" value={c.InsuranceCompanyId} />
                <DetailRow label="Company Name" value={c.InsuranceCompanyName} />
                <DetailRow label="Company Name" value={c.InsuranceCompanyName} />
                <DetailRow label="Company Type" value={c.CompanyType} />
              </CardContent>
            </Card>

            {/* Claim Information */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  Claim Information
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Claim ID" value={charge.ClaimId} />
                <DetailRow label="Claim Status" value={charge.ClaimStatus} />
                <DetailRow label="Claim Sent" value={charge.ClaimSent} />
                <DetailRow label="Claim Sent Date" value={formatDateOnly(charge.ClaimSentDate)} />
                <DetailRow label="ICN Number" value={charge.ICNNumber} />
                <DetailRow label="ICN Number (Secondary)" value={charge.ICNNumberSecondary} />
                <DetailRow label="Invoice ID" value={charge.InvoiceId} />
                <DetailRow label="Invoice UID" value={charge.InvoiceUId} />
                <DetailRow label="Is Rejected" value={charge.IsRejected ? "Yes" : "No"} />
                <DetailRow label="Rejected PIN" value={charge.RejectedPIN} />
              </CardContent>
            </Card>

            {/* Primary Insurance */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="h-4 w-4 text-blue-500" />
                  Primary Insurance
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Company ID" value={charge.PrimaryInsuranceCompanyId} />
                <DetailRow label="Company Name" value={charge.PrimaryInsuranceCompanyName} />
                <DetailRow label="Company Type" value={charge.PrimaryCompanyType} />
                <DetailRow label="Policy No" value={charge.PrimaryPolicyNo} />
                <DetailRow label="Policy Holder Name" value={charge.PrimaryPolicyHolderName} />
                <DetailRow label="Policy Holder DOB" value={formatDateOnly(charge.PrimaryPolicyHolderDob)} />
                <DetailRow label="Policy Holder Relation" value={charge.PrimaryPolicyHolderRelation} />
                <DetailRow label="Sent Date" value={formatDateOnly(charge.PrimarySentDate)} />
                <DetailRow label="Prior Auth #" value={charge.PrimaryPriorAuthorizationNumber} />
              </CardContent>
            </Card>

            {/* Secondary Insurance */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="h-4 w-4 text-purple-500" />
                  Secondary Insurance
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Company ID" value={charge.SecondaryInsuranceCompanyId} />
                <DetailRow label="Company Name" value={charge.SecondaryInsuranceCompanyName} />
                <DetailRow label="Company Type" value={charge.SecondaryInsuranceCompanyType} />
                <DetailRow label="Policy No" value={charge.SecondaryPolicyNo} />
                <DetailRow label="Policy Holder Name" value={charge.SecondaryPolicyHolderName} />
                <DetailRow label="Policy Holder DOB" value={formatDateOnly(charge.SecondaryPolicyHolderDOB)} />
                <DetailRow label="Policy Holder Relation" value={charge.SecondaryPolicyHolderRelation} />
                <DetailRow label="Sent Date" value={formatDateOnly(charge.SecondarySentDate)} />
                <DetailRow label="Prior Auth #" value={charge.SecondaryPriorAuthorizationNumber} />
              </CardContent>
            </Card>

            {/* Charge-Level Insurance */}
            <Card className="md:col-span-2">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  Charge-Level Insurance
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-6">
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-blue-600">Primary</p>
                    <DetailRow label="Company ID" value={charge.ChargePrimaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.ChargePrimaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.ChargePrimaryCompanyType} />
                  </div>
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-purple-600">Secondary</p>
                    <DetailRow label="Company ID" value={charge.ChargeSecondaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.ChargeSecondaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.ChargeSecondaryCompanyType} />
                  </div>
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-orange-600">Tertiary</p>
                    <DetailRow label="Company ID" value={charge.ChargeTertiaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.ChargeTertiaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.ChargeTertiaryCompanyType} />
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* PROVIDERS TAB */}
        <TabsContent value="providers" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Performing Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Stethoscope className="h-4 w-4 text-blue-500" />
                  Performing Provider
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Provider ID" value={charge.PerforingProviderId} />
                <DetailRow label="Provider Name" value={charge.PerforingProviderName} />
                <DetailRow label="Provider UID" value={charge.PerformingProviderUId} />
                <DetailRow label="Qualification" value={charge.PerformingQualification} />
                <DetailRow label="Abbreviation" value={charge.PerformingProfessionalAbbreviation} />
              </CardContent>
            </Card>

            {/* Billing Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-green-500" />
                  Billing Provider
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Provider ID" value={charge.BillProviderId} />
                <DetailRow label="Provider Name" value={charge.BillProviderName} />
              </CardContent>
            </Card>

            {/* Supervising Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-purple-500" />
                  Supervising Provider
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Provider ID" value={charge.SupervisingProviderId} />
                <DetailRow label="Provider Name" value={charge.SupervisingProviderName} />
              </CardContent>
            </Card>

            {/* Ordering Provider */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-orange-500" />
                  Ordering Provider
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Provider ID" value={charge.OrderingProviderId} />
                <DetailRow label="Provider Name" value={charge.OrderingProviderName} />
                <DetailRow label="Qualification" value={charge.OrderingQualification} />
              </CardContent>
            </Card>

            {/* Referring Doctor */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-red-500" />
                  Referring Doctor
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Doctor ID" value={charge.RefDcotorId} />
                <DetailRow label="Doctor Name" value={charge.RefDcotorName} />
              </CardContent>
            </Card>

            {/* Facilities */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  Facilities
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <DetailRow label="Performing Facility ID" value={charge.PerformingFacilityId} />
                  <DetailRow label="Performing Facility Name" value={charge.PerformingFacilityName} />
                  <DetailRow label="Bill Facility ID" value={charge.BillFacilityId} />
                  <DetailRow label="Bill Facility Name" value={charge.BillFacilityName} />
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* WORKFLOW TAB */}
        <TabsContent value="workflow" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            {/* Assignment */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Users className="h-4 w-4 text-muted-foreground" />
                  Assignment
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Assigned To" value={charge.AssignedTo} />
                <DetailRow label="Assigned By" value={charge.AssignedBy} />
                <DetailRow label="Assigned Date" value={charge.AssignedDate} />
              </CardContent>
            </Card>

            {/* Review */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ClipboardList className="h-4 w-4 text-muted-foreground" />
                  Review Status
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Review Needed" value={charge.ReviewNeeded ? "Yes" : "No"} />
                <DetailRow label="Review Comments" value={charge.ReviewComments} className="col-span-2" />
              </CardContent>
            </Card>

            {/* Interactive Notes Section */}
            <Card className="md:col-span-2" id="notes">
              <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <MessageSquare className="h-4 w-4 text-muted-foreground" />
                    Notes & Comments
                  </CardTitle>
                  <CardDescription>
                    View and update charge notes and comments
                  </CardDescription>
                </div>
                {
                  !isViewer &&
                  <Button
                    size="sm"
                    className="gap-1 cursor-pointer"
                    onClick={() => {
                      setEditingNoteId(null);
                      setNoteFormData({ chargeNote: "", noteCategoryName: "" });
                      setNoteDialogOpen(true);
                    }}
                    data-testid="button-add-note"
                  >
                    <MessageSquare className="h-3 w-3" />
                    Add Note
                  </Button>
                }
              </CardHeader>
              <CardContent className="space-y-6">
                {/* Existing Notes Table */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-medium">Existing Notes</h4>
                    {notesLoading && (
                      <span className="text-xs text-muted-foreground flex items-center gap-1">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Loading notes...
                      </span>
                    )}
                  </div>
                  {notesError && (
                    <p className="text-xs text-red-600">
                      Failed to load notes.
                    </p>
                  )}
                  {chargeNotes && chargeNotes.length > 0 ? (
                    <div className="border rounded-md overflow-hidden" data-testid="table-charge-notes">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/50">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Category</th>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Note</th>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Created By</th>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Created Date</th>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Modified By</th>
                            <th className="px-3 py-2 text-left font-medium text-xs text-muted-foreground">Modified Date</th>
                            <th className="px-3 py-2 text-right font-medium text-xs text-muted-foreground">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {chargeNotes.map((n) => (
                            <tr key={n.Id} className="border-t">
                              <td className="px-3 py-2 align-top">
                                <Badge variant="secondary">
                                  {n.NoteCategoryName || "General"}
                                </Badge>
                              </td>
                              <td className="px-3 py-2 align-top max-w-md">
                                <p className="text-sm whitespace-pre-wrap break-words">
                                  {n.Note}
                                </p>
                              </td>
                              <td className="px-3 py-2 align-top text-xs text-muted-foreground">
                                {n.CreatedBy}
                              </td>
                              <td className="px-3 py-2 align-top text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                                {formatDateOnly(n.CreatedDate)}
                              </td>
                              <td className="px-3 py-2 align-top text-xs text-muted-foreground">
                                {n.ModifiedBy ? n.ModifiedBy : "-"}
                              </td>
                              <td className="px-3 py-2 align-top text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                                {formatDateOnly(n.ModifiedDate)}
                              </td>
                              {
                                !isViewer ?
                                  <td className="px-3 py-2 align-top text-right space-x-1">
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 px-2 text-xs cursor-pointer"
                                      onClick={() => {
                                        setEditingNoteId(n.Id);
                                        setNoteFormData({
                                          chargeNote: n.Note,
                                          noteCategoryName: n.NoteCategoryName || "",
                                        });
                                        setNoteDialogOpen(true);
                                      }}
                                      data-testid={`button-edit-note-${n.Id}`}
                                    >
                                      <FileEdit className="h-3 w-3 mr-1" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 px-2 text-xs text-red-600 hover:text-red-700 cursor-pointer"
                                      onClick={() => {
                                        setNoteToDeleteId(n.Id);
                                        setDeleteDialogOpen(true);
                                      }}
                                      disabled={deleteNoteMutation.isPending}
                                      data-testid={`button-delete-note-${n.Id}`}
                                    >
                                      <Trash2 className="h-3 w-3 mr-1" />
                                    </Button>
                                  </td>
                                  : <td className="px-3 py-2 align-top text-right space-x-1">
                                    <span className="text-xs text-muted-foreground">
                                      <span className="font-medium">Don't have permissions</span>
                                    </span>
                                  </td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      No notes have been added for this charge yet.
                    </p>
                  )}
                </div>

                <Separator className="mt-2" />

                {/* Non-Billable Comments and Other Info */}
                <div className="grid grid-cols-2 gap-4">
                  <DetailRow label="Non-Billable Comments" value={charge.NonBillableComments} className="col-span-2" />
                  <DetailRow label="Patient Statement Count" value={charge.PatientStatementCount} />
                </div>
              </CardContent>
            </Card>

            {/* Case & Invoice */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  Case & Invoice
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Patient Case ID" value={charge.PatientCaseId} />
                <DetailRow label="Patient Case UID" value={charge.PatientCaseUId} />
                <DetailRow label="Invoice ID" value={charge.InvoiceId} />
                <DetailRow label="Invoice UID" value={charge.InvoiceUId} />
              </CardContent>
            </Card>

            {/* System Metadata */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  System Metadata
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Record ID" value={charge.Id} />
                <DetailRow label="Charge ID" value={charge.ChargeId} />
                <DetailRow label="Charge UID" value={charge.ChargeUId} />
                <DetailRow label="Created Date" value={formatDateOnly(charge.CreatedDate)} />
                <DetailRow label="Created At" value={formatDateOnly(charge.CreatedDate)} />
                <DetailRow label="Deleted" value={charge.Deleted} />
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
