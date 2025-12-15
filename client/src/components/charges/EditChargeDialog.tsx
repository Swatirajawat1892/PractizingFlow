
import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import type { ChargeReportData } from "@shared/schema";
import { Loader2 } from "lucide-react";

interface EditChargeDialogProps {
    charge: ChargeReportData | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}

export function EditChargeDialog({ charge, open, onOpenChange }: EditChargeDialogProps) {
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const [reasonCode, setReasonCode] = useState((charge as any)?.ReasonCode1 || "");
    const [denialStatus, setDenialStatus] = useState((charge as any)?.Denial || "No");
    const [note, setNote] = useState((charge as any)?.ChargeNote || "");

    // Reset state when charge changes
    useEffect(() => {
        if (charge) {
            const c = charge as any;
            setReasonCode(c.ReasonCode1 || "");
            setDenialStatus(c.Denial || "No");
            setNote(c.ChargeNote || "");
        }
    }, [charge]);

    const mutation = useMutation({
        mutationFn: async (data: Partial<ChargeReportData>) => {
            if (!charge) return;
            const id = (charge as any).Id;
            if (id == null) {
                throw new Error("Missing charge Id for update");
            }
            const res = await apiRequest("PATCH", `/api/charges/${id}`, data);
            return res.json();
        },
        onSuccess: () => {
            toast({
                title: "Charge Updated",
                description: "The charge record has been successfully updated.",
            });
            queryClient.invalidateQueries({ queryKey: ["/api/charges"] });
            onOpenChange(false);
        },
        onError: (error: Error) => {
            toast({
                title: "Update Failed",
                description: error.message,
                variant: "destructive",
            });
        },
    });

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        mutation.mutate({
            ReasonCode1: reasonCode,
            Denial: denialStatus,
            ChargeNote: note,
            ChargeNoteDate: new Date(),
        });
    };

    if (!charge) return null;

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>Edit Charge #{(charge as any).Id}</DialogTitle>
                    <DialogDescription>
                        Update denial status and reason codes for this charge.
                    </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSubmit} className="grid gap-4 py-4">
                    <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor="status" className="text-right">
                            Denial
                        </Label>
                        <Select value={denialStatus} onValueChange={setDenialStatus}>
                            <SelectTrigger className="col-span-3">
                                <SelectValue placeholder="Select status" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="Yes">Yes (Denied)</SelectItem>
                                <SelectItem value="No">No (Paid)</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor="reason" className="text-right">
                            Reason Code
                        </Label>
                        <Input
                            id="reason"
                            value={reasonCode}
                            onChange={(e) => setReasonCode(e.target.value)}
                            className="col-span-3"
                            placeholder="e.g. CO-16"
                        />
                    </div>
                    <div className="grid grid-cols-4 items-center gap-4">
                        <Label htmlFor="note" className="text-right">
                            Note
                        </Label>
                        <Textarea
                            id="note"
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            className="col-span-3"
                            placeholder="Add internal notes..."
                        />
                    </div>
                    <DialogFooter>
                        <Button type="submit" disabled={mutation.isPending}>
                            {mutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Save Changes
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
