import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";
import { 
  LayoutDashboard, 
  Users, 
  Settings, 
  LogOut, 
  Menu,
  Search,
  ShieldAlert,
  FileText,
  AlertTriangle,
  Database,
  Link2,
  Scale,
  Bot,
  Wallet,
  ClipboardList,
  Ticket,
  Inbox,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useState } from "react";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { NotificationBell } from "@/components/layout/NotificationBell";

interface SidebarProps {
  className?: string;
}

function SidebarContent({ className }: SidebarProps) {
  const [location] = useLocation();
  const { canAccessRoute } = usePermissions();
  
  const navItems = [
    { href: "/", icon: LayoutDashboard, label: "Dashboard" },
    { href: "/ai-assistant", icon: Bot, label: "AI Assistant" },
    { href: "/charges", icon: FileText, label: "Charges & Denials" },
    { href: "/task-manager", icon: ClipboardList, label: "Task Manager" },
    { href: "/tickets", icon: Ticket, label: "Tickets" },
    { href: "/denials", icon: AlertTriangle, label: "Denials Workbench" },
    { href: "/no-payment-received", icon: Wallet, label: "No Payment Received" },
    { href: "/carc-rarc", icon: Database, label: "CARC/RARC Master" },
    { href: "/denial-rules", icon: Scale, label: "Denial Rules" },
    { href: "/users", icon: Users, label: "User Management" },
    { href: "/admin/pending-write-offs", icon: Inbox, label: "Pending Write Off's" },
    { href: "/settings", icon: Settings, label: "Settings" },
  ];

  return (
    <div className={cn("flex flex-col h-full border-r bg-sidebar text-sidebar-foreground", className)}>
      <div className="p-6 flex items-center gap-2 border-b border-sidebar-border">
        <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center">
          <ShieldAlert className="h-5 w-5 text-primary-foreground" />
        </div>
        <span className="font-heading font-bold text-lg tracking-tight">DenialFlow</span>
      </div>
      
      <div className="flex-1 py-6 px-4 space-y-1">
        {navItems
          .filter((item) => canAccessRoute(item.href))
          .map((item) => {
            const isActive = location === item.href;
            return (
              <Link key={item.href} href={item.href}>
                <div
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-all duration-200 cursor-pointer",
                    isActive
                      ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon
                    className={cn(
                      "h-4 w-4",
                      isActive ? "text-current" : "text-muted-foreground"
                    )}
                  />
                  {item.label}
                </div>
              </Link>
            );
          })}
      </div>

      {/* <div className="p-4 border-t border-sidebar-border">
        <div className="rounded-lg bg-sidebar-accent/50 p-4">
          <p className="text-xs font-medium text-foreground">Pro Plan</p>
          <p className="text-xs text-muted-foreground mt-1 mb-3">Your team has 5 seats left.</p>
          <Button variant="outline" size="sm" className="w-full text-xs h-7 cursor-pointer">Upgrade</Button>
        </div>
      </div> */}
    </div>
  );
}

export function AppLayout({ children }: { children: React.ReactNode }) {
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const { user, logout } = useAuth();
  const { canAccessRoute } = usePermissions();

  const getUserInitials = () => {
    if (!user) return "U";
    const first = user.firstName?.[0] || "";
    const last = user.lastName?.[0] || "";
    return (first + last).toUpperCase() || user.email?.[0]?.toUpperCase() || "U";
  };

  const getUserName = () => {
    if (!user) return "User";
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
    return name || user.email || "User";
  };

  const handleLogout = () => {
    logout();
  };

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop Sidebar */}
      <div className="hidden md:block w-64 shrink-0">
        <SidebarContent className="fixed w-64 h-screen" />
      </div>

      {/* Mobile Sidebar */}
      <div className="md:hidden">
        <Sheet open={isMobileOpen} onOpenChange={setIsMobileOpen}>
          <SheetContent side="left" className="p-0 w-64">
            <SidebarContent />
          </SheetContent>
        </Sheet>
      </div>

      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Header — z above page content (e.g. sticky table columns) so it never appears “under” scrolled UI */}
        <header className="h-16 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 px-6 flex items-center justify-between sticky top-0 z-[100]">
          <div className="flex items-center gap-4">
            <Sheet>
              <SheetTrigger asChild className="md:hidden">
                <Button variant="ghost" size="icon" onClick={() => setIsMobileOpen(true)}>
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
            </Sheet>
            {/* <div className="relative w-64 hidden md:block">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <input 
                className="w-full bg-secondary/50 rounded-md pl-9 pr-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                placeholder="Global search..."
              />
            </div> */}
          </div>

          <div className="flex items-center gap-4">
            <NotificationBell />
            <div className="h-6 w-px bg-border mx-1" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-9 w-9 rounded-full">
                  <Avatar className="h-9 w-9 border border-border cursor-pointer">
                    <AvatarImage src={user?.profileImageUrl || undefined} alt={getUserName()} />
                    <AvatarFallback>{getUserInitials()}</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56" align="end" forceMount>
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-1">
                    <p className="text-sm font-medium leading-none">{getUserName()}</p>
                    <p className="text-xs leading-none text-muted-foreground">{user?.email || ""}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {canAccessRoute("/settings") && (
                  <DropdownMenuItem asChild className="cursor-pointer">
                    <Link href="/settings">
                      <span className="w-full cursor-pointer">Settings</span>
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive cursor-pointer" onClick={handleLogout}>
                  <LogOut className="mr-2 h-4 w-4" />
                  Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="flex-1 min-h-0 p-6 overflow-auto">
          <div className="max-w-7xl mx-auto animate-in fade-in-50 duration-500">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
