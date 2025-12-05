// Referenced from blueprint:javascript_log_in_with_replit
import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/dashboard";
import ChargesPage from "@/pages/charges";
import ChargeDetailsPage from "@/pages/charge-details";
import DenialsPage from "@/pages/denials";
import CarcRarcPage from "@/pages/carc-rarc";
import DenialRulesPage from "@/pages/denial-rules";
import AIDenialAssistant from "@/pages/ai-denial-assistant";
import UsersPage from "@/pages/users";
import SettingsPage from "@/pages/settings";
import Landing from "@/pages/landing";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/hooks/useAuth";

function Router() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Landing />;
  }

  return (
    <AppLayout>
      <Switch>
        <Route path="/" component={Dashboard} />
        <Route path="/charges" component={ChargesPage} />
        <Route path="/charges/:id" component={ChargeDetailsPage} />
        <Route path="/denials" component={DenialsPage} />
        <Route path="/ai-assistant" component={AIDenialAssistant} />
        <Route path="/carc-rarc" component={CarcRarcPage} />
        <Route path="/denial-rules" component={DenialRulesPage} />
        <Route path="/users" component={UsersPage} />
        <Route path="/settings" component={SettingsPage} />
        <Route component={NotFound} />
      </Switch>
    </AppLayout>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
