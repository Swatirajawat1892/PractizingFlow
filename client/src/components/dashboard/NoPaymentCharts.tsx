import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import type { ChargeReportData } from "@shared/schema";

interface NoPaymentChartProps {
  data: ChargeReportData[];
  header: string;
  cardDescription?: string;
  totalSum?: number;
}

// Helper to format month from date
function getMonthYear(dateValue: any): string {
  if (!dateValue) return "Unknown";
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[date.getMonth()]} ${date.getFullYear()}`;
}

// Helper to get sortable month key
function getMonthSortKey(dateValue: any): number {
  if (!dateValue) return 0;
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return 0;
  return date.getFullYear() * 100 + date.getMonth();
}

export function NoPaymentCharts({ data, header, cardDescription = "", totalSum }: NoPaymentChartProps) {
  // Use all data passed (already filtered by API)
  const noPaymentRecords = data;

  // Monthly breakdown of no-payment charges (using DosDate or ChargePostDate)
  const monthlyData = noPaymentRecords.reduce((acc, curr) => {
    const dateField = (curr as any).DosDate;
    const monthKey = getMonthYear(dateField);
    const sortKey = getMonthSortKey(dateField);
    
    if (!acc[monthKey]) {
      acc[monthKey] = { 
        month: monthKey, 
        sortKey,        
        dueAmount: 0,
        count: 0 
      };
    }
    acc[monthKey].dueAmount += Number((curr as any).DueAmount ?? 0);
    acc[monthKey].count += 1;
    return acc;
  }, {} as Record<string, { month: string; sortKey: number; dueAmount: number; count: number }>);

  const monthlyChartData = Object.values(monthlyData)
    .sort((a, b) => a.sortKey - b.sortKey);

  return (
    <div className="w-full">
      <Card className="w-full shadow-sm">
        <CardHeader>
          <CardTitle>{header}</CardTitle>
          <CardDescription>
            {cardDescription}
            {totalSum != null && (
              <span className="block mt-1 font-semibold text-foreground">
                Total: ${totalSum.toLocaleString()}
              </span>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="pl-2">
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={monthlyChartData}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis 
                  dataKey="month" 
                  stroke="#888888" 
                  fontSize={12} 
                  tickLine={false} 
                  axisLine={false}
                  tick={{ fill: 'hsl(var(--muted-foreground))' }} 
                />
                <YAxis
                  stroke="#888888"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(value) => `$${(value / 1000).toFixed(0)}k`}
                  tick={{ fill: 'hsl(var(--muted-foreground))' }}
                />
                <Tooltip 
                  cursor={{ fill: 'hsl(var(--muted)/0.2)' }}
                  contentStyle={{ 
                    backgroundColor: 'hsl(var(--popover))', 
                    borderColor: 'hsl(var(--border))',
                    borderRadius: 'var(--radius)',
                    color: 'hsl(var(--popover-foreground))'
                  }}
                  formatter={(value: number) => [`$${value.toLocaleString()}`, 'Due Amount']}
                  labelFormatter={(label) => `Month: ${label}`}
                />
                <Legend 
                  verticalAlign="top" 
                  height={36}
                  formatter={() => (
                    <span className="text-xs text-muted-foreground ml-1">Due Amount</span>
                  )}
                />
                <Bar dataKey="dueAmount" name="dueAmount" radius={[4, 4, 0, 0]} fill="hsl(var(--chart-2))" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
