import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import http from "http";

import { serveStatic } from "./static";
import { setupVite } from "./vite";
import { connectDB } from "./sqldb";
import { prisma } from "./prisma";
import type { PZ_User } from "@prisma/client";

const app = express();

declare module "http" {
  interface IncomingMessage {
    rawBody?: unknown;
  }
}

// Minimal auth user shape expected by the client
interface AuthUser {
  id: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string | null;
  isActive: boolean | null;
  isApproved: boolean | null;
  mustChangePassword: boolean | null;
  isLocked: boolean | null;
}

const AUTH_COOKIE_NAME = "denialflow_auth";

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};

  return header.split(";").reduce<Record<string, string>>((acc, part) => {
    const [key, ...rest] = part.trim().split("=");
    if (!key) return acc;
    acc[key] = decodeURIComponent(rest.join("="));
    return acc;
  }, {});
}

function mapUserRecord(user: PZ_User): AuthUser {
  return {
    id: String(user.Id),
    // Frontend treats this as "email", but in our system it's really the username
    email: user.UserName,
    firstName: user.FirstName,
    lastName: user.LastName,
    role: user.IsAdmin ? "Admin" : "Viewer",
    isActive: user.Active,
    // For now we treat all active users as approved and unlocked unless hidden
    isApproved: !(user.IsHide ?? false),
    mustChangePassword: false,
    isLocked: user.IsHide ?? false,
  };
}

async function verifyPassword(user: PZ_User, plainPassword: string): Promise<boolean> {
  if (!user.UserPassword) return false;

  const stored = Buffer.isBuffer(user.UserPassword)
    ? user.UserPassword
    : Buffer.from(user.UserPassword as any);

  const input = Buffer.from(plainPassword, "utf8");
  return Buffer.compare(stored, input) === 0;
}

async function getAuthUser(req: Request): Promise<AuthUser | null> {
  const cookies = parseCookies(req);
  const rawId = cookies[AUTH_COOKIE_NAME];
  if (!rawId) return null;

  const userId = Number(rawId);
  if (!Number.isFinite(userId)) return null;

  const user = await prisma.pZ_User.findUnique({
    where: { Id: userId },
  });

  if (!user || !user.Active) {
    return null;
  }

  return mapUserRecord(user);
}

async function getAllUsers(): Promise<any> {
  const users = await prisma.pZ_User.findMany();
  return users.map(mapUserRecord);
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      // Keep raw body in case you later need it for webhooks, etc.
      (req as any).rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

// Basic request logging for API routes
app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: unknown;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(this, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        try {
          logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
        } catch {
          // ignore JSON stringify errors
        }
      }

      log(logLine);
    }
  });

  next();
});

// --- Auth API using PZ_User (UserName / UserPassword) ---

app.get("/api/auth/users", async (req, res) => {
  try {
    const users = await getAllUsers();
    return res.json(users);
  } catch (err) {
    console.error("Error in /api/auth/users:", err);
    return res.status(500).json({ message: "Failed to load users" });
  }
});

// Current user
app.get("/api/auth/user", async (req, res) => {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return res.status(401).json({ message: "Unauthenticated" });
    }
    return res.json(user);
  } catch (err) {
    console.error("Error in /api/auth/user:", err);
    return res.status(500).json({ message: "Failed to load user" });
  }
});

// Login with UserName and UserPassword (plain text -> SHA256 hash compare)
app.post("/api/auth/login", async (req, res) => {
  const { UserName, UserPassword } = req.body ?? {};

  if (!UserName || !UserPassword) {
    return res.status(400).json({ message: "UserName and UserPassword are required" });
  }

  try {
    const user = await prisma.pZ_User.findFirst({
      where: {
        UserName,
        Active: true,
      },
    });

    if (!user || !(await verifyPassword(user, UserPassword))) {
      return res.status(401).json({ message: "Invalid username or password" });
    }

    const authUser = mapUserRecord(user);

    res.cookie(AUTH_COOKIE_NAME, String(user.Id), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.json({ message: "Login successful", user: authUser });
  } catch (err) {
    console.error("Error in /api/auth/login:", err);
    return res.status(500).json({ message: "Login failed" });
  }
});

// Logout
app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME);
  return res.json({ message: "Logout successful" });
});

// Simple health check so you can verify the server is running
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

(async () => {
  const httpServer = http.createServer(app);

  // Try to connect to SQL Server on startup (logs success or error)
  try {
    await connectDB();
  } catch (err) {
    console.error("Failed to connect to SQL Server on startup:", err);
  }

  // Generic error handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err?.status || err?.statusCode || 500;
    const message = err?.message || "Internal Server Error";

    res.status(status).json({ message });
    // Log full error to console
    console.error(err);
  });

  // In production, serve the built client from /server/public
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    // In development, let Vite handle the client via middleware
    await setupVite(httpServer, app);
  }

  const port = parseInt(process.env.PORT || "4000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
    },
    () => {
      log(`serving on port ${port}`);
    },
  );
})();


