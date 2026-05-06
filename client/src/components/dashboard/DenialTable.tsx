import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import type { ChargeReportData } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Search } from "lucide-react";
import { useState } from "react";
import { formatDateOnly } from "@/lib/date";

interface DenialTableProps {
  data: ChargeReportData[];
}

export function DenialTable({ data }: DenialTableProps) {
  const [searchTerm, setSearchTerm] = useState("");

  const filteredData = data.filter((item) =>
    ((item as any).PatientName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
    ((item as any).InsuranceCompanyName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
    ((item as any).ReasonCode1 || "").toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <CardTitle>Recent Charges & Denials</CardTitle>
        <div className="relative w-64">
          <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder="Search patient, payer, or code..." 
            className="pl-8 h-9"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </CardHeader>
      <CardContent>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead className="w-[100px]">ID</TableHead>
                <TableHead>Patient</TableHead>
                <TableHead>DOS</TableHead>
                <TableHead>Payer</TableHead>
                <TableHead>CPT</TableHead>
                <TableHead>Charge</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Reason</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredData.slice(0, 10).map((row) => {
                const r = row as any;
                return (
                <TableRow key={r.Id}>
                  <TableCell className="font-medium">#{r.Id}</TableCell>
                  <TableCell>{r.PatientName || "-"}</TableCell>
                  <TableCell className="tabular-nums whitespace-nowrap">{formatDateOnly(r.DosDate)}</TableCell>
                  <TableCell>{r.InsuranceCompanyName || "-"}</TableCell>
                  <TableCell><Badge variant="outline" className="font-mono text-xs">{r.CptCode || "-"}</Badge></TableCell>
                  <TableCell>${Number(r.ChargeAmount ?? 0).toFixed(2)}</TableCell>
                  <TableCell>
                    {r.Denial === "Yes" ? (
                      <Badge variant="destructive" className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200 shadow-none">Denied</Badge>
                    ) : (
                      <Badge variant="default" className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200 shadow-none">Paid</Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground" title={r.ReasonCodeDescription || undefined}>
                    {r.ReasonCode1 ? (
                      <span className="flex flex-col">
                        <span className="font-medium text-foreground">{r.ReasonCode1}</span>
                        <span className="truncate">{r.ReasonCodeDescription || "-"}</span>
                      </span>
                    ) : "-"}
                  </TableCell>
                </TableRow>
              )})}
            </TableBody>
          </Table>
        </div>
        <div className="mt-4 text-xs text-center text-muted-foreground">
          Showing top 10 results of {filteredData.length}
        </div>
      </CardContent>
    </Card>
  );
}
