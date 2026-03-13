import { useQuery } from "@tanstack/react-query";
import type { ChargeReportData } from "@shared/schema";
import { StatsCard } from "@/components/dashboard/StatsCard";
import { DenialCharts } from "@/components/dashboard/DenialCharts";
import { DenialTable } from "@/components/dashboard/DenialTable";
import { NoPaymentCharts } from "@/components/dashboard/NoPaymentCharts";
import { Activity, DollarSign, FileWarning, TrendingUp } from "lucide-react";

export default function Dashboard() {
  const { data: patientResponsibilityData } = useQuery<{
    data: ChargeReportData[];
  }>({
    queryKey: ["/api/nopaymentsduebypatient"],
  });

  const patientResponsibilitySum = (patientResponsibilityData?.data || []).reduce(
    (sum, item) => sum + Number((item as any).DueAmount ?? 0),
    0,
  );

  const { data = [], isLoading } = useQuery<ChargeReportData[]>({
    queryKey: ["/api/charges"],
  });

  

  // Calculate stats
  // API now returns raw Prisma / SQL-style keys (e.g. ChargeAmount, DenialAmount, Denial)
  const totalCharges = data.reduce(
    (sum, item: ChargeReportData) => sum + Number((item as any).ChargeAmount ?? 0),
    0,
  );

  // Calculate stats
  // API now returns raw Prisma / SQL-style keys (e.g. ChargeAmount, DenialAmount, Denial)
  const totalPayments = data.reduce(
    (sum, item: ChargeReportData) => sum + Number((item as any).Payment ?? 0),
    0,
  );

  const totalDenials = data
    .filter((item: ChargeReportData) => {
      const denial = (item as any).Denial;      
      const dueBy = ((item as any).DueBy || "").toLowerCase();
      const adjustmentCode = (item as any).AdjustmentCode;
      return (
        denial === "Yes" &&
        dueBy !== "patient" &&                
        !["CO197", "CO177", "CO18", "OA18"].includes(adjustmentCode)
      );
    })
    .reduce(
      (sum, item: ChargeReportData) => sum + Number((item as any).DueAmount ?? 0),
      0,
    );
  const denialRate = totalCharges > 0 ? (totalDenials / totalCharges) * 100 : 0;
  const deniedCount = data.filter((d: ChargeReportData) => (d as any).Denial === "Yes").length;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background p-8 font-sans">
      <div className="max-w-7xl mx-auto space-y-8">
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">DenialFlow Analytics (Last 12 Months based on Dos Date)</h1>
            <p className="text-muted-foreground mt-1">
              Real-time insights into claim denials and financial impact.
            </p>
          </div>
          <div className="flex items-center gap-2">
             <span className="text-sm text-muted-foreground bg-secondary px-3 py-1 rounded-full">
                Last Updated: {new Date().toLocaleDateString()}
             </span>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <StatsCard
            title="Total Charges"
            value={`$${totalCharges.toLocaleString()}`}
            icon={DollarSign}
            description="Gross charges submitted"
            trend="up"
            trendValue="+12.5%"
          />
          <StatsCard
            title="Denied Amount"
            value={`$${totalDenials.toLocaleString()}`}
            icon={FileWarning}
            description="Total value of denied claims"
            trend="down"
            trendValue={`${totalCharges > 0 ? ((totalDenials * 100) / totalCharges).toFixed(1) : 0}%`}
            className="border-l-destructive"
          />
          <StatsCard
            title="Denial Rate"
            value={`${denialRate.toFixed(1)}%`}
            icon={Activity}
            description="Percentage of revenue denied"
            trend="neutral"
            trendValue="0.4%"
          />
           <StatsCard
            title="Total Payments"
            value={`$${totalPayments.toLocaleString()}`}
            icon={TrendingUp}
            description="Total claims in period"
            trend="up"
            trendValue="+8%"
          />
        </div>

        <DenialCharts data={data} />

        <NoPaymentCharts
          data={patientResponsibilityData?.data || []}
          header="Patient Responsibility - Monthly Trend"
          cardDescription="Monthly trend of patient responsibility amounts."
          totalSum={patientResponsibilitySum}
        />

        <DenialTable data={data} />
      </div>
    </div>
  );
}
