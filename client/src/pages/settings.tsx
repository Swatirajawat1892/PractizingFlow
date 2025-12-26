import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Slider } from "@/components/ui/slider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Bell, Lock, User, Bot, CheckCircle2, XCircle, Loader2, Key, AlertTriangle, Eye, EyeOff } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { usePermissions } from "@/hooks/usePermissions";

const LLM_PROVIDERS = [
  { value: 'openai', label: 'OpenAI', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo', 'gpt-3.5-turbo'] },
  { value: 'anthropic', label: 'Anthropic', models: ['claude-3-5-sonnet-20241022', 'claude-3-5-sonnet-20240620', 'claude-3-haiku-20240307'] },
  {
    value: 'google', label: 'Google AI', models: [
      'gemini-1.5-flash',
      'gemini-2.5-flash',
      'gemini-2.0-flash-lite',
    ]
  },
];

const DEFAULT_SYSTEM_PROMPT = `You are a medical billing specialist assistant helping healthcare organizations resolve claim denials. 
When given a CARC (Claim Adjustment Reason Code) and RARC (Remittance Advice Remark Code) combination, provide clear, actionable steps to resolve the denial.
Focus on practical actions that billing staff can take, including required documentation, appeal procedures, and follow-up steps.`;

export default function SettingsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { isViewer, isAnalyst } = usePermissions();

  // Password visibility toggles
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // LLM Settings state
  const [llmProvider, setLlmProvider] = useState('openai');
  const [llmModel, setLlmModel] = useState('gpt-4o-mini');
  const [temperature, setTemperature] = useState([0.7]);
  const [maxTokens, setMaxTokens] = useState(1000);
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_SYSTEM_PROMPT);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  // Fetch LLM settings
  const { data: llmData, isLoading: isLoadingLlm } = useQuery({
    queryKey: ['/api/settings/llm'],
    queryFn: async () => {
      const res = await fetch('/api/settings/llm', { credentials: 'include' });
      if (!res.ok) throw new Error('Failed to fetch LLM settings');
      return res.json();
    },
  });

  // Fetch Google models dynamically (so users don't save a model their API key can't access)
  const { data: googleModelsData } = useQuery({
    queryKey: ['/api/settings/llm/google-models'],
    enabled: llmProvider === 'google',
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res = await fetch('/api/settings/llm/google-models', { credentials: 'include' });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || 'Failed to fetch Google models');
      }
      return res.json();
    },
  });

  const googleModels: string[] = Array.isArray(googleModelsData?.models) ? googleModelsData.models.filter(Boolean) : [];

  // If we have a dynamic Google model list, keep the selected model valid.
  useEffect(() => {
    if (llmProvider !== 'google') return;
    if (googleModels.length === 0) return;
    if (!googleModels.includes(llmModel)) {
      setLlmModel(googleModels[0]);
    }
  }, [llmProvider, googleModelsData, llmModel]);

  // Save LLM settings mutation
  const saveLlmMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await fetch('/api/settings/llm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('Failed to save LLM settings');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/settings/llm'] });
      toast({
        title: "Settings saved",
        description: "LLM settings have been updated successfully.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Test LLM connection mutation
  const testLlmMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/settings/llm/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      return res.json();
    },
    onSuccess: (data) => {
      setTestResult(data);
    },
    onError: (error: Error) => {
      setTestResult({ success: false, message: error.message });
    },
  });

  const handleSaveLlm = () => {
    saveLlmMutation.mutate({
      provider: llmProvider,
      model: llmModel,
      temperature: temperature[0],
      maxTokens,
      systemPrompt,
    });
  };

  const handleTestConnection = () => {
    setTestResult(null);
    testLlmMutation.mutate();
  };

  // Get available models for selected provider (Google is dynamic when possible)
  const staticModels = LLM_PROVIDERS.find(p => p.value === llmProvider)?.models || [];
  const availableModels = llmProvider === 'google' && googleModels.length > 0 ? googleModels : staticModels;

  // Reset model when provider changes
  const handleProviderChange = (newProvider: string) => {
    setLlmProvider(newProvider);
    const models = LLM_PROVIDERS.find(p => p.value === newProvider)?.models || [];
    if (models.length > 0 && !models.includes(llmModel)) {
      setLlmModel(models[0]);
    }
  };

  const changePasswordMutation = useMutation({
    mutationFn: async (data: { currentPassword: string; newPassword: string }) => {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(data),
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(text || "Failed to change password");
      }
      try {
        return JSON.parse(text);
      } catch {
        return { message: text };
      }
    },
    onSuccess: (result: any) => {
      toast({
        title: "Password changed",
        description: result?.message || "Your password has been updated. Please log in again.",
      });
      // Redirect to login so user re-authenticates with new password
      setTimeout(() => {
        window.location.href = "/login";
      }, 1000);
    },
    onError: (error: Error) => {
      toast({
        title: "Failed to change password",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleChangePassword = () => {
    if (!currentPassword.trim() || !newPassword.trim() || !confirmPassword.trim()) {
      toast({
        title: "Missing information",
        description: "Please fill in all password fields.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword !== confirmPassword) {
      toast({
        title: "Password mismatch",
        description: "New password and confirm password do not match.",
        variant: "destructive",
      });
      return;
    }

    if (newPassword.length < 6) {
      toast({
        title: "Password too short",
        description: "New password must be at least 6 characters long.",
        variant: "destructive",
      });
      return;
    }

    changePasswordMutation.mutate({
      currentPassword,
      newPassword,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Settings</h2>
        <p className="text-muted-foreground">
          Manage your account settings and set e-mail preferences.
        </p>
      </div>

      <Tabs defaultValue="general" className="space-y-4">
        <TabsList>
          <TabsTrigger value="general" className="gap-2 cursor-pointer" data-testid="tab-general"><User className="h-4 w-4" /> General</TabsTrigger>

          {
            !isViewer && (
              <TabsTrigger value="llm" className="gap-2 cursor-pointer" data-testid="tab-llm"><Bot className="h-4 w-4" /> LLM Integration</TabsTrigger>
            )
          }
          <TabsTrigger value="security" className="gap-2 cursor-pointer" data-testid="tab-security"><Lock className="h-4 w-4" /> Security</TabsTrigger>
          {
            !isViewer && !isAnalyst && (
              <TabsTrigger value="notifications" className="gap-2 cursor-pointer" data-testid="tab-notifications"><Bell className="h-4 w-4" /> Notifications</TabsTrigger>
            )
          }
        </TabsList>

        <TabsContent value="general" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Profile Information</CardTitle>
              <CardDescription>
                Update your photo and personal details here.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center gap-6">
                <Avatar className="h-24 w-24 border-4 border-background shadow-sm">
                  <AvatarImage src={user?.profileImageUrl || undefined} />
                  <AvatarFallback>
                    {user?.firstName?.[0]}{user?.lastName?.[0]}
                  </AvatarFallback>
                </Avatar>
                <div className="space-y-1">
                  <h3 className="font-medium text-lg">Profile Photo</h3>
                  <p className="text-sm text-muted-foreground">
                    Profile photo is managed by your authentication provider.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="firstName">First name</Label>
                  <Input id="firstName" defaultValue={user?.firstName || ""} disabled className="bg-muted" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lastName">Last name</Label>
                  <Input id="lastName" defaultValue={user?.lastName || ""} disabled className="bg-muted" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email address</Label>
                  <Input id="email" type="email" defaultValue={user?.email || ""} disabled className="bg-muted" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role">Role</Label>
                  <Input id="role" defaultValue={user?.role || "Viewer"} disabled className="bg-muted" />
                </div>
              </div>

              <p className="text-sm text-muted-foreground">
                Your profile information is managed by your authentication provider and cannot be edited here.
              </p>

            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="llm" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>LLM Integration Settings</CardTitle>
              <CardDescription>
                Configure the AI model used to generate denial resolution recommendations.
                The LLM will analyze CARC/RARC code combinations and suggest actionable steps.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {(() => {
                const keyName =
                  llmProvider === 'openai'
                    ? 'LLM_API_KEY'
                    : llmProvider === 'anthropic'
                      ? 'ANTHROPIC_API_KEY'
                      : 'GOOGLE_API_KEY';

                const apiKeys = llmData?.apiKeys;
                const configured =
                  llmProvider === 'openai'
                    ? Boolean(apiKeys?.openai)
                    : llmProvider === 'anthropic'
                      ? Boolean(apiKeys?.anthropic)
                      : Boolean(apiKeys?.google);

                return (
                  <Alert variant={configured ? "default" : "destructive"}>
                <Key className="h-4 w-4" />
                <AlertTitle>API Key Status</AlertTitle>
                <AlertDescription>
                  {configured ? (
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-green-500" />
                      API key is configured in environment secrets.
                    </span>
                  ) : (
                    <span className="flex flex-col gap-2">
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4" />
                        No API key configured. Add <code className="bg-muted px-1 rounded">{keyName}</code> to your environment secrets.
                      </span>
                      <span className="text-sm text-muted-foreground">
                        Go to Secrets tab in your Replit project settings to add the API key securely.
                      </span>
                    </span>
                  )}
                </AlertDescription>
                  </Alert>
                );
              })()}

              {/* Provider Selection */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="llm-provider">LLM Provider</Label>
                  <Select value={llmProvider} onValueChange={handleProviderChange}>
                    <SelectTrigger id="llm-provider" data-testid="select-llm-provider" className="cursor-pointer">
                      <SelectValue placeholder="Select provider" />
                    </SelectTrigger>
                    <SelectContent>
                      {LLM_PROVIDERS.map(provider => (
                        <SelectItem key={provider.value} value={provider.value} className="cursor-pointer">
                          {provider.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="llm-model">Model</Label>
                  <Select value={llmModel} onValueChange={setLlmModel}>
                    <SelectTrigger id="llm-model" data-testid="select-llm-model">
                      <SelectValue placeholder="Select model" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableModels.map(model => (
                        <SelectItem key={model} value={model}>
                          {model}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Temperature and Max Tokens */}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-4">
                  <div className="flex justify-between">
                    <Label>Temperature</Label>
                    <span className="text-sm text-muted-foreground">{temperature[0].toFixed(1)}</span>
                  </div>
                  <Slider
                    value={temperature}
                    onValueChange={setTemperature}
                    min={0}
                    max={1}
                    step={0.1}
                    data-testid="slider-temperature"
                  />
                  <p className="text-xs text-muted-foreground">
                    Lower values produce more focused, deterministic responses. Higher values increase creativity.
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="max-tokens">Max Tokens</Label>
                  <Input
                    id="max-tokens"
                    type="number"
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(parseInt(e.target.value) || 1000)}
                    min={100}
                    max={4000}
                    data-testid="input-max-tokens"
                  />
                  <p className="text-xs text-muted-foreground">
                    Maximum number of tokens in the generated response (100-4000).
                  </p>
                </div>
              </div>

              {/* System Prompt */}
              <div className="space-y-2">
                <Label htmlFor="system-prompt">System Prompt</Label>
                <Textarea
                  id="system-prompt"
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  rows={6}
                  className="font-mono text-sm"
                  data-testid="textarea-system-prompt"
                />
                <p className="text-xs text-muted-foreground">
                  Instructions for the AI on how to generate denial resolution recommendations.
                </p>
              </div>

              {/* Test Result */}
              {testResult && (
                <Alert variant={testResult.success ? "default" : "destructive"}>
                  {testResult.success ? (
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  <AlertTitle>{testResult.success ? "Connection Successful" : "Connection Failed"}</AlertTitle>
                  <AlertDescription>{testResult.message}</AlertDescription>
                </Alert>
              )}

              {/* Action Buttons */}
              <div className="flex justify-between pt-4">
                <Button
                  variant="outline"
                  onClick={handleTestConnection}
                  disabled={testLlmMutation.isPending}
                  data-testid="button-test-connection"
                  className="cursor-pointer"
                >
                  {testLlmMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Testing...
                    </>
                  ) : (
                    "Test Connection"
                  )}
                </Button>
                <Button
                  onClick={handleSaveLlm}
                  disabled={saveLlmMutation.isPending}
                  data-testid="button-save-llm"
                  className="cursor-pointer"
                >
                  {saveLlmMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    "Save Settings"
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Password</CardTitle>
              <CardDescription>
                Change your password here. After saving, you'll be logged out.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="current">Current password</Label>
                <div className="relative">
                  <Input
                    id="current"
                    type={showCurrentPassword ? "text" : "password"}
                    className="pr-10"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground cursor-pointer"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    aria-label={showCurrentPassword ? "Hide current password" : "Show current password"}
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="new">New password</Label>
                <div className="relative">
                  <Input
                    id="new"
                    type={showNewPassword ? "text" : "password"}
                    className="pr-10"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground cursor-pointer"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    aria-label={showNewPassword ? "Hide new password" : "Show new password"}
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm">Confirm password</Label>
                <div className="relative">
                  <Input
                    id="confirm"
                    type={showConfirmPassword ? "text" : "password"}
                    className="pr-10"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-muted-foreground hover:text-foreground cursor-pointer"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  onClick={handleChangePassword}
                  disabled={changePasswordMutation.isPending}
                  className="cursor-pointer"
                >
                  {changePasswordMutation.isPending ? "Changing..." : "Change Password"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="notifications" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Notification Preferences</CardTitle>
              <CardDescription>
                Choose what you want to be notified about.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="flex items-center justify-between space-x-2">
                <div className="flex flex-col space-y-1">
                  <Label className="font-medium">Denial Alerts</Label>
                  <span className="text-sm text-muted-foreground">Receive emails when high-value claims are denied.</span>
                </div>
                <Switch defaultChecked />
              </div>
              <div className="flex items-center justify-between space-x-2">
                <div className="flex flex-col space-y-1">
                  <Label className="font-medium">Weekly Reports</Label>
                  <span className="text-sm text-muted-foreground">Get a summary of weekly denial statistics.</span>
                </div>
                <Switch defaultChecked />
              </div>
              <div className="flex items-center justify-between space-x-2">
                <div className="flex flex-col space-y-1">
                  <Label className="font-medium">System Maintenance</Label>
                  <span className="text-sm text-muted-foreground">Notifications about system updates and maintenance.</span>
                </div>
                <Switch />
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
