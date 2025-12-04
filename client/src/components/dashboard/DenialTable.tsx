import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ChargeData } from "@/lib/mockData";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Search } from "lucide-react";
import { useState } from "react";

interface DenialTableProps {
  data: ChargeData[];
}

export function DenialTable({ data }: DenialTableProps) {
  const [searchTerm, setSearchTerm] = useState("");

  const filteredData = data.filter(item => 
    (item.patientName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
    (item.insuranceCompanyName || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
    (item.reasonCode1 || "").toLowerCase().includes(searchTerm.toLowerCase())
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
              {filteredData.slice(0, 10).map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">#{row.id}</TableCell>
                  <TableCell>{row.patientName || "-"}</TableCell>
                  <TableCell>{row.dosDate || "-"}</TableCell>
                  <TableCell>{row.insuranceCompanyName || "-"}</TableCell>
                  <TableCell><Badge variant="outline" className="font-mono text-xs">{row.cptCode || "-"}</Badge></TableCell>
                  <TableCell>${Number(row.chargeAmount || 0).toFixed(2)}</TableCell>
                  <TableCell>
                    {row.denial === "Yes" ? (
                      <Badge variant="destructive" className="bg-red-100 text-red-700 hover:bg-red-200 border-red-200 shadow-none">Denied</Badge>
                    ) : (
                      <Badge variant="default" className="bg-green-100 text-green-700 hover:bg-green-200 border-green-200 shadow-none">Paid</Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground" title={row.reasonCodeDescription || undefined}>
                    {row.reasonCode1 ? (
                      <span className="flex flex-col">
                        <span className="font-medium text-foreground">{row.reasonCode1}</span>
                        <span className="truncate">{row.reasonCodeDescription || "-"}</span>
                      </span>
                    ) : "-"}
                  </TableCell>
                </TableRow>
              ))}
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
