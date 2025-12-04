import { useRoute, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import type { ChargeReportData } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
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
  Printer
} from "lucide-react";
import { toast } from "@/hooks/use-toast";

export default function ChargeDetailsPage() {
  const [, params] = useRoute("/charges/:id");
  const chargeId = params?.id;

  const { data: charge, isLoading, error } = useQuery<ChargeReportData>({
    queryKey: [`/api/charges/${chargeId}`],
    enabled: !!chargeId,
  });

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
          <Button variant="ghost" className="gap-2">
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

  const isDenied = charge.denial === "Yes";

  const handleAction = (action: string) => {
    toast({
      title: `${action} initiated`,
      description: `Action "${action}" for charge #${charge.id} has been initiated.`,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href="/charges">
            <Button variant="ghost" size="icon" className="h-9 w-9">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-2xl font-bold tracking-tight">Charge #{charge.id}</h2>
              {isDenied ? (
                <Badge variant="destructive" className="bg-red-100 text-red-700 border-red-200">
                  <AlertCircle className="h-3 w-3 mr-1" />
                  Denied
                </Badge>
              ) : (
                <Badge variant="default" className="bg-green-100 text-green-700 border-green-200">
                  <CheckCircle className="h-3 w-3 mr-1" />
                  Paid
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-1">
              {charge.patientName} • {charge.dosDate}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => handleAction("Print")} className="gap-2">
            <Printer className="h-4 w-4" />
            Print
          </Button>
          <Button variant="outline" size="sm" onClick={() => handleAction("Edit")} className="gap-2">
            <FileEdit className="h-4 w-4" />
            Edit
          </Button>
          {isDenied && (
            <Button size="sm" onClick={() => handleAction("Resubmit Appeal")} className="gap-2">
              <Send className="h-4 w-4" />
              Resubmit Appeal
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <User className="h-4 w-4 text-muted-foreground" />
              Patient Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Patient Name</p>
                <p className="font-medium">{charge.patientName || "-"}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Patient ID</p>
                <p className="font-medium">{charge.patientId || "-"}</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              Insurance Information
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-sm text-muted-foreground">Insurance Company</p>
              <p className="font-medium">{charge.insuranceCompanyName || "-"}</p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Claim Status</p>
              <Badge variant="outline">{charge.claimStatus || "-"}</Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Calendar className="h-4 w-4 text-muted-foreground" />
              Service Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Date of Service</p>
                <p className="font-medium">{charge.dosDate || "-"}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Charge Post Date</p>
                <p className="font-medium">{charge.chargePostDate || "-"}</p>
              </div>
            </div>
            <Separator />
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">CPT Code</p>
                <Badge variant="outline" className="font-mono">{charge.cptCode || "-"}</Badge>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Charge ID</p>
                <p className="font-medium">{charge.chargeId || "-"}</p>
              </div>
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Description</p>
              <p className="font-medium text-sm">{charge.description || "-"}</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <DollarSign className="h-4 w-4 text-muted-foreground" />
              Financial Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Charge Amount</p>
                <p className="font-medium text-lg">${Number(charge.chargeAmount || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Payment</p>
                <p className="font-medium text-lg text-green-600">${Number(charge.payment || 0).toFixed(2)}</p>
              </div>
            </div>
            <Separator />
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">Adjustment</p>
                <p className="font-medium">${Number(charge.adjustment || 0).toFixed(2)}</p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">Due Amount</p>
                <p className="font-medium text-orange-600">${Number(charge.dueAmount || 0).toFixed(2)}</p>
              </div>
            </div>
            {isDenied && (
              <>
                <Separator />
                <div>
                  <p className="text-sm text-muted-foreground">Denial Amount</p>
                  <p className="font-medium text-lg text-red-600">${Number(charge.denialAmount || 0).toFixed(2)}</p>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {isDenied && (
        <Card className="border-red-200 bg-red-50/50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-red-800">
              <AlertCircle className="h-4 w-4" />
              Denial Information
            </CardTitle>
            <CardDescription className="text-red-700">
              This claim was denied. Review the reason codes and take appropriate action.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="text-sm text-red-700 font-medium mb-2">Reason Codes (CARC)</p>
                <div className="space-y-2">
                  {charge.reasonCode1 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono mb-1 border-red-300 text-red-700">{charge.reasonCode1}</Badge>
                      <p className="text-sm text-muted-foreground">{charge.reasonCodeDescription || "No description available"}</p>
                    </div>
                  )}
                  {charge.reasonCode2 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.reasonCode2}</Badge>
                    </div>
                  )}
                  {charge.reasonCode3 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.reasonCode3}</Badge>
                    </div>
                  )}
                  {charge.reasonCode4 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.reasonCode4}</Badge>
                    </div>
                  )}
                  {!charge.reasonCode1 && !charge.reasonCode2 && !charge.reasonCode3 && !charge.reasonCode4 && (
                    <p className="text-sm text-muted-foreground">No reason codes recorded</p>
                  )}
                </div>
              </div>
              <div>
                <p className="text-sm text-red-700 font-medium mb-2">Remark Codes (RARC)</p>
                <div className="space-y-2">
                  {charge.remarkCode1 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.remarkCode1}</Badge>
                    </div>
                  )}
                  {charge.remarkCode2 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.remarkCode2}</Badge>
                    </div>
                  )}
                  {charge.remarkCode3 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.remarkCode3}</Badge>
                    </div>
                  )}
                  {charge.remarkCode4 && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <Badge variant="outline" className="font-mono border-red-300 text-red-700">{charge.remarkCode4}</Badge>
                    </div>
                  )}
                  {charge.remarkCodes && (
                    <div className="bg-white rounded-md p-3 border border-red-200">
                      <p className="text-sm">{charge.remarkCodes}</p>
                    </div>
                  )}
                  {!charge.remarkCode1 && !charge.remarkCode2 && !charge.remarkCode3 && !charge.remarkCode4 && !charge.remarkCodes && (
                    <p className="text-sm text-muted-foreground">No remark codes recorded</p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4 text-muted-foreground" />
            Record Metadata
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
            <div>
              <p className="text-muted-foreground">Record ID</p>
              <p className="font-medium">{charge.id}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Charge ID</p>
              <p className="font-medium">{charge.chargeId || "-"}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Created At</p>
              <p className="font-medium">
                {charge.createdAt ? new Date(charge.createdAt).toLocaleString() : "-"}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Denial Status</p>
              <p className="font-medium">{charge.denial || "-"}</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
