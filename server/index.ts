import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import http from "http";

import { serveStatic } from "./static";
import { setupVite } from "./vite";
import { connectDB } from "./sqldb";
import { prisma } from "./prisma";
import type { ChargesReportData, PZ_User } from "@prisma/client";

// Ensure BigInt values from SQL Server (e.g. Id bigint) can be safely JSON-serialized
// without per-record mapping. Values are converted to numbers when safe, otherwise strings.
(BigInt.prototype as any).toJSON = function () {
  const asNumber = Number(this);
  return Number.isFinite(asNumber) ? asNumber : this.toString();
};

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

// --- Charges API using ChargesReportData view/table ---

// Helper to enforce authentication for protected routes
async function requireAuth(req: Request, res: Response): Promise<AuthUser | null> {
  const user = await getAuthUser(req);
  if (!user) {
    res.status(401).json({ message: "Unauthenticated" });
    return null;
  }
  return user;
}

// Fields that are needed by all current UI consumers of `/api/charges`
// (Dashboard stats + charts, Dashboard table, Charges list table).
// Returning only these keeps the payload and DB work much smaller.
const chargesListSelect = {
  Id: true,
  PatientName: true,
  DosDate: true,
  InsuranceCompanyName: true,
  CptCode: true,
  ChargeAmount: true,
  DenialAmount: true,
  Denial: true,
  ReasonCode1: true,
  ReasonCodeDescription: true,
  CreatedDate: true,
};

// List charges (used by Dashboard, Charges list, etc.)
app.get("/api/charges", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { page, pageSize, search, status } = req.query;

  // If any pagination/filter query params are present, return a paginated response
  if (page || pageSize || search || status) {
    const pageNum = Number(page) > 0 ? Number(page) : 1;
    const limit = Number(pageSize) > 0 ? Number(pageSize) : 25;
    const skip = (pageNum - 1) * limit;

    const where: any = {};

    // Status filter (denied vs paid)
    if (status === "denied") {
      where.Denial = "Yes";
    } else if (status === "paid") {
      where.Denial = "No";
    }

    // Search filter on a few key columns
    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim();
      where.OR = [
        { PatientName: { contains: q } },
        { InsuranceCompanyName: { contains: q } },
        { CptCode: { contains: q } },
        { ReasonCode1: { contains: q } },
      ];
    }

    try {
      const tStart = Date.now();

      // Fetch current page of records
      const findStart = Date.now();
      const records = await prisma.chargesReportData.findMany({
        select: chargesListSelect,
        where,
        skip,
        take: limit,
        // Use Id (clustered primary key) for ordering to leverage the index
        // while still roughly reflecting recency.
        orderBy: { Id: "desc" },
      });
      const findDuration = Date.now() - findStart;

      // Fetch total count for pagination
      const countStart = Date.now();
      const total = await prisma.chargesReportData.count({ where });
      const countDuration = Date.now() - countStart;

      const totalDuration = Date.now() - tStart;

      log(
        `GET /api/charges paginated: findMany=${findDuration}ms, count=${countDuration}ms, total=${totalDuration}ms`,
        "charges",
      );

      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

      return res.json({
        data: records,
        total,
        page: pageNum,
        pageSize: limit,
        totalPages,
      });
    } catch (err) {
      console.error("Error in paginated /api/charges:", err);
      return res.status(500).json({ message: "Failed to load charges" });
    }
  }

  try {
    const tStart = Date.now();

    // For now, return the most recent 500 records for UI analytics
    const records = await prisma.chargesReportData.findMany({
      select: chargesListSelect,
      take: 500,
      orderBy: { Id: "desc" },
    });

    const totalDuration = Date.now() - tStart;
    log(`GET /api/charges dashboard: findMany=${totalDuration}ms`, "charges");

    return res.json(records);
  } catch (err) {
    console.error("Error in /api/charges:", err);
    return res.status(500).json({ message: "Failed to load charges" });
  }
});

// Get a single charge by Id
app.get("/api/charges/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid charge id" });
  }

  try {
    const record = await prisma.chargesReportData.findUnique({
      where: { Id: BigInt(id) },
    });

    if (!record) {
      return res.status(404).json({ message: "Charge not found" });
    }

    return res.json(record);
  } catch (err) {
    console.error("Error in /api/charges/:id:", err);
    return res.status(500).json({ message: "Failed to load charge" });
  }
});

// Minimal PATCH handler to support workflow fields edited from the UI
app.patch("/api/charges/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid charge id" });
  }

  const body = req.body ?? {};

  // Only allow updating specific, safe fields that the UI needs.
  // The client now sends field names that match the Prisma `ChargesReportData` model.
  const updatableFields: Partial<ChargesReportData> = {};

  if ("ReviewNeeded" in body) updatableFields.ReviewNeeded = body.ReviewNeeded;
  if ("ReviewComments" in body) updatableFields.ReviewComments = body.ReviewComments;
  if ("AssignedTo" in body) updatableFields.AssignedTo = body.AssignedTo;

  if ("PatientName" in body) updatableFields.PatientName = body.PatientName;
  if ("FirstName" in body) updatableFields.FirstName = body.FirstName;
  if ("LastName" in body) updatableFields.LastName = body.LastName;
  if ("ClaimStatus" in body) updatableFields.ClaimStatus = body.ClaimStatus;

  if ("Denial" in body) updatableFields.Denial = body.Denial;
  if ("ReasonCode1" in body) updatableFields.ReasonCode1 = body.ReasonCode1;

  if ("ChargeNote" in body) updatableFields.ChargeNote = body.ChargeNote;
  if ("NoteCategoryName" in body) updatableFields.NoteCategoryName = body.NoteCategoryName;
  if ("ChargeNoteDate" in body) {
    const date = new Date(body.ChargeNoteDate);
    if (!Number.isNaN(date.getTime())) {
      updatableFields.ChargeNoteDate = date;
    }
  }

  if (Object.keys(updatableFields).length === 0) {
    return res.status(400).json({ message: "No updatable fields provided" });
  }

  try {
    const updated = await prisma.chargesReportData.update({
      where: { Id: BigInt(id) },
      data: updatableFields,
    });

    return res.json(updated);
  } catch (err) {
    console.error("Error in PATCH /api/charges/:id:", err);
    return res.status(500).json({ message: "Failed to update charge" });
  }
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


