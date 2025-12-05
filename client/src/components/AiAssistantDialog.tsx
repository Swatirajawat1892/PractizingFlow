import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bot, Loader2, Sparkles, Copy, Check, RefreshCw, AlertCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import type { ChargeReportData } from "@shared/schema";

interface AiAssistantDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  charge: ChargeReportData | null;
  carcDescription?: string;
  rarcDescription?: string;
}

export function AiAssistantDialog({
  open,
  onOpenChange,
  charge,
  carcDescription,
  rarcDescription,
}: AiAssistantDialogProps) {
  const { toast } = useToast();
  const [response, setResponse] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [responseMetadata, setResponseMetadata] = useState<{
    cached: boolean;
    model: string;
    responseTimeMs?: number;
  } | null>(null);

  const generateMutation = useMutation({
    mutationFn: async (skipCache: boolean = false) => {
      if (!charge?.reasonCode1) {
        throw new Error("No CARC code available for this denial");
      }

      const res = await apiRequest("POST", "/api/llm/generate-actions", {
        carcCode: charge.reasonCode1,
        rarcCode: charge.remarkCode1 || undefined,
        carcDescription: carcDescription,
        rarcDescription: rarcDescription,
        cptCode: charge.cptCode,
        cptDescription: charge.description,
        icdCodes: [charge.icd1, charge.icd2, charge.icd3, charge.icd4].filter(Boolean),
        modifiers: [charge.mod1, charge.mod2].filter(Boolean),
        placeOfService: charge.pos,
        chargeAmount: charge.chargeAmount?.toString(),
        denialAmount: charge.denialAmount?.toString(),
        payerName: charge.insuranceCompanyName,
        skipCache,
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || "Failed to generate recommendations");
      }
      return res.json();
    },
    onSuccess: (data) => {
      setResponse(data.response);
      setResponseMetadata({
        cached: data.cached,
        model: data.model,
        responseTimeMs: data.responseTimeMs,
      });
      if (data.cached) {
        toast({
          title: "Retrieved from cache",
          description: `Using previously generated recommendations from ${data.model}`,
        });
      }
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleCopy = async () => {
    if (response) {
      await navigator.clipboard.writeText(response);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ title: "Copied to clipboard" });
    }
  };

  const handleRegenerate = () => {
    generateMutation.mutate(true);
  };

  const handleClose = () => {
    onOpenChange(false);
    setResponse(null);
    setResponseMetadata(null);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[80vh]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bot className="h-5 w-5 text-primary" />
            AI Denial Resolution Assistant
          </DialogTitle>
          <DialogDescription>
            Get AI-powered recommendations to resolve this denial. No patient information is shared with the AI.
          </DialogDescription>
        </DialogHeader>

        {/* Denial Context Summary */}
        {charge && (
          <div className="bg-muted/50 rounded-lg p-4 space-y-2">
            <div className="flex flex-wrap gap-2">
              {charge.reasonCode1 && (
                <Badge variant="secondary" className="font-mono">
                  CARC: {charge.reasonCode1}
                </Badge>
              )}
              {charge.remarkCode1 && (
                <Badge variant="outline" className="font-mono">
                  RARC: {charge.remarkCode1}
                </Badge>
              )}
              {charge.cptCode && (
                <Badge variant="outline" className="font-mono">
                  CPT: {charge.cptCode}
                </Badge>
              )}
              {charge.pos && (
                <Badge variant="outline" className="font-mono">
                  POS: {charge.pos}
                </Badge>
              )}
            </div>
            {(charge.icd1 || charge.icd2 || charge.icd3 || charge.icd4) && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>ICD:</span>
                {[charge.icd1, charge.icd2, charge.icd3, charge.icd4]
                  .filter(Boolean)
                  .map((icd, i) => (
                    <Badge key={i} variant="outline" className="font-mono text-xs">
                      {icd}
                    </Badge>
                  ))}
              </div>
            )}
            {(charge.mod1 || charge.mod2) && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>Modifiers:</span>
                {[charge.mod1, charge.mod2].filter(Boolean).map((mod, i) => (
                  <Badge key={i} variant="outline" className="font-mono text-xs">
                    {mod}
                  </Badge>
                ))}
              </div>
            )}
            <div className="flex items-center gap-4 text-sm text-muted-foreground">
              {charge.insuranceCompanyName && (
                <span>Payer: {charge.insuranceCompanyName}</span>
              )}
              {charge.denialAmount && (
                <span className="text-red-600 font-medium">
                  Denial: ${parseFloat(charge.denialAmount.toString()).toLocaleString()}
                </span>
              )}
            </div>
          </div>
        )}

        {/* Response Area */}
        <div className="flex-1 min-h-[200px]">
          {!response && !generateMutation.isPending && (
            <div className="flex flex-col items-center justify-center h-full py-8 text-center">
              <Sparkles className="h-12 w-12 text-primary/50 mb-4" />
              <p className="text-muted-foreground mb-4">
                Click the button below to generate AI-powered recommendations for resolving this denial.
              </p>
              <Button
                onClick={() => generateMutation.mutate(false)}
                disabled={!charge?.reasonCode1}
                data-testid="button-generate-ai"
              >
                <Bot className="mr-2 h-4 w-4" />
                Generate Recommendations
              </Button>
              {!charge?.reasonCode1 && (
                <p className="text-sm text-destructive mt-2 flex items-center gap-1">
                  <AlertCircle className="h-4 w-4" />
                  No CARC code available for this denial
                </p>
              )}
            </div>
          )}

          {generateMutation.isPending && (
            <div className="flex flex-col items-center justify-center h-full py-8">
              <Loader2 className="h-8 w-8 animate-spin text-primary mb-4" />
              <p className="text-muted-foreground">Analyzing denial and generating recommendations...</p>
            </div>
          )}

          {response && (
            <div className="space-y-3">
              {responseMetadata && (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {responseMetadata.cached ? (
                      <Badge variant="secondary">Cached Response</Badge>
                    ) : (
                      <Badge variant="default">Fresh Response</Badge>
                    )}
                    <Badge variant="outline">{responseMetadata.model}</Badge>
                    {responseMetadata.responseTimeMs && (
                      <span className="text-xs text-muted-foreground">
                        {responseMetadata.responseTimeMs}ms
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="sm" onClick={handleCopy}>
                      {copied ? (
                        <Check className="h-4 w-4 text-green-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleRegenerate}
                      disabled={generateMutation.isPending}
                      data-testid="button-regenerate-ai"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
              <ScrollArea className="h-[300px] rounded-md border p-4">
                <div className="prose prose-sm dark:prose-invert max-w-none whitespace-pre-wrap">
                  {response}
                </div>
              </ScrollArea>
            </div>
          )}
        </div>

        {/* Privacy Notice */}
        <div className="text-xs text-muted-foreground bg-muted/30 rounded p-2 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 flex-shrink-0 mt-0.5" />
          <span>
            <strong>Privacy:</strong> Only billing codes (CARC, RARC, CPT, ICD, modifiers) and financial information are shared with the AI. 
            No patient-identifiable information (names, dates of birth, addresses, SSN, etc.) is ever transmitted.
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
