import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import NoPermission from "@/pages/no-permission";
import Dashboard from "@/pages/dashboard";
import ChargesPage from "@/pages/charges";
import ChargeDetailsPage from "@/pages/charge-details";
import ChargeTimelinePage from "@/pages/charge-timeline";
import DenialsPage from "@/pages/denials";
import NoPaymentReceivedPage from "@/pages/no-payment-received";
import TaskManagerPage from "@/pages/task-manager";
import CarcRarcPage from "@/pages/carc-rarc";
import DenialRulesPage from "@/pages/denial-rules";
import AIDenialAssistant from "@/pages/ai-denial-assistant";
import UsersPage from "@/pages/users";
import SettingsPage from "@/pages/settings";
import TicketsPage from "@/pages/tickets";
import TicketDetailsPage from "@/pages/ticket-details";
import CreateTicketPage from "@/pages/create-ticket";
import EditTicketPage from "@/pages/edit-ticket";
import AdminPendingWriteOffsPage from "@/pages/admin-pending-write-offs";
import Login from "@/pages/login";
import ForgotPassword from "@/pages/forgot-password";
import ResetPassword from "@/pages/reset-password";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import Register from "@/pages/register";
import ForceChangePassword from "@/pages/force-change-password";

const PUBLIC_ROUTES = ["/login", "/forgot-password", "/reset-password", "/register"];

interface ProtectedRouteProps {
  path: string;
  component: React.ComponentType<any>;
}

function ProtectedRoute({ path, component: Component }: ProtectedRouteProps) {
  const { canAccessRoute } = usePermissions();

  return (
    <Route
      path={path}
      component={() =>
        canAccessRoute(path) ? <Component /> : <NoPermission />
      }
    />
  );
}

function Router() {
  const { isAuthenticated, isLoading, user } = useAuth();
  const [location] = useLocation();

  const isPublicRoute = PUBLIC_ROUTES.some(route => location.startsWith(route));

  if (isPublicRoute) {
    return (
      <Switch>
        <Route path="/login" component={Login} />
        <Route path="/register" component={Register} />
        <Route path="/forgot-password" component={ForgotPassword} />
        <Route path="/reset-password" component={ResetPassword} />
      </Switch>
    );
  }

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
    return <Login />;
  }

  if (user?.mustChangePassword) {
    return <ForceChangePassword />;
  }

  return (
    <AppLayout>
      <Switch>
        <ProtectedRoute path="/" component={Dashboard} />
        <ProtectedRoute path="/charges" component={ChargesPage} />
        <ProtectedRoute path="/charges/:id" component={ChargeDetailsPage} />
        <ProtectedRoute path="/charges/:id/timeline" component={ChargeTimelinePage} />
        <ProtectedRoute path="/task-manager" component={TaskManagerPage} />
        <ProtectedRoute path="/denials" component={DenialsPage} />
        <ProtectedRoute path="/no-payment-received" component={NoPaymentReceivedPage} />
        <ProtectedRoute path="/ai-assistant" component={AIDenialAssistant} />
        <ProtectedRoute path="/tickets" component={TicketsPage} />
        <ProtectedRoute path="/tickets/new" component={CreateTicketPage} />
        <ProtectedRoute path="/tickets/:id/edit" component={EditTicketPage} />
        <ProtectedRoute path="/tickets/:id" component={TicketDetailsPage} />
        <ProtectedRoute path="/admin/pending-write-offs" component={AdminPendingWriteOffsPage} />
        <ProtectedRoute path="/carc-rarc" component={CarcRarcPage} />
        <ProtectedRoute path="/denial-rules" component={DenialRulesPage} />
        <ProtectedRoute path="/users" component={UsersPage} />
        <ProtectedRoute path="/settings" component={SettingsPage} />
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
