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
    "/denials",
    "/carc-rarc",
    "/denial-rules",
    "/users",
    "/settings",
  ],
  [ROLES.ANALYST]: [
    "/",
    "/ai-assistant",
    "/charges",
    "/charges/:id",
    "/denials",
    "/carc-rarc",
    "/denial-rules",
    "/settings",
    // NOTE: Analyst explicitly cannot see `/users` or `/settings`
  ],
  [ROLES.VIEWER]: [
    "/",
    "/ai-assistant",
    "/charges",
    "/charges/:id",
    "/denials",
    "/settings",
    // All other management/config routes are hidden for Viewer
  ],
};

function normalizePath(path: string): string {
  // Strip query/hash
  const cleaned = path.split("?")[0].split("#")[0];

  // Handle dynamic segments we care about (extend as needed)
  if (cleaned.startsWith("/charges/") && cleaned !== "/charges") {
    return "/charges/:id";
  }

  return cleaned;
}

export function usePermissions() {
  const { user } = useAuth();

  const role: AppRole =
    (user?.role as AppRole) ||
    ROLES.VIEWER; // Default to Viewer if role is missing

  const allowedRoutes = ROUTE_PERMISSIONS[role] ?? ROUTE_PERMISSIONS[ROLES.VIEWER];

  const canAccessRoute = (path: string): boolean => {
    const normalized = normalizePath(path);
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
  };
}


