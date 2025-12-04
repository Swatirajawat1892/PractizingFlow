import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ShieldAlert, TrendingUp, Users, BarChart3, CheckCircle2 } from "lucide-react";

export default function Landing() {
  const handleLogin = () => {
    window.location.href = "/api/login";
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 via-white to-slate-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <nav className="py-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-10 w-10 rounded-lg bg-primary flex items-center justify-center">
              <ShieldAlert className="h-6 w-6 text-primary-foreground" />
            </div>
            <span className="font-heading font-bold text-xl tracking-tight">DenialFlow</span>
          </div>
          <Button onClick={handleLogin} size="lg" className="gap-2">
            Sign In
          </Button>
        </nav>

        <div className="py-20 text-center">
          <h1 className="text-5xl md:text-6xl font-heading font-bold tracking-tight mb-6 bg-gradient-to-r from-blue-600 to-cyan-600 bg-clip-text text-transparent">
            AI-Powered Medical Denial Management
          </h1>
          <p className="text-xl text-muted-foreground mb-10 max-w-2xl mx-auto">
            Streamline your revenue cycle with intelligent denial identification, analytics, and automated workflows based on CARC and RARC codes.
          </p>
          <Button onClick={handleLogin} size="lg" className="text-lg px-8 py-6 h-auto">
            Get Started
          </Button>
        </div>

        <div className="grid md:grid-cols-3 gap-6 py-16">
          <Card className="border-none shadow-lg hover:shadow-xl transition-shadow">
            <CardContent className="pt-6">
              <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
                <BarChart3 className="h-6 w-6 text-primary" />
              </div>
              <h3 className="font-heading font-semibold text-lg mb-2">Real-Time Analytics</h3>
              <p className="text-muted-foreground">
                Track denial rates, identify trends, and monitor financial impact with interactive dashboards and visualizations.
              </p>
            </CardContent>
          </Card>

          <Card className="border-none shadow-lg hover:shadow-xl transition-shadow">
            <CardContent className="pt-6">
              <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
                <TrendingUp className="h-6 w-6 text-primary" />
              </div>
              <h3 className="font-heading font-semibold text-lg mb-2">Smart Identification</h3>
              <p className="text-muted-foreground">
                Automatically identify denials using CARC and RARC codes with AI-powered pattern recognition and root cause analysis.
              </p>
            </CardContent>
          </Card>

          <Card className="border-none shadow-lg hover:shadow-xl transition-shadow">
            <CardContent className="pt-6">
              <div className="h-12 w-12 rounded-lg bg-primary/10 flex items-center justify-center mb-4">
                <Users className="h-6 w-6 text-primary" />
              </div>
              <h3 className="font-heading font-semibold text-lg mb-2">Team Collaboration</h3>
              <p className="text-muted-foreground">
                Manage user access, assign roles, and collaborate across your revenue cycle team with built-in user management.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="py-16 bg-card rounded-2xl shadow-lg px-8 md:px-16 mb-20">
          <h2 className="text-3xl font-heading font-bold text-center mb-12">Why Choose DenialFlow?</h2>
          <div className="grid md:grid-cols-2 gap-8">
            {[
              "Comprehensive denial tracking and reporting",
              "CARC/RARC code intelligence",
              "Payer-specific analytics",
              "Role-based access control",
              "Secure cloud infrastructure",
              "Real-time notifications and alerts"
            ].map((feature, i) => (
              <div key={i} className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                <span className="text-muted-foreground">{feature}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
