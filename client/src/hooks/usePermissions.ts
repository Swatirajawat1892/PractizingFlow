import { useAuth } from "./useAuth";

export const ROLES = {
  ADMIN: "Admin",
  ANALYST: "Analyst",
  VIEWER: "Viewer",
} as const;

export type AppRole = (typeof ROLES)[keyof typeof ROLES];

// Define which routes each role is allowed to see/access in the main app shell.
// (Auth-related routes like /login are handled separately in App.tsx.)
const ROUTE_PERMISSIONS: Record<AppRole, string[]> = {
  [ROLES.ADMIN]: [
    "/",
    "/ai-assistant",
    "/charges",
    "/charges/:id",
    "/charges/:id/timeline",
    "/task-manager",
    "/tickets",
    "/tickets/:id",
    "/denials",
    "/no-payment-received",
    "/carc-rarc",
    "/denial-rules",
    "/users",
    "/admin/pending-write-offs",
    "/settings",
  ],
  [ROLES.ANALYST]: [
    "/",
    "/ai-assistant",
    "/charges",
    "/charges/:id",
    "/charges/:id/timeline",
    "/task-manager",
    "/tickets",
    "/tickets/:id",
    "/denials",
    "/no-payment-received",
    "/carc-rarc",
    "/denial-rules",
    "/settings",
  ],
  [ROLES.VIEWER]: [
    "/",
    "/ai-assistant",
    "/charges",
    "/charges/:id",
    "/charges/:id/timeline",
    "/task-manager",
    "/tickets",
    "/tickets/:id",
    "/denials",
    "/no-payment-received",
    "/settings",
  ],
};

function normalizePath(path: string): string {
  // Strip query/hash
  const cleaned = path.split("?")[0].split("#")[0];

  // Handle dynamic segments we care about (extend as needed)
  if (cleaned.startsWith("/charges/") && cleaned !== "/charges") {
    if (cleaned.endsWith("/timeline")) return "/charges/:id/timeline";
    return "/charges/:id";
  }

  if (cleaned.startsWith("/tickets/") && cleaned !== "/tickets") {
    return "/tickets/:id";
  }

  if (cleaned === "/admin/pending-write-offs") {
    return "/admin/pending-write-offs";
  }

  return cleaned;
}

export function usePermissions() {
  const { user } = useAuth();

  const role: AppRole =
    (user?.role as AppRole) ||
    ROLES.VIEWER; // Default to Viewer if role is missing

  const allowedRoutes = ROUTE_PERMISSIONS[role] ?? ROUTE_PERMISSIONS[ROLES.VIEWER];

  /** Practice admin position (3) or global Admin role — pending write-off queue. */
  const canAccessPendingWriteOffAdminPage =
    role === ROLES.ADMIN || Number((user as { positionId?: unknown } | null | undefined)?.positionId) === 3;

  const canAccessRoute = (path: string): boolean => {
    const normalized = normalizePath(path);
    if (normalized === "/admin/pending-write-offs") {
      return canAccessPendingWriteOffAdminPage;
    }
    return allowedRoutes.includes(normalized);
  };

  const isAdmin = role === ROLES.ADMIN;
  const isAnalyst = role === ROLES.ANALYST;
  const isViewer = role === ROLES.VIEWER;

  return {
    role,
    isAdmin,
    isAnalyst,
    isViewer,
    canAccessRoute,
    canAccessPendingWriteOffAdminPage,
  };
}


