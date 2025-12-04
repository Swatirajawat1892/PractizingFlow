import { useState, useEffect } from "react";
import { generateMockData, ChargeData } from "@/lib/mockData";
import { StatsCard } from "@/components/dashboard/StatsCard";
import { DenialCharts } from "@/components/dashboard/DenialCharts";
import { DenialTable } from "@/components/dashboard/DenialTable";
import { Activity, DollarSign, FileWarning, TrendingUp } from "lucide-react";

export default function Dashboard() {
  const [data, setData] = useState<ChargeData[]>([]);

  useEffect(() => {
    setData(generateMockData(100));
  }, []);

  // Calculate stats
  const totalCharges = data.reduce((sum, item) => sum + item.ChargeAmount, 0);
  const totalDenials = data.reduce((sum, item) => sum + item.DenialAmount, 0);
  const denialRate = totalCharges > 0 ? (totalDenials / totalCharges) * 100 : 0;
  const deniedCount = data.filter(d => d.Denial === "Yes").length;

  return (
    <div className="min-h-screen bg-background p-8 font-sans">
      <div className="max-w-7xl mx-auto space-y-8">
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-foreground">DenialFlow Analytics</h1>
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
            trendValue="-2.1%"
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
            title="Claims Processed"
            value={data.length.toString()}
            icon={TrendingUp}
            description="Total claims in period"
            trend="up"
            trendValue="+8%"
          />
        </div>

        <DenialCharts data={data} />

        <DenialTable data={data} />
      </div>
    </div>
  );
}
