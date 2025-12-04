import { useRoute, Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import type { ChargeReportData } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  MessageSquare
} from "lucide-react";
import { toast } from "@/hooks/use-toast";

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
      {/* Header */}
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
              {charge.claimStatus && (
                <Badge variant="outline">{charge.claimStatus}</Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-1">
              {charge.patientName} • DOS: {charge.dosDate} • CPT: {charge.cptCode}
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

      <Tabs defaultValue="overview" className="w-full">
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="financial">Financial</TabsTrigger>
          <TabsTrigger value="insurance">Insurance</TabsTrigger>
          <TabsTrigger value="providers">Providers</TabsTrigger>
          <TabsTrigger value="workflow">Workflow</TabsTrigger>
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
                <DetailRow label="Patient Name" value={charge.patientName} />
                <DetailRow label="Patient ID" value={charge.patientId} />
                <DetailRow label="First Name" value={charge.firstName} />
                <DetailRow label="Last Name" value={charge.lastName} />
                <DetailRow label="Date of Birth" value={charge.dob} />
                <DetailRow label="Patient UID" value={charge.patientUId} />
                <DetailRow label="Phone" value={charge.patientPhone} />
                <DetailRow label="SSN" value={charge.patientSsn ? "***-**-" + charge.patientSsn.slice(-4) : null} />
                <DetailRow label="Account Number" value={charge.patientAccountNumber} />
                <DetailRow label="Account # (Secondary)" value={charge.patientAccountNumberSecondary} />
                <DetailRow label="Billing ID" value={charge.billingId} />
                <DetailRow label="EMR Billing ID" value={charge.emrBillingId} />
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
                <DetailRow label="Date of Service" value={charge.dosDate} />
                <DetailRow label="Charge Post Date" value={charge.chargePostDate} />
                <DetailRow label="CPT Code" value={<Badge variant="outline" className="font-mono">{charge.cptCode}</Badge>} />
                <DetailRow label="Charge ID" value={charge.chargeId} />
                <DetailRow label="Description" value={charge.description} className="col-span-2" />
                <DetailRow label="Quantity" value={charge.qty} />
                <DetailRow label="Place of Service" value={charge.pos} />
                <DetailRow label="Accession Number" value={charge.accessionNumber} />
                <DetailRow label="Authorization #" value={charge.authorizationNumber} />
                <DetailRow label="Is Billable" value={charge.isBillable ? "Yes" : "No"} />
                <DetailRow label="Is Medicaid Charge" value={charge.isMedicaidCharge ? "Yes" : "No"} />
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
                    {charge.icd1 && <Badge variant="outline" className="font-mono">{charge.icd1}</Badge>}
                    {charge.icd2 && <Badge variant="outline" className="font-mono">{charge.icd2}</Badge>}
                    {charge.icd3 && <Badge variant="outline" className="font-mono">{charge.icd3}</Badge>}
                    {charge.icd4 && <Badge variant="outline" className="font-mono">{charge.icd4}</Badge>}
                    {!charge.icd1 && !charge.icd2 && !charge.icd3 && !charge.icd4 && (
                      <span className="text-sm text-muted-foreground">No ICD codes</span>
                    )}
                  </div>
                </div>
                <Separator />
                <div>
                  <p className="text-sm font-medium mb-2">Modifiers</p>
                  <div className="flex flex-wrap gap-2">
                    {charge.mod1 && <Badge variant="secondary" className="font-mono">{charge.mod1}</Badge>}
                    {charge.mod2 && <Badge variant="secondary" className="font-mono">{charge.mod2}</Badge>}
                    {charge.mod3 && <Badge variant="secondary" className="font-mono">{charge.mod3}</Badge>}
                    {charge.mod4 && <Badge variant="secondary" className="font-mono">{charge.mod4}</Badge>}
                    {!charge.mod1 && !charge.mod2 && !charge.mod3 && !charge.mod4 && (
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
                <DetailRow label="Aging" value={charge.aging} />
                <DetailRow label="Aging Text" value={charge.agingText} />
                <DetailRow label="Aging by Post Date" value={charge.agingByPostDate} />
                <DetailRow label="Aging by Post Date Text" value={charge.agingByPostDateText} />
                <DetailRow label="Date 30" value={charge.date30} />
                <DetailRow label="Date 60" value={charge.date60} />
                <DetailRow label="Date 90" value={charge.date90} />
                <DetailRow label="Date 120" value={charge.date120} />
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
                      <CodeBadge code={charge.reasonCode1} description={charge.reasonCodeDescription} />
                      <CodeBadge code={charge.reasonCode2} />
                      <CodeBadge code={charge.reasonCode3} />
                      <CodeBadge code={charge.reasonCode4} />
                      {!charge.reasonCode1 && !charge.reasonCode2 && !charge.reasonCode3 && !charge.reasonCode4 && (
                        <p className="text-sm text-muted-foreground">No reason codes</p>
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-sm text-red-700 font-medium mb-2">Remark Codes (RARC)</p>
                    <div className="space-y-2">
                      <CodeBadge code={charge.remarkCode1} description={charge.remark1Desc} />
                      <CodeBadge code={charge.remarkCode2} description={charge.remark2Desc} />
                      <CodeBadge code={charge.remarkCode3} description={charge.remark3Desc} />
                      <CodeBadge code={charge.remarkCode4} description={charge.remark4Desc} />
                      {charge.remarkCodes && <CodeBadge code={charge.remarkCodes} />}
                      {!charge.remarkCode1 && !charge.remarkCode2 && !charge.remarkCode3 && !charge.remarkCode4 && !charge.remarkCodes && (
                        <p className="text-sm text-muted-foreground">No remark codes</p>
                      )}
                    </div>
                  </div>
                </div>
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
                <DetailRow label="Charge Amount" value={<span className="text-lg font-semibold"><MoneyValue amount={charge.chargeAmount} /></span>} />
                <DetailRow label="Fee Amount" value={<MoneyValue amount={charge.feeAmount} />} />
                <DetailRow label="Payment" value={<span className="text-green-600 font-medium"><MoneyValue amount={charge.payment} /></span>} />
                <DetailRow label="Patient Payment" value={<MoneyValue amount={charge.patientPayment} />} />
                <DetailRow label="Adjustment" value={<MoneyValue amount={charge.adjustment} />} />
                <DetailRow label="Adjustment Code" value={charge.adjustmentCode} />
                <DetailRow label="Due Amount" value={<span className="text-orange-600 font-medium"><MoneyValue amount={charge.dueAmount} /></span>} />
                <DetailRow label="Due By" value={charge.dueBy} />
                <DetailRow label="Denial Amount" value={<span className="text-red-600 font-medium"><MoneyValue amount={charge.denialAmount} /></span>} />
                <DetailRow label="COGS" value={<MoneyValue amount={charge.cogs} />} />
                <DetailRow label="Payment Received" value={charge.paymentReceived} />
                <DetailRow label="Payment Post Date" value={charge.paymentPostDate} />
                <DetailRow label="Remit Date" value={charge.remitDate} />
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
                <DetailRow label="Write-Off Amount" value={<MoneyValue amount={charge.writeOffAmount} />} />
                <DetailRow label="Write-Off Reason Code" value={charge.writeOffReasonCode} className="col-span-2" />
                <DetailRow label="In Write-Off Queue" value={charge.inWriteOffQueue ? "Yes" : "No"} />
                <DetailRow label="Request Status" value={charge.writeOffRequestStatus} />
                <DetailRow label="Request Reason Code" value={charge.writeOffRequestReasonCode} className="col-span-2" />
                <DetailRow label="Request Reason Desc" value={charge.writeOffRequestReasonCodeDesc} className="col-span-2" />
                <DetailRow label="Request Comment" value={charge.writeOffRequestComment} className="col-span-2" />
                <DetailRow label="Request Date" value={charge.writeOffRequestDate?.toString()} />
                <DetailRow label="Request By" value={charge.writeOffRequestBy} />
                <DetailRow label="Modified Date" value={charge.writeOffRequestModifiedDate?.toString()} />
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
                <DetailRow label="Is Roll-Up" value={charge.isRollUp} />
                <DetailRow label="Roll-Up Qty" value={charge.rollUpQty} />
                <DetailRow label="Roll-Up Ref Accession" value={charge.rollUpRefAccession} />
                <DetailRow label="Roll-Up Accessions" value={charge.rollUpAccessions} />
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
                <DetailRow label="Company ID" value={charge.insuranceCompanyId} />
                <DetailRow label="Company Name" value={charge.insuranceCompanyName} />
                <DetailRow label="Company Type" value={charge.companyType} />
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
                <DetailRow label="Claim ID" value={charge.claimId} />
                <DetailRow label="Claim Status" value={charge.claimStatus} />
                <DetailRow label="Claim Sent" value={charge.claimSent} />
                <DetailRow label="Claim Sent Date" value={charge.claimSentDate} />
                <DetailRow label="ICN Number" value={charge.icnNumber} />
                <DetailRow label="ICN Number (Secondary)" value={charge.icnNumberSecondary} />
                <DetailRow label="Invoice ID" value={charge.invoiceId} />
                <DetailRow label="Invoice UID" value={charge.invoiceUId} />
                <DetailRow label="Is Rejected" value={charge.isRejected ? "Yes" : "No"} />
                <DetailRow label="Rejected PIN" value={charge.rejectedPin} />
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
                <DetailRow label="Company ID" value={charge.primaryInsuranceCompanyId} />
                <DetailRow label="Company Name" value={charge.primaryInsuranceCompanyName} />
                <DetailRow label="Company Type" value={charge.primaryCompanyType} />
                <DetailRow label="Policy No" value={charge.primaryPolicyNo} />
                <DetailRow label="Policy Holder Name" value={charge.primaryPolicyHolderName} />
                <DetailRow label="Policy Holder DOB" value={charge.primaryPolicyHolderDob} />
                <DetailRow label="Policy Holder Relation" value={charge.primaryPolicyHolderRelation} />
                <DetailRow label="Sent Date" value={charge.primarySentDate} />
                <DetailRow label="Prior Auth #" value={charge.primaryPriorAuthorizationNumber} />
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
                <DetailRow label="Company ID" value={charge.secondaryInsuranceCompanyId} />
                <DetailRow label="Company Name" value={charge.secondaryInsuranceCompanyName} />
                <DetailRow label="Company Type" value={charge.secondaryCompanyType} />
                <DetailRow label="Policy No" value={charge.secondaryPolicyNo} />
                <DetailRow label="Policy Holder Name" value={charge.secondaryPolicyHolderName} />
                <DetailRow label="Policy Holder DOB" value={charge.secondaryPolicyHolderDob} />
                <DetailRow label="Policy Holder Relation" value={charge.secondaryPolicyHolderRelation} />
                <DetailRow label="Sent Date" value={charge.secondarySentDate} />
                <DetailRow label="Prior Auth #" value={charge.secondaryPriorAuthorizationNumber} />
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
                    <DetailRow label="Company ID" value={charge.chargePrimaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.chargePrimaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.chargePrimaryCompanyType} />
                  </div>
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-purple-600">Secondary</p>
                    <DetailRow label="Company ID" value={charge.chargeSecondaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.chargeSecondaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.chargeSecondaryCompanyType} />
                  </div>
                  <div className="space-y-3">
                    <p className="text-sm font-medium text-orange-600">Tertiary</p>
                    <DetailRow label="Company ID" value={charge.chargeTertiaryCompanyId} />
                    <DetailRow label="Company Name" value={charge.chargeTertiaryCompanyName} />
                    <DetailRow label="Company Type" value={charge.chargeTertiaryCompanyType} />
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
                <DetailRow label="Provider ID" value={charge.performingProviderId} />
                <DetailRow label="Provider Name" value={charge.performingProviderName} />
                <DetailRow label="Provider UID" value={charge.performingProviderUId} />
                <DetailRow label="Qualification" value={charge.performingQualification} />
                <DetailRow label="Abbreviation" value={charge.performingProfessionalAbbreviation} />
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
                <DetailRow label="Provider ID" value={charge.billProviderId} />
                <DetailRow label="Provider Name" value={charge.billProviderName} />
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
                <DetailRow label="Provider ID" value={charge.supervisingProviderId} />
                <DetailRow label="Provider Name" value={charge.supervisingProviderName} />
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
                <DetailRow label="Provider ID" value={charge.orderingProviderId} />
                <DetailRow label="Provider Name" value={charge.orderingProviderName} />
                <DetailRow label="Qualification" value={charge.orderingQualification} />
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
                <DetailRow label="Doctor ID" value={charge.refDoctorId} />
                <DetailRow label="Doctor Name" value={charge.refDoctorName} />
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
                  <DetailRow label="Performing Facility ID" value={charge.performingFacilityId} />
                  <DetailRow label="Performing Facility Name" value={charge.performingFacilityName} />
                  <DetailRow label="Bill Facility ID" value={charge.billFacilityId} />
                  <DetailRow label="Bill Facility Name" value={charge.billFacilityName} />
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
                <DetailRow label="Assigned To" value={charge.assignedTo} />
                <DetailRow label="Assigned By" value={charge.assignedBy} />
                <DetailRow label="Assigned Date" value={charge.assignedDate} />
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
                <DetailRow label="Review Needed" value={charge.reviewNeeded ? "Yes" : "No"} />
                <DetailRow label="Review Comments" value={charge.reviewComments} className="col-span-2" />
              </CardContent>
            </Card>

            {/* Notes */}
            <Card className="md:col-span-2">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                  Notes & Comments
                </CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-4">
                <DetailRow label="Note Category" value={charge.noteCategoryName} />
                <DetailRow label="Note Date" value={charge.chargeNoteDate?.toString()} />
                <DetailRow label="Charge Note" value={charge.chargeNote} className="col-span-2" />
                <DetailRow label="Non-Billable Comments" value={charge.nonBillableComments} className="col-span-2" />
                <DetailRow label="Patient Statement Count" value={charge.patientStatementCount} />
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
                <DetailRow label="Patient Case ID" value={charge.patientCaseId} />
                <DetailRow label="Patient Case UID" value={charge.patientCaseUId} />
                <DetailRow label="Invoice ID" value={charge.invoiceId} />
                <DetailRow label="Invoice UID" value={charge.invoiceUId} />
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
                <DetailRow label="Record ID" value={charge.id} />
                <DetailRow label="Charge ID" value={charge.chargeId} />
                <DetailRow label="Charge UID" value={charge.chargeUId} />
                <DetailRow label="Created Date" value={charge.createdDate?.toString()} />
                <DetailRow label="Created At" value={charge.createdAt?.toString()} />
                <DetailRow label="Deleted" value={charge.deleted} />
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
