import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { 
  Plus, 
  Pencil, 
  Trash2, 
  Check, 
  X,
  Search,
  Link2,
  Zap,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Filter,
  AlertTriangle,
  Info,
  Loader2
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { Carc, Rarc, CarcRarcAction, CarcRarcLink } from "@shared/schema";

type LinkWithActions = CarcRarcLink & { 
  actions: CarcRarcAction[];
  carcDescription?: string;
  rarcDescription?: string;
};

export default function CarcRarcPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState("carc");
  const [searchQuery, setSearchQuery] = useState("");
  
  // CARC Dialog state
  const [carcDialogOpen, setCarcDialogOpen] = useState(false);
  const [editingCarc, setEditingCarc] = useState<Carc | null>(null);
  const [carcForm, setCarcForm] = useState({ carcCode: "", description: "", isActive: true, sourceVersion: "" });
  
  // RARC Dialog state
  const [rarcDialogOpen, setRarcDialogOpen] = useState(false);
  const [editingRarc, setEditingRarc] = useState<Rarc | null>(null);
  const [rarcForm, setRarcForm] = useState({ rarcCode: "", description: "", isActive: true, sourceVersion: "" });
  
  // Delete confirmation
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ type: "carc" | "rarc"; code: string } | null>(null);
  
  // Action Dialog state
  const [actionDialogOpen, setActionDialogOpen] = useState(false);
  const [selectedCarcRarc, setSelectedCarcRarc] = useState<{ carcCode: string; rarcCode: string } | null>(null);
  const [actionForm, setActionForm] = useState({ actionOrder: 1, actionText: "" });

  // Combinations Tab state
  const [comboSearchQuery, setComboSearchQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [denialFilter, setDenialFilter] = useState<string>("all");
  const [expandedLinks, setExpandedLinks] = useState<Set<string>>(new Set());
  const [aiLoadingLinks, setAiLoadingLinks] = useState<Set<string>>(new Set());

  // Queries
  const { data: carcs = [], isLoading: carcsLoading } = useQuery<Carc[]>({
    queryKey: ["/api/carc"],
  });

  const { data: rarcs = [], isLoading: rarcsLoading } = useQuery<Rarc[]>({
    queryKey: ["/api/rarc"],
  });

  const { data: links = [], isLoading: linksLoading } = useQuery<LinkWithActions[]>({
    queryKey: ["/api/carc-rarc-links/with-actions"],
  });

  // Mutations
  const createCarcMutation = useMutation({
    mutationFn: async (data: typeof carcForm) => {
      const res = await apiRequest("POST", "/api/carc", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc"] });
      toast({ title: "Success", description: "CARC code created successfully." });
      setCarcDialogOpen(false);
      resetCarcForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const updateCarcMutation = useMutation({
    mutationFn: async ({ code, data }: { code: string; data: Partial<typeof carcForm> }) => {
      const res = await apiRequest("PATCH", `/api/carc/${code}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc"] });
      toast({ title: "Success", description: "CARC code updated successfully." });
      setCarcDialogOpen(false);
      resetCarcForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteCarcMutation = useMutation({
    mutationFn: async (code: string) => {
      await apiRequest("DELETE", `/api/carc/${code}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc"] });
      toast({ title: "Success", description: "CARC code deleted successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const createRarcMutation = useMutation({
    mutationFn: async (data: typeof rarcForm) => {
      const res = await apiRequest("POST", "/api/rarc", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rarc"] });
      toast({ title: "Success", description: "RARC code created successfully." });
      setRarcDialogOpen(false);
      resetRarcForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const updateRarcMutation = useMutation({
    mutationFn: async ({ code, data }: { code: string; data: Partial<typeof rarcForm> }) => {
      const res = await apiRequest("PATCH", `/api/rarc/${code}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rarc"] });
      toast({ title: "Success", description: "RARC code updated successfully." });
      setRarcDialogOpen(false);
      resetRarcForm();
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteRarcMutation = useMutation({
    mutationFn: async (code: string) => {
      await apiRequest("DELETE", `/api/rarc/${code}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/rarc"] });
      toast({ title: "Success", description: "RARC code deleted successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const createLinkMutation = useMutation({
    mutationFn: async (data: { carcCode: string; rarcCode: string }) => {
      const res = await apiRequest("POST", "/api/carc-rarc-links", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links"] });
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links/with-actions"] });
      toast({ title: "Success", description: "CARC-RARC link created successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const createActionMutation = useMutation({
    mutationFn: async (data: { carcCode: string; rarcCode: string; actionOrder: number; actionText: string }) => {
      const res = await apiRequest("POST", "/api/carc-rarc-actions", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links/with-actions"] });
      toast({ title: "Success", description: "Action created successfully." });
      setActionDialogOpen(false);
      setActionForm({ actionOrder: 1, actionText: "" });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const updateLinkMutation = useMutation({
    mutationFn: async ({ carcCode, rarcCode, data }: { carcCode: string; rarcCode: string; data: Partial<CarcRarcLink> }) => {
      const res = await apiRequest("PATCH", `/api/carc-rarc-links/${carcCode}/${rarcCode}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links/with-actions"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const deleteActionMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/carc-rarc-actions/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links/with-actions"] });
      toast({ title: "Success", description: "Action deleted successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const generateAiActionsMutation = useMutation({
    mutationFn: async ({ carcCode, rarcCode, carcDesc, rarcDesc }: { carcCode: string; rarcCode: string; carcDesc: string; rarcDesc: string }) => {
      const res = await apiRequest("POST", "/api/llm/generate-actions", {
        carcCode,
        rarcCode,
        carcDescription: carcDesc,
        rarcDescription: rarcDesc,
      });
      return res.json();
    },
    onSuccess: (data, variables) => {
      const linkKey = `${variables.carcCode}-${variables.rarcCode}`;
      setAiLoadingLinks(prev => {
        const next = new Set(prev);
        next.delete(linkKey);
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["/api/carc-rarc-links/with-actions"] });
      toast({ title: "Success", description: "AI actions generated and saved." });
    },
    onError: (error: Error, variables) => {
      const linkKey = `${variables.carcCode}-${variables.rarcCode}`;
      setAiLoadingLinks(prev => {
        const next = new Set(prev);
        next.delete(linkKey);
        return next;
      });
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  // Helper functions
  const resetCarcForm = () => {
    setCarcForm({ carcCode: "", description: "", isActive: true, sourceVersion: "" });
    setEditingCarc(null);
  };

  const resetRarcForm = () => {
    setRarcForm({ rarcCode: "", description: "", isActive: true, sourceVersion: "" });
    setEditingRarc(null);
  };

  const openCarcEdit = (carc: Carc) => {
    setEditingCarc(carc);
    setCarcForm({
      carcCode: carc.carcCode,
      description: carc.description,
      isActive: carc.isActive,
      sourceVersion: carc.sourceVersion || "",
    });
    setCarcDialogOpen(true);
  };

  const openRarcEdit = (rarc: Rarc) => {
    setEditingRarc(rarc);
    setRarcForm({
      rarcCode: rarc.rarcCode,
      description: rarc.description,
      isActive: rarc.isActive,
      sourceVersion: rarc.sourceVersion || "",
    });
    setRarcDialogOpen(true);
  };

  const handleCarcSubmit = () => {
    if (editingCarc) {
      updateCarcMutation.mutate({ code: editingCarc.carcCode, data: carcForm });
    } else {
      createCarcMutation.mutate(carcForm);
    }
  };

  const handleRarcSubmit = () => {
    if (editingRarc) {
      updateRarcMutation.mutate({ code: editingRarc.rarcCode, data: rarcForm });
    } else {
      createRarcMutation.mutate(rarcForm);
    }
  };

  const handleDelete = () => {
    if (deleteTarget) {
      if (deleteTarget.type === "carc") {
        deleteCarcMutation.mutate(deleteTarget.code);
      } else {
        deleteRarcMutation.mutate(deleteTarget.code);
      }
      setDeleteConfirmOpen(false);
      setDeleteTarget(null);
    }
  };

  const filteredCarcs = carcs.filter(c => 
    c.carcCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
    c.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredRarcs = rarcs.filter(r => 
    r.rarcCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
    r.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  // Helper functions for Combinations tab
  const getCarcGroup = (carcCode: string): string => {
    if (carcCode.startsWith("CO")) return "CO";
    if (carcCode.startsWith("PR")) return "PR";
    if (carcCode.startsWith("OA")) return "OA";
    if (carcCode.startsWith("PI")) return "PI";
    return "Other";
  };

  const toggleLinkExpanded = (linkKey: string) => {
    setExpandedLinks(prev => {
      const next = new Set(prev);
      if (next.has(linkKey)) {
        next.delete(linkKey);
      } else {
        next.add(linkKey);
      }
      return next;
    });
  };

  const handleGenerateAiActions = (link: LinkWithActions) => {
    const linkKey = `${link.carcCode}-${link.rarcCode}`;
    setAiLoadingLinks(prev => new Set(prev).add(linkKey));
    generateAiActionsMutation.mutate({
      carcCode: link.carcCode,
      rarcCode: link.rarcCode,
      carcDesc: link.carcDescription || "",
      rarcDesc: link.rarcDescription || "",
    });
  };

  const handleDenialToggle = (link: LinkWithActions, isDenial: boolean) => {
    updateLinkMutation.mutate({
      carcCode: link.carcCode,
      rarcCode: link.rarcCode,
      data: { isDenial },
    });
  };

  const filteredLinks = useMemo(() => {
    return links.filter(link => {
      const matchesSearch = comboSearchQuery === "" ||
        link.carcCode.toLowerCase().includes(comboSearchQuery.toLowerCase()) ||
        link.rarcCode.toLowerCase().includes(comboSearchQuery.toLowerCase()) ||
        (link.carcDescription?.toLowerCase().includes(comboSearchQuery.toLowerCase()) ?? false) ||
        (link.rarcDescription?.toLowerCase().includes(comboSearchQuery.toLowerCase()) ?? false);

      const matchesGroup = groupFilter === "all" || getCarcGroup(link.carcCode) === groupFilter;
      
      const matchesDenial = denialFilter === "all" ||
        (denialFilter === "denial" && link.isDenial === true) ||
        (denialFilter === "non-denial" && link.isDenial !== true);

      return matchesSearch && matchesGroup && matchesDenial;
    });
  }, [links, comboSearchQuery, groupFilter, denialFilter]);

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">CARC/RARC Master</h1>
          <p className="text-muted-foreground mt-1">Manage Claim Adjustment Reason Codes and Remittance Advice Remark Codes</p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid w-full grid-cols-3 max-w-md cursor-pointer">
          <TabsTrigger value="carc" data-testid="tab-carc" className="cursor-pointer">CARC Codes</TabsTrigger>
          <TabsTrigger value="rarc" data-testid="tab-rarc" className="cursor-pointer">RARC Codes</TabsTrigger>
          <TabsTrigger value="combinations" data-testid="tab-combinations" className="cursor-pointer">Combinations</TabsTrigger>
        </TabsList>

        {/* CARC Tab */}
        <TabsContent value="carc" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>CARC Codes</CardTitle>
                  <CardDescription>Claim Adjustment Reason Codes (ANSI X12 standard)</CardDescription>
                </div>
                <Button onClick={() => { resetCarcForm(); setCarcDialogOpen(true); }} data-testid="button-add-carc" className="cursor-pointer">
                  <Plus className="mr-2 h-4 w-4" />
                  Add CARC
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <div className="relative max-w-sm">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search CARC codes..."
                    className="pl-9"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    data-testid="input-search-carc"
                  />
                </div>
              </div>

              {carcsLoading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                </div>
              ) : filteredCarcs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <p>No CARC codes found. Add your first CARC code to get started.</p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[100px]">Code</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="w-[100px]">Status</TableHead>
                      <TableHead className="w-[120px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredCarcs.map((carc) => (
                      <TableRow key={carc.carcCode} data-testid={`row-carc-${carc.carcCode}`}>
                        <TableCell className="font-medium">{carc.carcCode}</TableCell>
                        <TableCell className="max-w-[400px] truncate">{carc.description}</TableCell>
                        <TableCell>
                          <Badge variant={carc.isActive ? "default" : "secondary"}>
                            {carc.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openCarcEdit(carc)}
                              data-testid={`button-edit-carc-${carc.carcCode}`}
                              className="cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button 
                              variant="ghost" 
                              size="sm" 
                              className="text-destructive cursor-pointer"
                              onClick={() => { setDeleteTarget({ type: "carc", code: carc.carcCode }); setDeleteConfirmOpen(true); }}
                              data-testid={`button-delete-carc-${carc.carcCode}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* RARC Tab */}
        <TabsContent value="rarc" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>RARC Codes</CardTitle>
                  <CardDescription>Remittance Advice Remark Codes</CardDescription>
                </div>
                <Button onClick={() => { resetRarcForm(); setRarcDialogOpen(true); }} data-testid="button-add-rarc" className="cursor-pointer">
                  <Plus className="mr-2 h-4 w-4" />
                  Add RARC
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <div className="relative max-w-sm">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search RARC codes..."
                    className="pl-9"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    data-testid="input-search-rarc"
                  />
                </div>
              </div>

              {rarcsLoading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                </div>
              ) : filteredRarcs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <p>No RARC codes found. Add your first RARC code to get started.</p>
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[100px]">Code</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead className="w-[100px]">Status</TableHead>
                      <TableHead className="w-[120px]">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredRarcs.map((rarc) => (
                      <TableRow key={rarc.rarcCode} data-testid={`row-rarc-${rarc.rarcCode}`}>
                        <TableCell className="font-medium">{rarc.rarcCode}</TableCell>
                        <TableCell className="max-w-[400px] truncate">{rarc.description}</TableCell>
                        <TableCell>
                          <Badge variant={rarc.isActive ? "default" : "secondary"}>
                            {rarc.isActive ? "Active" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openRarcEdit(rarc)}
                              data-testid={`button-edit-rarc-${rarc.rarcCode}`}
                              className="cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button 
                              variant="ghost" 
                              size="sm" 
                              className="text-destructive cursor-pointer"
                              onClick={() => { setDeleteTarget({ type: "rarc", code: rarc.rarcCode }); setDeleteConfirmOpen(true); }}
                              data-testid={`button-delete-rarc-${rarc.rarcCode}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Combinations Tab */}
        <TabsContent value="combinations" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>CARC + RARC Combinations</CardTitle>
                  <CardDescription>Manage denial classification, actions, and AI recommendations for code combinations</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-4 mb-4">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="Search combinations..."
                    className="pl-9"
                    value={comboSearchQuery}
                    onChange={(e) => setComboSearchQuery(e.target.value)}
                    data-testid="input-search-combinations"
                  />
                </div>
                <Select value={groupFilter} onValueChange={setGroupFilter}>
                  <SelectTrigger className="w-[140px]" data-testid="select-group-filter">
                    <Filter className="h-4 w-4 mr-2" />
                    <SelectValue className="cursor-pointer" placeholder="Group" />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="all">All Groups</SelectItem>
                    <SelectItem className="cursor-pointer" value="CO">CO - Contractual</SelectItem>
                    <SelectItem className="cursor-pointer" value="PR">PR - Patient Resp</SelectItem>
                    <SelectItem className="cursor-pointer" value="OA">OA - Other Adj</SelectItem>
                    <SelectItem className="cursor-pointer" value="PI">PI - Payer Init</SelectItem>
                    <SelectItem className="cursor-pointer" value="Other">Other</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={denialFilter} onValueChange={setDenialFilter}>
                  <SelectTrigger className="w-[150px]" data-testid="select-denial-filter" >
                    <SelectValue className="cursor-pointer" placeholder="Denial Status" />
                  </SelectTrigger>
                  <SelectContent className="cursor-pointer">
                    <SelectItem className="cursor-pointer" value="all">All Status</SelectItem>
                    <SelectItem className="cursor-pointer" value="denial">Denials Only</SelectItem>
                    <SelectItem className="cursor-pointer" value="non-denial">Non-Denials</SelectItem>
                  </SelectContent>
                </Select>
              </div>  
              {linksLoading ? (
                <div className="flex justify-center py-8">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
                </div>
              ) : filteredLinks.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <Link2 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                  <p>No CARC-RARC combinations found.</p>
                  <p className="text-sm mt-2">Combinations are created automatically when denial data is imported.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-sm text-muted-foreground mb-2">
                    Showing {filteredLinks.length} of {links.length} combinations
                  </div>
                  {filteredLinks.map((link) => {
                    const linkKey = `${link.carcCode}-${link.rarcCode}`;
                    const isExpanded = expandedLinks.has(linkKey);
                    const isAiLoading = aiLoadingLinks.has(linkKey);
                    
                    return (
                      <Collapsible key={linkKey} open={isExpanded} onOpenChange={() => toggleLinkExpanded(linkKey)}>
                        <div className="border rounded-lg p-3 hover:bg-muted/50 transition-colors" data-testid={`card-link-${linkKey}`}>
                          <div className="flex items-center justify-between gap-4">
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <CollapsibleTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="p-1 h-auto cursor-pointer"
                                  data-testid={`button-expand-${linkKey}`}
                                >
                                  {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                                </Button>
                              </CollapsibleTrigger>
                              <div className="flex gap-2">
                                <Badge variant={getCarcGroup(link.carcCode) === "CO" ? "default" : getCarcGroup(link.carcCode) === "PR" ? "secondary" : "outline"}>
                                  {link.carcCode}
                                </Badge>
                                <Badge variant="outline">{link.rarcCode}</Badge>
                              </div>
                              <div className="text-sm text-muted-foreground truncate flex-1">
                                {link.carcDescription && link.rarcDescription 
                                  ? `${link.carcDescription.slice(0, 40)}... / ${link.rarcDescription.slice(0, 40)}...`
                                  : link.carcDescription || link.rarcDescription || "No description"
                                }
                              </div>
                            </div>
                            <div className="flex items-center gap-3">
                              <div className="flex items-center gap-2">
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <div className="flex items-center gap-2">
                                        {link.isDenial ? (
                                          <AlertTriangle className="h-4 w-4 text-destructive" />
                                        ) : (
                                          <Info className="h-4 w-4 text-muted-foreground" />
                                        )}
                                        <Switch
                                          checked={link.isDenial === true}
                                          onCheckedChange={(checked) => handleDenialToggle(link, checked)}
                                          data-testid={`switch-denial-${linkKey}`}
                                        />
                                      </div>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      <p>{link.isDenial ? "Classified as Denial" : "Not classified as Denial"}</p>
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                              </div>
                              <Badge variant="secondary" className="whitespace-nowrap">
                                {link.actions.length} action{link.actions.length !== 1 ? "s" : ""}
                              </Badge>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleGenerateAiActions(link)}
                                disabled={isAiLoading}
                                data-testid={`button-ai-${linkKey}`}
                                className="cursor-pointer"
                              >
                                {isAiLoading ? (
                                  <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                                ) : (
                                  <Sparkles className="h-4 w-4 mr-1" />
                                )}
                                AI
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  setSelectedCarcRarc({ carcCode: link.carcCode, rarcCode: link.rarcCode });
                                  setActionDialogOpen(true);
                                }}
                                data-testid={`button-add-action-${linkKey}`}
                                className="cursor-pointer"
                              >
                                <Plus className="h-4 w-4 mr-1" />
                                Add
                              </Button>
                            </div>
                          </div>
                          <CollapsibleContent className="mt-3 pt-3 border-t">
                            <div className="space-y-3">
                              {link.carcDescription && (
                                <div className="text-sm">
                                  <span className="font-medium">CARC:</span> {link.carcDescription}
                                </div>
                              )}
                              {link.rarcDescription && (
                                <div className="text-sm">
                                  <span className="font-medium">RARC:</span> {link.rarcDescription}
                                </div>
                              )}
                              {link.actions.length > 0 ? (
                                <div className="space-y-2">
                                  <div className="font-medium text-sm">Actions:</div>
                                  {link.actions.map((action, idx) => (
                                    <div key={action.id} className="flex items-start gap-2 p-2 bg-muted rounded text-sm" data-testid={`action-${action.id}`}>
                                      <Badge variant="outline" className="shrink-0">{action.actionOrder}</Badge>
                                      <span className="flex-1">{action.actionText}</span>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 w-6 p-0 text-destructive hover:text-destructive"
                                        onClick={() => deleteActionMutation.mutate(action.id)}
                                        data-testid={`button-delete-action-${action.id}`}
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </Button>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-sm text-muted-foreground italic">
                                  No actions defined. Click "AI" to generate recommendations or "Add" to create manually.
                                </div>
                              )}
                              {link.notes && (
                                <div className="text-sm p-2 bg-muted/50 rounded">
                                  <span className="font-medium">Notes:</span> {link.notes}
                                </div>
                              )}
                            </div>
                          </CollapsibleContent>
                        </div>
                      </Collapsible>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* CARC Dialog */}
      <Dialog open={carcDialogOpen} onOpenChange={setCarcDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingCarc ? "Edit CARC Code" : "Add CARC Code"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="carcCode">CARC Code</Label>
              <Input
                id="carcCode"
                value={carcForm.carcCode}
                onChange={(e) => setCarcForm({ ...carcForm, carcCode: e.target.value })}
                placeholder="e.g., CO-45, PR-96"
                disabled={!!editingCarc}
                data-testid="input-carc-code"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={carcForm.description}
                onChange={(e) => setCarcForm({ ...carcForm, description: e.target.value })}
                placeholder="Describe what this code means..."
                rows={3}
                data-testid="textarea-carc-description"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="sourceVersion">Source Version (optional)</Label>
              <Input
                id="sourceVersion"
                value={carcForm.sourceVersion}
                onChange={(e) => setCarcForm({ ...carcForm, sourceVersion: e.target.value })}
                placeholder="e.g., X12-278-2024"
                data-testid="input-carc-source"
              />
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="isActive"
                checked={carcForm.isActive}
                onCheckedChange={(checked) => setCarcForm({ ...carcForm, isActive: checked })}
                data-testid="switch-carc-active"
              />
              <Label htmlFor="isActive">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCarcDialogOpen(false)} className="cursor-pointer">Cancel</Button>
            <Button onClick={handleCarcSubmit} data-testid="button-save-carc" className="cursor-pointer">
              {editingCarc ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* RARC Dialog */}
      <Dialog open={rarcDialogOpen} onOpenChange={setRarcDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingRarc ? "Edit RARC Code" : "Add RARC Code"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="rarcCode">RARC Code</Label>
              <Input
                id="rarcCode"
                value={rarcForm.rarcCode}
                onChange={(e) => setRarcForm({ ...rarcForm, rarcCode: e.target.value })}
                placeholder="e.g., N479, M51"
                disabled={!!editingRarc}
                data-testid="input-rarc-code"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rarcDescription">Description</Label>
              <Textarea
                id="rarcDescription"
                value={rarcForm.description}
                onChange={(e) => setRarcForm({ ...rarcForm, description: e.target.value })}
                placeholder="Describe what this code means..."
                rows={3}
                data-testid="textarea-rarc-description"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="rarcSourceVersion">Source Version (optional)</Label>
              <Input
                id="rarcSourceVersion"
                value={rarcForm.sourceVersion}
                onChange={(e) => setRarcForm({ ...rarcForm, sourceVersion: e.target.value })}
                placeholder="e.g., X12-278-2024"
                data-testid="input-rarc-source"
              />
            </div>
            <div className="flex items-center space-x-2">
              <Switch
                id="rarcIsActive"
                checked={rarcForm.isActive}
                onCheckedChange={(checked) => setRarcForm({ ...rarcForm, isActive: checked })}
                data-testid="switch-rarc-active"
              />
              <Label htmlFor="rarcIsActive">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRarcDialogOpen(false)} className="cursor-pointer">Cancel</Button>
            <Button onClick={handleRarcSubmit} data-testid="button-save-rarc" className="cursor-pointer">
              {editingRarc ? "Update" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete the {deleteTarget?.type.toUpperCase()} code "{deleteTarget?.code}".
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground cursor-pointer">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Action Dialog */}
      <Dialog open={actionDialogOpen} onOpenChange={setActionDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Action for {selectedCarcRarc?.carcCode} + {selectedCarcRarc?.rarcCode}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-2">
              <Label htmlFor="actionOrder">Order</Label>
              <Input
                id="actionOrder"
                type="number"
                min={1}
                value={actionForm.actionOrder}
                onChange={(e) => setActionForm({ ...actionForm, actionOrder: parseInt(e.target.value) || 1 })}
                data-testid="input-action-order"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="actionText">Action Text</Label>
              <Textarea
                id="actionText"
                value={actionForm.actionText}
                onChange={(e) => setActionForm({ ...actionForm, actionText: e.target.value })}
                placeholder="Describe the action to take..."
                rows={4}
                data-testid="textarea-action-text"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setActionDialogOpen(false)} className="cursor-pointer">Cancel</Button>
            <Button 
              onClick={() => {
                if (selectedCarcRarc) {
                  createActionMutation.mutate({
                    carcCode: selectedCarcRarc.carcCode,
                    rarcCode: selectedCarcRarc.rarcCode,
                    actionOrder: actionForm.actionOrder,
                    actionText: actionForm.actionText,
                  });
                }
              }}
              data-testid="button-save-action"
              className="cursor-pointer"
            >
              Create Action
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
