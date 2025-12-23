import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle } from "lucide-react";

export default function NoPermission() {
  return (
    <div className="min-h-[70vh] w-full flex items-center justify-center bg-gray-50 overflow-none">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex mb-4 gap-2">
            <AlertCircle className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-gray-900">Access Denied</h1>
          </div>

          <p className="mt-2 text-sm text-gray-700 font-medium">
            You don&apos;t have permission to view this page.
          </p>
          <p className="mt-2 text-xs text-gray-600">
            If you believe this is a mistake, please contact your administrator.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}


