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

// Shared helper for Denials filters (used by /api/denials/search and /api/denials/summary)
function buildDenialsBaseWhere(query: any) {
  const {
    fromDate,
    toDate,
    payer,
    carcCode,
    rarcCode,
    showContractualAdjustments,
    showPatientResponsibility,
  } = query ?? {};

  const where: any = {};

  // Date range on Date of Service
  if (typeof fromDate === "string" || typeof toDate === "string") {
    const dosFilter: any = {};
    if (typeof fromDate === "string" && fromDate.trim() !== "") {
      const d = new Date(fromDate);
      if (!Number.isNaN(d.getTime())) dosFilter.gte = d;
    }
    if (typeof toDate === "string" && toDate.trim() !== "") {
      const d = new Date(toDate);
      if (!Number.isNaN(d.getTime())) dosFilter.lte = d;
    }
    if (Object.keys(dosFilter).length > 0) {
      where.DosDate = dosFilter;
    }
  }

  if (typeof payer === "string" && payer.trim() !== "") {
    where.InsuranceCompanyName = payer.trim();
  }

  if (typeof carcCode === "string" && carcCode.trim() !== "") {
    where.ReasonCode1 = carcCode.trim();
  }

  if (typeof rarcCode === "string" && rarcCode.trim() !== "") {
    where.RemarkCode1 = rarcCode.trim();
  }

  // Toggle filters for specific CARC groups
  const showCA =
    String(showContractualAdjustments ?? "").toLowerCase() === "true";
  const showPR =
    String(showPatientResponsibility ?? "").toLowerCase() === "true";

  const and: any[] = [];

  // When contractual adjustments are hidden, exclude common CO-45 style codes
  if (!showCA) {
    and.push({
      OR: [
        { ReasonCode1: null },
        { NOT: { ReasonCode1: { startsWith: "CO45" } } },
      ],
    });
  }

  // When patient responsibility is hidden, exclude PR group codes
  if (!showPR) {
    and.push({
      OR: [
        { ReasonCode1: null },
        { NOT: { ReasonCode1: { startsWith: "PR" } } },
      ],
    });
  }

  if (and.length > 0) {
    where.AND = and;
  }

  return where;
}

// --- Simple in-memory caches for reference data to avoid repeated heavy queries ---

let payersCache:
  | {
      data: string[];
      expiresAt: number;
    }
  | null = null;

let carcCache:
  | {
      data: { carcCode: string; description: string }[];
      expiresAt: number;
    }
  | null = null;

let rarcCache:
  | {
      data: { rarcCode: string; description: string }[];
      expiresAt: number;
    }
  | null = null;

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

// --- Denials API (used by Denials Workbench page) ---

// Distinct list of payers for filter dropdown
app.get("/api/payers", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const now = Date.now();
    if (payersCache && payersCache.expiresAt > now) {
      return res.json(payersCache.data);
    }

    const rows = await prisma.chargesReportData.findMany({
      select: { InsuranceCompanyName: true },
      where: { InsuranceCompanyName: { not: null } },
      distinct: ["InsuranceCompanyName"],
      orderBy: { InsuranceCompanyName: "asc" },
      take: 500,
    });

    const payers = rows
      .map((r) => r.InsuranceCompanyName)
      .filter((p): p is string => !!p && p.trim() !== "");

    payersCache = {
      data: payers,
      expiresAt: now + 5 * 60 * 1000,
    };

    return res.json(payers);
  } catch (err) {
    console.error("Error in /api/payers:", err);
    return res.status(500).json({ message: "Failed to load payers" });
  }
});

// CARC master (Claim Adjustment Reason Codes)
app.get("/api/carc", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const now = Date.now();
    if (carcCache && carcCache.expiresAt > now) {
      return res.json(carcCache.data);
    }

    const rows = await prisma.configAdjustmentReasonCode.findMany({
      orderBy: { ReasonCode: "asc" },
      take: 2000,
    });

    const result = rows.map((r) => {
      const carcCode = (r.ReasonCode || `${r.GroupCode}${r.Code}`).trim();
      const description =
        r.Description || r.CodeDescription || r.CategoryDescription || "";
      const isActive = (r.ActiveFlag ?? 1) !== 0;
      return {
        carcCode,
        description,
        isActive,
        sourceVersion: r.CodeType || "",
      };
    });

    carcCache = {
      data: result,
      expiresAt: now + 5 * 60 * 1000,
    };

    return res.json(result);
  } catch (err) {
    console.error("Error in /api/carc:", err);
    return res.status(500).json({ message: "Failed to load CARC codes" });
  }
});

app.post("/api/carc", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { carcCode, description, isActive, sourceVersion } = req.body ?? {};

  if (!carcCode || typeof carcCode !== "string") {
    return res.status(400).json({ message: "carcCode is required" });
  }

  try {
    const trimmed = carcCode.trim().toUpperCase();
    const groupCode = trimmed.slice(0, 2);
    const codePart = trimmed.slice(2) || trimmed;
    const desc = (description ?? "").trim();
    const activeFlag = isActive === false ? 0 : 1;

    await prisma.configAdjustmentReasonCode.upsert({
      where: {
        Code_ReasonCode: {
          Code: codePart,
          ReasonCode: trimmed,
        },
      },
      create: {
        GroupCode: groupCode,
        Code: codePart,
        ReasonCode: trimmed,
        CodeType: sourceVersion || "CUSTOM",
        Category: "",
        CategoryDescription: "",
        CodeDescription: desc,
        Description: desc,
        ActiveFlag: activeFlag,
      } as any,
      update: {
        CodeDescription: desc,
        Description: desc,
        CodeType: sourceVersion || "CUSTOM",
        ActiveFlag: activeFlag,
      },
    });

    carcCache = null; // bust cache

    return res.status(201).json({
      carcCode: trimmed,
      description: desc,
      isActive: activeFlag !== 0,
      sourceVersion: sourceVersion || "CUSTOM",
    });
  } catch (err) {
    console.error("Error in POST /api/carc:", err);
    return res.status(500).json({ message: "Failed to save CARC code" });
  }
});

app.patch("/api/carc/:code", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const codeParam = req.params.code;
  const { description, isActive, sourceVersion } = req.body ?? {};

  if (!codeParam) {
    return res.status(400).json({ message: "carc code is required" });
  }

  try {
    const trimmed = codeParam.trim().toUpperCase();
    const desc = (description ?? "").trim();
    const activeFlag = isActive === false ? 0 : 1;

    await prisma.configAdjustmentReasonCode.updateMany({
      where: { ReasonCode: trimmed },
      data: {
        CodeDescription: desc,
        Description: desc,
        CodeType: sourceVersion || undefined,
        ActiveFlag: activeFlag,
      },
    });

    carcCache = null;

    return res.json({
      carcCode: trimmed,
      description: desc,
      isActive: activeFlag !== 0,
      sourceVersion: sourceVersion || "",
    });
  } catch (err) {
    console.error("Error in PATCH /api/carc/:code:", err);
    return res.status(500).json({ message: "Failed to update CARC code" });
  }
});

app.delete("/api/carc/:code", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const codeParam = req.params.code;
  if (!codeParam) {
    return res.status(400).json({ message: "carc code is required" });
  }

  try {
    const trimmed = codeParam.trim().toUpperCase();
    await prisma.configAdjustmentReasonCode.deleteMany({
      where: { ReasonCode: trimmed },
    });
    carcCache = null;
    return res.status(204).end();
  } catch (err) {
    console.error("Error in DELETE /api/carc/:code:", err);
    return res.status(500).json({ message: "Failed to delete CARC code" });
  }
});

// RARC master (Remittance Advice Remark Codes)
app.get("/api/rarc", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const now = Date.now();
    if (rarcCache && rarcCache.expiresAt > now) {
      return res.json(rarcCache.data);
    }

    const rows = await prisma.configERARemarkCodes.findMany({
      orderBy: [{ RemarkQualifier: "asc" }, { RemarkCode: "asc" }],
      take: 2000,
    });

    const result = rows.map((r) => ({
      rarcCode: (r.RemarkCode ?? "").trim(),
      description: r.RemarkMessage ?? "",
      isActive: r.IsActive ?? true,
      sourceVersion: "",
    }));

    rarcCache = {
      data: result,
      expiresAt: now + 5 * 60 * 1000,
    };

    return res.json(result);
  } catch (err) {
    console.error("Error in /api/rarc:", err);
    return res.status(500).json({ message: "Failed to load RARC codes" });
  }
});

app.post("/api/rarc", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { rarcCode, description, isActive, sourceVersion } = req.body ?? {};

  if (!rarcCode || typeof rarcCode !== "string") {
    return res.status(400).json({ message: "rarcCode is required" });
  }

  try {
    const code = rarcCode.trim().toUpperCase();
    const desc = (description ?? "").trim();
    const active = isActive !== false;

    await prisma.configERARemarkCodes.upsert({
      where: {
        RemarkQualifier_RemarkCode: {
          RemarkQualifier: "",
          RemarkCode: code,
        },
      },
      create: {
        RemarkQualifier: "",
        RemarkCode: code,
        RemarkMessage: desc,
        IsActive: active,
      },
      update: {
        RemarkMessage: desc,
        IsActive: active,
      },
    });

    rarcCache = null;

    return res.status(201).json({
      rarcCode: code,
      description: desc,
      isActive: active,
      sourceVersion: sourceVersion || "",
    });
  } catch (err) {
    console.error("Error in POST /api/rarc:", err);
    return res.status(500).json({ message: "Failed to save RARC code" });
  }
});

app.patch("/api/rarc/:code", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const codeParam = req.params.code;
  const { description, isActive, sourceVersion } = req.body ?? {};

  if (!codeParam) {
    return res.status(400).json({ message: "rarc code is required" });
  }

  try {
    const code = codeParam.trim().toUpperCase();
    const desc = (description ?? "").trim();
    const active = isActive !== false;

    await prisma.configERARemarkCodes.upsert({
      where: {
        RemarkQualifier_RemarkCode: {
          RemarkQualifier: "",
          RemarkCode: code,
        },
      },
      create: {
        RemarkQualifier: "",
        RemarkCode: code,
        RemarkMessage: desc,
        IsActive: active,
      },
      update: {
        RemarkMessage: desc,
        IsActive: active,
      },
    });

    rarcCache = null;

    return res.json({
      rarcCode: code,
      description: desc,
      isActive: active,
      sourceVersion: sourceVersion || "",
    });
  } catch (err) {
    console.error("Error in PATCH /api/rarc/:code:", err);
    return res.status(500).json({ message: "Failed to update RARC code" });
  }
});

// CARC + RARC combinations with associated actions and descriptions
app.get("/api/carc-rarc-links/with-actions", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const tStart = Date.now();

    // 1) Distinct CARC + RARC pairs seen in denied charges
    const [pairs, remarkSolutions] = await prisma.$transaction([
      prisma.chargesReportData.groupBy({
        by: ["ReasonCode1", "RemarkCode1", "ReasonCodeDescription", "Remark1Desc"],
        where: {
          Denial: "Yes",
          ReasonCode1: { not: null },
        },
        orderBy: {
          ReasonCode1: "asc",
        },
      }),
      prisma.remarkCodeSolution.findMany({
        where: {
          RemarkCode: { not: null },
          Solution: { not: null },
        },
        orderBy: [{ RemarkCode: "asc" }, { StepNumber: "asc" }],
      }),
    ]);

    // 2) Build actions lookup by RARC code from RemarkCodeSolution
    const actionsByRarc = new Map<string, any[]>();
    for (const s of remarkSolutions) {
      const code = (s.RemarkCode ?? "").trim();
      if (!code) continue;
      if (!actionsByRarc.has(code)) {
        actionsByRarc.set(code, []);
      }
      actionsByRarc.get(code)!.push({
        id: s.Id,
        actionOrder: s.StepNumber ?? 0,
        actionText: s.Solution ?? "",
      });
    }

    // 3) Build link objects expected by the frontend
    const links = pairs.map((p) => {
      const carcCode = (p.ReasonCode1 ?? "").trim();
      const rarcCode = (p.RemarkCode1 ?? "").trim() || "NONE";

      const groupCode = carcCode.startsWith("CO")
        ? "CO"
        : carcCode.startsWith("PR")
        ? "PR"
        : carcCode.startsWith("OA")
        ? "OA"
        : carcCode.startsWith("PI")
        ? "PI"
        : "Other";

      const isDenial = groupCode !== "PR";

      return {
        carcCode,
        rarcCode,
        isDenial,
        category: null,
        carcDescription: p.ReasonCodeDescription ?? "",
        rarcDescription: p.Remark1Desc ?? "",
        actions: actionsByRarc.get(rarcCode) ?? [],
      };
    });

    const duration = Date.now() - tStart;
    log(`GET /api/carc-rarc-links/with-actions returned ${links.length} in ${duration}ms`, "carc-rarc");

    return res.json(links);
  } catch (err) {
    console.error("Error in /api/carc-rarc-links/with-actions:", err);
    return res
      .status(500)
      .json({ message: "Failed to load CARC/RARC combinations with actions" });
  }
});

// Create a new action for a CARC/RARC pair (stored by RARC code)
app.post("/api/carc-rarc-actions", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { carcCode, rarcCode, actionOrder, actionText } = req.body ?? {};

  if (!rarcCode || typeof rarcCode !== "string") {
    return res.status(400).json({ message: "rarcCode is required" });
  }
  if (!actionText || typeof actionText !== "string") {
    return res.status(400).json({ message: "actionText is required" });
  }

  try {
    const code = rarcCode.trim().toUpperCase() || "NONE";
    const order = Number(actionOrder) > 0 ? Number(actionOrder) : 1;

    const created = await prisma.remarkCodeSolution.create({
      data: {
        RemarkCode: code,
        StepNumber: order,
        Solution: actionText.trim(),
      },
    });

    return res.status(201).json({
      id: created.Id,
      carcCode: carcCode ?? null,
      rarcCode: code,
      actionOrder: order,
      actionText: actionText.trim(),
      isActive: true,
    });
  } catch (err) {
    console.error("Error in POST /api/carc-rarc-actions:", err);
    return res.status(500).json({ message: "Failed to create action" });
  }
});

// Delete an action by id
app.delete("/api/carc-rarc-actions/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid action id" });
  }

  try {
    await prisma.remarkCodeSolution.delete({
      where: { Id: id },
    });

    return res.status(204).end();
  } catch (err) {
    console.error("Error in DELETE /api/carc-rarc-actions/:id:", err);
    return res.status(500).json({ message: "Failed to delete action" });
  }
});

// Summary metrics for Denials Workbench
app.get("/api/denials/summary", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const baseWhere = buildDenialsBaseWhere(req.query);

    // Actual denials (non-patient-responsibility) - Denial = Yes, exclude PR group
    const actualWhere: any = {
      ...baseWhere,
      Denial: "Yes",
      OR: [{ ReasonCode1: null }, { NOT: { ReasonCode1: { startsWith: "PR" } } }],
    };

    const patientRespWhere: any = {
      ...baseWhere,
      Denial: "Yes",
      ReasonCode1: { startsWith: "PR" },
    };

    const [actualAgg, patientAgg, totalChargesAgg, pendingReviewAgg, resolutionSample] =
      await prisma.$transaction([
        prisma.chargesReportData.aggregate({
          where: actualWhere,
          _sum: { DenialAmount: true },
          _count: { _all: true },
        }),
        prisma.chargesReportData.aggregate({
          where: patientRespWhere,
          _sum: { DenialAmount: true },
          _count: { _all: true },
        }),
        prisma.chargesReportData.aggregate({
          where: baseWhere,
          _sum: { ChargeAmount: true },
        }),
        prisma.chargesReportData.aggregate({
          where: { ...baseWhere, Denial: "Yes", ReviewNeeded: true },
          _count: { _all: true },
        }),
        prisma.chargesReportData.findMany({
          where: { ...baseWhere, Denial: "Yes" },
          select: {
            DosDate: true,
            RemitDate: true,
            CreatedDate: true,
            ReasonCode1: true,
            ReasonCodeDescription: true,
          },
          take: 1000,
        }),
      ]);

    const totalCharges = totalChargesAgg._sum.ChargeAmount ?? 0;
    const totalDenials = (actualAgg._sum.DenialAmount ?? 0) + (patientAgg._sum.DenialAmount ?? 0);

    // Approximate denial rate by revenue
    const denialRate =
      totalCharges > 0 ? Number(((totalDenials / totalCharges) * 100).toFixed(1)) : 0;

    // Approximate average resolution days from DOS/CreatedDate to RemitDate/now
    let avgResolutionDays = 0;
    const reasonCounts: Record<string, { count: number; description: string }> = {};

    const toDateValue = (value: any): Date | null => {
      if (!value) return null;
      if (value instanceof Date) return value;
      const d = new Date(value as any);
      return Number.isNaN(d.getTime()) ? null : d;
    };

    if (resolutionSample.length > 0) {
      const now = new Date();
      let totalDays = 0;
      let count = 0;
      for (const r of resolutionSample) {
        const start =
          toDateValue(r.RemitDate) ??
          toDateValue(r.DosDate) ??
          toDateValue(r.CreatedDate);
        if (!start) continue;
        const end = toDateValue(r.RemitDate) ?? now;
        const days = Math.max(
          0,
          Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)),
        );

        // Track top denial reason (CARC) from the same sample
        const code = (r.ReasonCode1 as string | null) ?? undefined;
        if (code) {
          if (!reasonCounts[code]) {
            reasonCounts[code] = {
              count: 1,
              description: (r.ReasonCodeDescription as string | null) ?? "",
            };
          } else {
            reasonCounts[code].count += 1;
            // Prefer non-empty description if we don't have one yet
            if (!reasonCounts[code].description && r.ReasonCodeDescription) {
              reasonCounts[code].description = r.ReasonCodeDescription as string;
            }
          }
        }

        totalDays += days;
        count += 1;
      }
      if (count > 0) {
        avgResolutionDays = Math.round(totalDays / count);
      }
    }

    // Compute top denial reason from the in-memory sample
    let topCode: string | null = null;
    let topDescription = "";
    let topCount = 0;
    for (const [code, info] of Object.entries(reasonCounts)) {
      if (info.count > topCount) {
        topCount = info.count;
        topCode = code;
        topDescription = info.description;
      }
    }

    return res.json({
      actualDenials: {
        count: actualAgg._count._all ?? 0,
        amount: actualAgg._sum.DenialAmount ?? 0,
      },
      patientResponsibility: {
        count: patientAgg._count._all ?? 0,
        amount: patientAgg._sum.DenialAmount ?? 0,
      },
      denialRate,
      avgResolutionDays,
      topDenialReason:
        topCode !== null
          ? {
              code: topCode,
              description: topDescription,
              count: topCount,
            }
          : null,
      pendingReview: pendingReviewAgg._count._all ?? 0,
    });
  } catch (err) {
    console.error("Error in /api/denials/summary:", err);
    return res.status(500).json({ message: "Failed to load denials summary" });
  }
});

// Paginated denials search for the workbench table
app.get("/api/denials/search", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { page, pageSize } = req.query;

  const pageNum = Number(page) > 0 ? Number(page) : 1;
  const limit = Number(pageSize) > 0 ? Number(pageSize) : 20;
  const skip = (pageNum - 1) * limit;

  // Base filters + only denied claims
  const where = {
    ...buildDenialsBaseWhere(req.query),
    Denial: "Yes",
  } as any;

  try {
    const tStart = Date.now();

    const findStart = Date.now();
    const rows = await prisma.chargesReportData.findMany({
      where,
      skip,
      take: limit,
      orderBy: { DosDate: "desc" },
      // Only select columns actually used by the Denials table + AI dialog
      select: {
        Id: true,
        ClaimId: true,
        PatientName: true,
        InsuranceCompanyName: true,
        DosDate: true,
        DenialAmount: true,
        ReasonCode1: true,
        RemarkCode1: true,
        Aging: true,
        ClaimStatus: true,
        // Fields needed by AI assistant
        CptCode: true,
        Description: true,
        ICD1: true,
        ICD2: true,
        ICD3: true,
        ICD4: true,
        Mod1: true,
        Mod2: true,
        POS: true,
        ChargeAmount: true,
      },
    });
    const findDuration = Date.now() - findStart;

    const countStart = Date.now();
    const total = await prisma.chargesReportData.count({ where });
    const countDuration = Date.now() - countStart;

    const totalDuration = Date.now() - tStart;

    log(
      `GET /api/denials/search: findMany=${findDuration}ms, count=${countDuration}ms, total=${totalDuration}ms`,
      "denials",
    );

    return res.json({
      data: rows,
      total,
      page: pageNum,
      pageSize: limit,
    });
  } catch (err) {
    console.error("Error in /api/denials/search:", err);
    return res.status(500).json({ message: "Failed to load denials" });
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


