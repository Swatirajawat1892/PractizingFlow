import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import http from "http";
import crypto from "crypto";
import path from "path";
import fs from "fs";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { Connection, WorkflowClient } from "@temporalio/client";

import { createDebugEmailPreviewRouter } from "./routes/debugEmailPreview";
import { healthRouter } from "./routes/health";
import { serveStatic } from "./static";
import { setupVite } from "./vite";
import { connectDB } from "./sqldb";
import { prisma } from "./prisma";
import { uploadToS3, deleteFromS3, getPresignedUrl, ticketAttachmentKey } from "./s3";
import {
  TicketService,
  ensureSystemTicketAttachmentTable,
  loadAdminApproversForWriteOff,
  ticketManagerPositionIdsFromEnv,
} from "./tickets/ticketService";
import { TICKET_LIFECYCLE_STATUSES, normalizeLegacyTicketStatus } from "../shared/systemTicketStatus";
import { buildForgotPasswordEmail, buildPasswordResetEmail, buildTemporaryPasswordEmail, sendEmail } from "./email";
import { Prisma } from "@prisma/client";
import type { ChargesReportData, DenialRule, PZ_User, PZ_UserAuthentication, SystemTicket } from "@prisma/client";
import { expressJsonBigIntReplacer, jsonCloneWithBigInt, jsonStringifyWithBigInt } from "./jsonBigInt";

const TICKET_LIFECYCLE_STATUS_SET = new Set<string>(TICKET_LIFECYCLE_STATUSES as readonly string[]);

const app = express();
app.set("json replacer", expressJsonBigIntReplacer);

function configureTrustProxy(application: express.Application): void {
  const v = process.env.TRUST_PROXY?.trim();
  if (!v || v === "0" || v.toLowerCase() === "false") return;
  const lower = v.toLowerCase();
  if (lower === "true" || lower === "1") {
    application.set("trust proxy", 1);
    return;
  }
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) {
    application.set("trust proxy", n);
    return;
  }
  application.set("trust proxy", v);
}

configureTrustProxy(app);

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
  positionId: number | null;
  isActive: boolean | null;
  isApproved: boolean | null;
  mustChangePassword: boolean | null;
  isLocked: boolean | null;
}

const AUTH_COOKIE_NAME = "denialflow_auth";

/** Parse positive integer env for rate limits; falls back if unset or invalid. */
function envPositiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** JSON body matches other auth errors: `{ message: string }` at 429. */
const authLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: envPositiveInt("AUTH_LOGIN_RATE_LIMIT_MAX", 80),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, _next, options) => {
    res.status(options.statusCode).json({
      message: "Too many login attempts. Please try again in a few minutes.",
    });
  },
});

const authForgotPasswordRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: envPositiveInt("AUTH_FORGOT_PASSWORD_RATE_LIMIT_MAX", 25),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, _next, options) => {
    res.status(options.statusCode).json({
      message: "Too many password reset requests. Please try again later.",
    });
  },
});

/** Shared cap for validate-reset-token, reset-password, change-password. */
const authSensitiveMutationRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: envPositiveInt("AUTH_SENSITIVE_MUTATION_RATE_LIMIT_MAX", 40),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, _next, options) => {
    res.status(options.statusCode).json({
      message: "Too many attempts. Please try again later.",
    });
  },
});

const internalPlaywrightUploadRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: envPositiveInt("INTERNAL_PLAYWRIGHT_UPLOAD_RATE_LIMIT_MAX", 120),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res, _next, options) => {
    res.status(options.statusCode).json({
      message: "Too many upload requests. Please try again later.",
    });
  },
});

const IS_PRODUCTION = process.env.NODE_ENV === "production";

/**
 * For JSON bodies that include an `error` field on failures: in production, clients get a generic
 * string (details stay in server logs only). In development, a truncated technical message.
 */
function publicApiErrorDetail(payload: unknown, maxLen = 400): string {
  if (IS_PRODUCTION) {
    return "See server logs for details.";
  }
  const msg =
    payload instanceof Error
      ? payload.message
      : typeof payload === "string"
        ? payload
        : String(payload);
  return msg.length > maxLen ? msg.slice(0, maxLen) : msg;
}

function prismaClientErrorCode(err: unknown): string | undefined {
  if (err === null || typeof err !== "object" || !("code" in err)) return undefined;
  const c = (err as { code?: unknown }).code;
  return typeof c === "string" ? c : undefined;
}

/** Driver / SQL Server code sometimes under `meta.code` (e.g. 2627 unique violation). */
function prismaClientMetaSqlCode(err: unknown): string | undefined {
  if (err === null || typeof err !== "object" || !("meta" in err)) return undefined;
  const meta = (err as { meta?: unknown }).meta;
  if (meta === null || typeof meta !== "object" || !("code" in meta)) return undefined;
  const c = (meta as { code?: unknown }).code;
  if (typeof c === "string") return c;
  if (typeof c === "number") return String(c);
  return undefined;
}

/** Matches `res.cookie` so `clearCookie` reliably removes the token (esp. when `secure` is set). */
const AUTH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const AUTH_COOKIE_BASE = {
  httpOnly: true as const,
  sameSite: "lax" as const,
  secure: IS_PRODUCTION,
  path: "/" as const,
};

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

function mapUserRecord(user: PZ_User & { PZ_UserRole?: { PZ_Role?: { RoleName: string } | null }[] }): AuthUser {
  // Prefer role from PZ_UserRole/PZ_Role if present, otherwise fall back to IsAdmin flag
  const primaryRole =
    user.PZ_UserRole && user.PZ_UserRole.length > 0
      ? user.PZ_UserRole[0]?.PZ_Role?.RoleName ?? null
      : null;

  // Business rule: PositionId == 3 is Admin
  const isPositionAdmin = Number(user.PositionId) === 3;

  const role =
    primaryRole && typeof primaryRole === "string" && primaryRole.trim() !== ""
      ? primaryRole.trim()
      : user.IsAdmin || isPositionAdmin
        ? "Admin"
        : "Viewer";

  return {
    id: String(user.Id),
    // Prefer real email (if present) for display; auth still uses UserName.
    email: user.Email ?? user.UserName,
    firstName: user.FirstName,
    lastName: user.LastName,
    role,
    positionId: Number.isFinite(Number(user.PositionId)) ? Number(user.PositionId) : null,
    isActive: user.Active,
    // For now we treat all active users as approved and unlocked unless hidden
    isApproved: !(user.IsHide ?? false),
    mustChangePassword: false,
    isLocked: user.IsHide ?? false,
  };
}

/** Tickets in manager-review with no assignee rows never show for managers; repair uses raw SQL (reliable on SQL Server). */
async function repairStuckAwaitingManagerHandoffs(): Promise<void> {
  try {
    const stuckRows = await prisma.$queryRaw<{ Id: number }[]>`
      SELECT TOP (25) t.Id
      FROM dbo.SystemTicket t
      WHERE (
          t.Status = N'WAITING_FOR_USER'
          OR t.Status = N'NEEDS_REVIEW'
          OR t.Status = N'ESCALATED'
        )
        AND (
          t.AutomationStatus = N'AWAITING_MANAGER_REVIEW'
          OR (t.AutomationStatus = N'COMPLETED' AND t.TemporalWorkflowId IS NOT NULL)
        )
        AND NOT EXISTS (SELECT 1 FROM dbo.SystemTicketAssignee a WHERE a.TicketId = t.Id)
      ORDER BY t.UpdatedAt DESC
    `;
    for (const raw of stuckRows ?? []) {
      const tid = Number((raw as { Id: number }).Id);
      if (!Number.isFinite(tid) || tid < 1) continue;
      await TicketService.ensureManagerHandoffAssignees(prisma, tid, ticketManagerPositionIdsFromEnv());
      void generateAndSaveTicketDescription(tid);
    }
  } catch (e) {
    console.warn("[Tickets] repairStuckAwaitingManagerHandoffs:", (e as Error)?.message ?? String(e));
  }
}

/** Find ticket by workflow id even when casing differs (e.g. `ohId-login-…` vs `ohid-login-…`). */
async function resolveSystemTicketIdByTemporalWorkflowId(
  workflowId: string,
  runId?: string | null,
): Promise<number | null> {
  const wf = String(workflowId ?? "").trim();
  if (!wf) return null;
  const rid = runId && String(runId).trim() ? String(runId).trim() : null;
  try {
    const rows = rid
      ? await prisma.$queryRaw<{ Id: number }[]>(Prisma.sql`
          SELECT TOP (1) t.Id
          FROM dbo.SystemTicket t
          WHERE LOWER(LTRIM(RTRIM(t.TemporalWorkflowId))) = LOWER(LTRIM(RTRIM(${wf})))
            AND (t.TemporalRunId = ${rid} OR t.TemporalRunId IS NULL)
          ORDER BY CASE WHEN t.TemporalRunId = ${rid} THEN 0 ELSE 1 END, t.UpdatedAt DESC
        `)
      : await prisma.$queryRaw<{ Id: number }[]>`
          SELECT TOP (1) t.Id
          FROM dbo.SystemTicket t
          WHERE LOWER(LTRIM(RTRIM(t.TemporalWorkflowId))) = LOWER(LTRIM(RTRIM(${wf})))
          ORDER BY t.UpdatedAt DESC
        `;
    const id = Number(rows?.[0]?.Id);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch (e) {
    console.warn("[Tickets] resolveSystemTicketIdByTemporalWorkflowId:", (e as Error)?.message ?? String(e));
    return null;
  }
}

async function verifyPassword(user: PZ_User, plainPassword: string): Promise<boolean> {
  if (!user.UserPassword) return false;

  const stored = Buffer.isBuffer(user.UserPassword)
    ? user.UserPassword
    : Buffer.from(user.UserPassword as any);

  // Preferred: SHA-256 hash stored in VARBINARY(32)
  if (stored.length === 32) {
    const inputHash = crypto.createHash("sha256").update(plainPassword, "utf8").digest();
    return crypto.timingSafeEqual(stored, inputHash);
  }

  // Backward compatibility: older deployments stored plaintext bytes
  const input = Buffer.from(plainPassword, "utf8");
  return Buffer.compare(stored, input) === 0;
}

function generateStrongPassword(length = 16): string {
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const symbols = "!@#$%^&*_-+=?";
  const all = lower + upper + digits + symbols;

  const pick = (chars: string) => chars[crypto.randomInt(0, chars.length)]!;

  const chars: string[] = [pick(lower), pick(upper), pick(digits), pick(symbols)];
  while (chars.length < length) chars.push(pick(all));

  // Fisher–Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }

  return chars.join("");
}

function hashPassword(plainPassword: string): Buffer {
  return crypto.createHash("sha256").update(plainPassword, "utf8").digest(); // 32 bytes
}

async function getAuthUser(req: Request): Promise<AuthUser | null> {
  const cookies = parseCookies(req);
  const rawId = cookies[AUTH_COOKIE_NAME];
  if (!rawId) return null;

  const userId = Number(rawId);
  if (!Number.isFinite(userId)) return null;

  const user = await prisma.pZ_User.findUnique({
    where: { Id: userId },
    include: {
      PZ_UserRole: {
        include: {
          PZ_Role: true,
        },
      },
    },
  });

  if (!user || !user.Active) {
    return null;
  }

  return mapUserRecord(user);
}

async function getAllUsers(): Promise<any> {
  const users = await prisma.pZ_User.findMany({
    include: {
      PZ_UserRole: {
        include: {
          PZ_Role: true,
        },
      },
    },
  });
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

/** Local disk uploads legacy path (kept for any non-ticket static assets). */
const UPLOADS_ROOT = path.resolve(import.meta.dirname, "..", "uploads");
app.use("/uploads", express.static(UPLOADS_ROOT));

/** Ticket attachments go to S3 — use memory storage so we get a Buffer to stream. */
const ticketAttachmentUpload = multer({
  // @ts-expect-error Multer v2 typings: default factory type omits memoryStorage; it exists at runtime (see multer package exports).
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 5 },
});

async function loadUserDisplayMap(userIds: number[]) {
  const ids = Array.from(new Set(userIds.filter((n) => Number.isFinite(n))));
  if (ids.length === 0) return new Map<number, { id: number; name: string; userName: string | null; email: string | null }>();

  const rows = await prisma.$queryRaw<
    { Id: number; FirstName: string | null; LastName: string | null; UserName: string | null; Email: string | null }[]
  >(
    Prisma.sql`
      SELECT Id, FirstName, LastName, UserName, Email
      FROM dbo.PZ_User
      WHERE Id IN (${Prisma.join(ids)})
    `,
  );

  const byId = new Map<number, { id: number; name: string; userName: string | null; email: string | null }>();
  for (const u of rows ?? []) {
    const name = [u.FirstName, u.LastName].filter(Boolean).join(" ").trim();
    byId.set(u.Id, {
      id: u.Id,
      name: name || u.UserName || u.Email || `User ${u.Id}`,
      userName: u.UserName ?? null,
      email: u.Email ?? null,
    });
  }
  return byId;
}

export function log(message: string, source = "express") {
  void message;
  void source;
  // Intentionally quiet: some callers append full JSON bodies (API responses).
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
          logLine += ` :: ${jsonStringifyWithBigInt(capturedJsonResponse)}`;
        } catch {
          // ignore JSON stringify errors
        }
      }

      log(logLine);
    }
  });

  next();
});

// --- Auth + User Management API using PZ_User (UserName / UserPassword) ---

app.get("/api/auth/users", async (req, res) => {
  try {
    const users = await getAllUsers();
    return res.json(users);
  } catch (err) {
    console.error("Error in /api/auth/users:", err);
    return res.status(500).json({ message: "Failed to load users" });
  }
});

// Helper to require that the current user is an Admin for sensitive routes
async function requireAdmin(req: Request, res: Response): Promise<AuthUser | null> {
  const user = await getAuthUser(req);
  if (!user) {
    res.status(401).json({ message: "Unauthenticated" });
    return null;
  }
  if (user.role !== "Admin" && user.positionId !== 3) {
    res.status(403).json({ message: "Admin access required" });
    return null;
  }
  return user;
}

app.use(createDebugEmailPreviewRouter(requireAdmin));

// Shape returned to the client for user-management pages
function mapFullUser(
  user: PZ_User & {
    ConfigPosition?: { PositionName: string } | null;
    PZ_UserRole?: { PZ_Role?: { RoleName: string } | null }[];
  },
) {
  const primaryRole =
    user.PZ_UserRole && user.PZ_UserRole.length > 0
      ? user.PZ_UserRole[0]?.PZ_Role?.RoleName ?? null
      : null;

  const role =
    primaryRole && typeof primaryRole === "string" && primaryRole.trim() !== ""
      ? primaryRole.trim()
      : user.IsAdmin
        ? "Admin"
        : "Viewer";

  return {
    id: String(user.Id),
    userName: user.UserName,
    email: user.Email ?? null,
    firstName: user.FirstName,
    lastName: user.LastName,
    role,
    department: user.ConfigPosition?.PositionName ?? null,
    phone: null,
    notes: null,
    isActive: user.Active,
    isApproved: !(user.IsHide ?? false),
    isLocked: user.IsHide ?? false,
    profileImageUrl: null,
    lastLoginAt: null,
    createdAt: user.CreatedDate ?? null,
  };
}

type FullUserClient = ReturnType<typeof mapFullUser>;

type AdminUserWriteResponse = FullUserClient & {
  emailSent: boolean;
  temporaryPassword?: string;
  emailError?: string;
};

/** Minimal row for password-reset token validation (raw SQL + Prisma). */
type PasswordResetAuthRecord = Pick<
  PZ_UserAuthentication,
  "Id" | "UserId" | "Token" | "SmallToken" | "ExpiryDateTime" | "CreatedDateTime"
>;

// Resolve or create a ConfigPosition record for a given department/position name
async function getOrCreatePositionId(department?: string | null): Promise<number> {
  const name = (department ?? "").trim();

  if (name !== "") {
    const existing = await prisma.configPosition.findFirst({
      where: { PositionName: name },
    });
    if (existing) {
      return existing.Id;
    }
    const created = await prisma.configPosition.create({
      data: {
        Id: await getNextManualId("ConfigPosition"),
        PositionName: name,
      },
    });
    return created.Id;
  }

  // Fallback to any existing position, or create a generic one
  const anyExisting = await prisma.configPosition.findFirst();
  if (anyExisting) {
    return anyExisting.Id;
  }

  const created = await prisma.configPosition.create({
    data: {
      Id: await getNextManualId("ConfigPosition"),
      PositionName: "General",
    },
  });
  return created.Id;
}

// Helper to get a valid PracticeId for new users
async function getDefaultPracticeId(): Promise<number> {
  const practice = await prisma.practice.findFirst();
  if (!practice) {
    throw new Error("No Practice found in database. Please seed at least one Practice row.");
  }
  return practice.Id;
}

// Utility to generate a new integer Id for tables that don't use autoincrement
async function getNextManualId(modelName: "ConfigPosition" | "PZ_Role"): Promise<number> {
  if (modelName === "ConfigPosition") {
    const last = await prisma.configPosition.findFirst({
      orderBy: { Id: "desc" },
    });
    const next = (last?.Id ?? 0) + 1;
    if (next > 32767) {
      throw new Error("ConfigPosition.Id exceeded SMALLINT range");
    }
    return next;
  }

  if (modelName === "PZ_Role") {
    const last = await prisma.pZ_Role.findFirst({
      orderBy: { Id: "desc" },
    });
    const next = (last?.Id ?? 0) + 1;
    return next;
  }

  throw new Error(`Unsupported modelName for getNextManualId: ${modelName}`);
}

// --- Users CRUD + actions API used by client/src/pages/users.tsx ---

// List users with optional pagination and simple search/filtering
app.get("/api/users", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const { page, pageSize, search, role, status } = req.query;

  const pageNum = Number(page) > 0 ? Number(page) : 1;
  const limit = Number(pageSize) > 0 ? Number(pageSize) : 100;
  const skip = (pageNum - 1) * limit;

  const where: Prisma.PZ_UserWhereInput = {};
  const and: Prisma.PZ_UserWhereInput[] = [];

  // Text search across name, username, and department/position
  if (typeof search === "string" && search.trim() !== "") {
    const q = search.trim();
    and.push({
      OR: [
        { FirstName: { contains: q } },
        { LastName: { contains: q } },
        { UserName: { contains: q } },
        { Email: { contains: q } },
        {
          ConfigPosition: {
            PositionName: { contains: q },
          },
        },
      ],
    });
  }

  // Role filter (Admin / Analyst / Viewer)
  if (typeof role === "string" && role !== "" && role !== "all") {
    const roleName = role.trim();

    if (roleName === "Admin") {
      // Admin users may be marked via IsAdmin (legacy) or via PZ_UserRole -> PZ_Role.
      and.push({
        OR: [
          { IsAdmin: true },
          {
            PZ_UserRole: {
              some: {
                PZ_Role: { RoleName: "Admin" },
              },
            },
          },
        ],
      });
    } else if (roleName === "Viewer") {
      // Viewer is the default role for legacy users (no PZ_UserRole row).
      // Include: explicitly Viewer OR no role rows, and exclude legacy admins.
      and.push({
        IsAdmin: false,
      });
      and.push({
        OR: [
          {
            PZ_UserRole: {
              some: {
                PZ_Role: { RoleName: "Viewer" },
              },
            },
          },
          {
            PZ_UserRole: {
              none: {},
            },
          },
        ],
      });
    } else {
      // e.g. Analyst: stored via PZ_UserRole.
      // Exclude legacy admins so "Admin + Analyst" doesn't leak into Analyst filter.
      and.push({ IsAdmin: false });
      and.push({
        PZ_UserRole: {
          some: {
            PZ_Role: { RoleName: roleName },
          },
        },
      });
    }
  }

  // Status filter
  if (typeof status === "string" && status !== "" && status !== "all") {
    const statusFilters: Prisma.PZ_UserWhereInput[] = [];
    if (status === "active") {
      statusFilters.push({ Active: true, IsHide: false });
    } else if (status === "inactive") {
      statusFilters.push({ Active: false });
    } else if (status === "locked") {
      statusFilters.push({ IsHide: true });
    } else if (status === "pending") {
      // We currently treat "pending" as hidden/locked users as well.
      statusFilters.push({ IsHide: true });
    }

    if (statusFilters.length > 0) {
      and.push({ OR: statusFilters });
    }
  }

  if (and.length > 0) {
    where.AND = and;
  }

  try {
    const [rows, total] = await prisma.$transaction([
      prisma.pZ_User.findMany({
        where,
        include: {
          ConfigPosition: true,
          PZ_UserRole: {
            include: {
              PZ_Role: true,
            },
          },
        },
        orderBy: { Id: "desc" },
        skip,
        take: limit,
      }),
      prisma.pZ_User.count({ where }),
    ]);

    const data = rows.map(mapFullUser);
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    return res.json({
      data,
      total,
      page: pageNum,
      pageSize: limit,
      totalPages,
    });
  } catch (err) {
    console.error("Error in GET /api/users:", err);
    return res.status(500).json({ message: "Failed to load users" });
  }
});

/** Lightweight: returns all users with PositionId = 3 (admins/reporters) for manager filters. */
app.get("/api/users/reporters", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (user.positionId !== 5) return res.status(403).json({ message: "Forbidden" });
  try {
    const rows = await prisma.pZ_User.findMany({
      where: { PositionId: 3, Active: true },
      select: { Id: true, FirstName: true, LastName: true },
      orderBy: [{ FirstName: "asc" }, { LastName: "asc" }],
    });
    return res.json({
      data: rows.map((u) => ({
        id: u.Id,
        name: [u.FirstName, u.LastName].filter(Boolean).join(" "),
      })),
    });
  } catch (e) {
    return res.status(500).json({ message: "Failed to load reporters" });
  }
});

/** Lightweight: returns all users with PositionId = 5 (managers) for admin filters. */
app.get("/api/users/managers", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (user.positionId !== 3) return res.status(403).json({ message: "Forbidden" });
  try {
    const rows = await prisma.pZ_User.findMany({
      where: { PositionId: 5, Active: true },
      select: { Id: true, FirstName: true, LastName: true },
      orderBy: [{ FirstName: "asc" }, { LastName: "asc" }],
    });
    return res.json({
      data: rows.map((u) => ({
        id: u.Id,
        name: [u.FirstName, u.LastName].filter(Boolean).join(" "),
      })),
    });
  } catch (e) {
    return res.status(500).json({ message: "Failed to load managers" });
  }
});

// All active users — accessible to both admins (3) and managers (5)
app.get("/api/users/all", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (user.positionId !== 3 && user.positionId !== 5) return res.status(403).json({ message: "Forbidden" });
  try {
    const rows = await prisma.pZ_User.findMany({
      where: { Active: true },
      select: { Id: true, FirstName: true, LastName: true },
      orderBy: [{ FirstName: "asc" }, { LastName: "asc" }],
    });
    return res.json({
      data: rows.map((u) => ({
        id: u.Id,
        name: [u.FirstName, u.LastName].filter(Boolean).join(" "),
      })),
    });
  } catch (e) {
    return res.status(500).json({ message: "Failed to load users" });
  }
});

// Create a new user from AddUserDialog
app.post("/api/users", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const { userName, email, firstName, lastName, role, department } = req.body ?? {};

  if (!userName || typeof userName !== "string") {
    return res.status(400).json({ message: "User name is required" });
  }
  if (!email || typeof email !== "string") {
    return res.status(400).json({ message: "Email is required" });
  }
  if (!firstName || typeof firstName !== "string") {
    return res.status(400).json({ message: "First name is required" });
  }
  if (!lastName || typeof lastName !== "string") {
    return res.status(400).json({ message: "Last name is required" });
  }

  try {
    const practiceId = await getDefaultPracticeId();
    const positionId = await getOrCreatePositionId(department);

    const normalizedUserName = userName.trim();
    const normalizedEmail = email.trim();

    if (normalizedUserName.length > 15) {
      return res.status(400).json({ message: "User name must be 15 characters or less" });
    }
    if (!normalizedEmail.includes("@")) {
      return res.status(400).json({ message: "Please enter a valid email address" });
    }

    const existing = await prisma.pZ_User.findFirst({
      where: { UserName: normalizedUserName },
    });
    if (existing) {
      return res.status(409).json({ message: "User name already exists" });
    }

    const tempPassword = generateStrongPassword(16);
    const created = await prisma.pZ_User.create({
      data: {
        PracticeId: practiceId,
        UserName: normalizedUserName,
        Email: normalizedEmail,
        FirstName: firstName.trim(),
        LastName: lastName.trim(),
        PositionId: positionId,
        UserPassword: hashPassword(tempPassword),
        Active: true,
        IsHide: false,
        IsAdmin: role === "Admin",
        CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
        CreatedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: {
          include: { PZ_Role: true },
        },
      },
    });
    // Ensure a matching entry in PZ_UserRole/PZ_Role if a non-null role is provided
    if (role && typeof role === "string") {
      const roleName = role.trim();
      let dbRole = await prisma.pZ_Role.findFirst({
        where: { RoleName: roleName },
      });
      if (!dbRole) {
        dbRole = await prisma.pZ_Role.create({
          data: {
            Id: await getNextManualId("PZ_Role"),
            RoleName: roleName,
          },
        });
      }

      await prisma.pZ_UserRole.create({
        data: {
          UserId: created.Id,
          RoleId: dbRole.Id,
          CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
          CreatedDate: new Date(),
        },
      });
    }

    const refreshed = await prisma.pZ_User.findUnique({
      where: { Id: created.Id },
      include: {
        ConfigPosition: true,
        PZ_UserRole: {
          include: { PZ_Role: true },
        },
      },
    });

    const baseUrl =
      (typeof req.headers.origin === "string" && req.headers.origin) ||
      `${req.protocol}://${req.get("host")}`;
    const loginUrl = `${baseUrl}/login`;

    const { html, text } = buildTemporaryPasswordEmail({
      userName: normalizedUserName,
      temporaryPassword: tempPassword,
      loginUrl,
    });

    const emailResult = await sendEmail({
      to: normalizedEmail,
      subject: "Your DenialFlow temporary password",
      html,
      text,
    });

    const responsePayload: AdminUserWriteResponse = {
      ...mapFullUser(refreshed!),
      emailSent: emailResult.success,
    };

    // If email failed, include the temp password so the admin can deliver it securely.
    if (!emailResult.success) {
      responsePayload.temporaryPassword = tempPassword;
      responsePayload.emailError = emailResult.error ?? "Failed to send email";
    }

    return res.status(201).json(responsePayload);
  } catch (err) {
    console.error("Error in POST /api/users:", err);
    return res.status(500).json({ message: "Failed to create user" });
  }
});

// Update basic user fields from EditUserDialog
app.put("/api/users/:id", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  const { firstName, lastName, role, department, email, phone, notes } = req.body ?? {};

  if (!firstName || typeof firstName !== "string") {
    return res.status(400).json({ message: "First name is required" });
  }
  if (!lastName || typeof lastName !== "string") {
    return res.status(400).json({ message: "Last name is required" });
  }

  try {
    const positionId = await getOrCreatePositionId(department);

    const data: Prisma.PZ_UserUncheckedUpdateInput = {
      FirstName: firstName.trim(),
      LastName: lastName.trim(),
      PositionId: positionId,
      ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
      ModifiedDate: new Date(),
    };

    if (email && typeof email === "string") {
      const normalizedEmail = email.trim();
      if (!normalizedEmail.includes("@")) {
        return res.status(400).json({ message: "Please enter a valid email address" });
      }
      data.Email = normalizedEmail;
    }

    if (role && typeof role === "string") {
      const roleName = role.trim();
      data.IsAdmin = roleName === "Admin";
    }

    // phone and notes currently do not have a dedicated place in the legacy schema,
    // so they are intentionally ignored rather than overloading unrelated columns.
    void phone;
    void notes;

    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data,
      include: {
        ConfigPosition: true,
        PZ_UserRole: {
          include: { PZ_Role: true },
        },
      },
    });

    // Sync PZ_UserRole/PZ_Role with requested role if provided
    if (role && typeof role === "string") {
      const roleName = role.trim();
      let dbRole = await prisma.pZ_Role.findFirst({
        where: { RoleName: roleName },
      });
      if (!dbRole) {
        dbRole = await prisma.pZ_Role.create({
          data: {
            Id: await getNextManualId("PZ_Role"),
            RoleName: roleName,
          },
        });
      }

      await prisma.pZ_UserRole.upsert({
        where: {
          // In this schema there is only an Id PK; emulate "one role per user" by using UserId + RoleId uniqueness in code.
          // We first try to find an existing row for this user, then update it; otherwise create a new one.
          // Prisma doesn't support composite upsert without a declared unique constraint, so fall back to updateMany/create.
          Id: updated.PZ_UserRole?.[0]?.Id ?? 0,
        } as any,
        create: {
          UserId: updated.Id,
          RoleId: dbRole.Id,
          CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
          CreatedDate: new Date(),
        },
        update: {
          RoleId: dbRole.Id,
          ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
          ModifiedDate: new Date(),
        },
      }).catch(async () => {
        // If upsert fails due to invalid where.Id, ensure we at least have one role row
        const existing = await prisma.pZ_UserRole.findFirst({
          where: { UserId: updated.Id },
        });
        if (existing) {
          await prisma.pZ_UserRole.update({
            where: { Id: existing.Id },
            data: {
              RoleId: dbRole.Id,
              ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
              ModifiedDate: new Date(),
            },
          });
        } else {
          await prisma.pZ_UserRole.create({
            data: {
              UserId: updated.Id,
              RoleId: dbRole.Id,
              CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
              CreatedDate: new Date(),
            },
          });
        }
      });
    }

    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in PUT /api/users/:id:", err);
    return res.status(500).json({ message: "Failed to update user" });
  }
});

// Delete a user (hard delete)
app.delete("/api/users/:id", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    await prisma.pZ_UserRole.deleteMany({ where: { UserId: id } });
    await prisma.pZ_User.delete({
      where: { Id: id },
    });

    return res.status(200).json({ message: "User deleted" });
  } catch (err) {
    console.error("Error in DELETE /api/users/:id:", err);
    return res.status(500).json({ message: "Failed to delete user" });
  }
});

// User state transitions: lock / unlock / reset / activate / approve / deactivate / role

app.post("/api/users/:id/lock", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        IsHide: true,
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });
    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in POST /api/users/:id/lock:", err);
    return res.status(500).json({ message: "Failed to lock user" });
  }
});

app.post("/api/users/:id/unlock", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        IsHide: false,
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });
    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in POST /api/users/:id/unlock:", err);
    return res.status(500).json({ message: "Failed to unlock user" });
  }
});

// Reset user account - currently clears stored password so they cannot log in until reset elsewhere
app.post("/api/users/:id/reset", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const user = await prisma.pZ_User.findUnique({
      where: { Id: id },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const toEmail = user.Email ?? null;
    if (!toEmail) {
      return res.status(400).json({ message: "User does not have an email address set" });
    }

    const tempPassword = generateStrongPassword(16);
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        UserPassword: hashPassword(tempPassword),
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });

    const baseUrl =
      (typeof req.headers.origin === "string" && req.headers.origin) ||
      `${req.protocol}://${req.get("host")}`;
    const loginUrl = `${baseUrl}/login`;

    const { html, text } = buildTemporaryPasswordEmail({
      userName: updated.UserName,
      temporaryPassword: tempPassword,
      loginUrl,
    });

    const emailResult = await sendEmail({
      to: toEmail,
      subject: "Your DenialFlow temporary password",
      html,
      text,
    });

    const payload: AdminUserWriteResponse = {
      ...mapFullUser(updated),
      emailSent: emailResult.success,
    };
    if (!emailResult.success) {
      payload.temporaryPassword = tempPassword;
      payload.emailError = emailResult.error ?? "Failed to send email";
    }

    return res.json(payload);
  } catch (err) {
    console.error("Error in POST /api/users/:id/reset:", err);
    return res.status(500).json({ message: "Failed to reset user" });
  }
});

app.post("/api/users/:id/activate", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        Active: true,
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });
    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in POST /api/users/:id/activate:", err);
    return res.status(500).json({ message: "Failed to activate user" });
  }
});

app.post("/api/users/:id/deactivate", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        Active: false,
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });
    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in POST /api/users/:id/deactivate:", err);
    return res.status(500).json({ message: "Failed to deactivate user" });
  }
});

// Approve route currently mirrors unlock semantics (un-hide user)
app.post("/api/users/:id/approve", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  try {
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        IsHide: false,
        ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
        ModifiedDate: new Date(),
      },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });
    return res.json(mapFullUser(updated));
  } catch (err) {
    console.error("Error in POST /api/users/:id/approve:", err);
    return res.status(500).json({ message: "Failed to approve user" });
  }
});

// Dedicated role-update endpoint used by the dropdown in the users table
app.patch("/api/users/:id/role", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid user id" });
  }

  const { role } = req.body ?? {};
  if (!role || typeof role !== "string") {
    return res.status(400).json({ message: "Role is required" });
  }

  const roleName = role.trim();

  try {
    const [user, dbRoleMaybe] = await prisma.$transaction([
      prisma.pZ_User.update({
        where: { Id: id },
        data: {
          IsAdmin: roleName === "Admin",
          ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
          ModifiedDate: new Date(),
        },
        include: {
          ConfigPosition: true,
          PZ_UserRole: { include: { PZ_Role: true } },
        },
      }),
      prisma.pZ_Role.findFirst({
        where: { RoleName: roleName },
      }),
    ]);

    let dbRole = dbRoleMaybe;
    if (!dbRole) {
      dbRole = await prisma.pZ_Role.create({
        data: {
          Id: await getNextManualId("PZ_Role"),
          RoleName: roleName,
        },
      });
    }

    const existingUserRole = await prisma.pZ_UserRole.findFirst({
      where: { UserId: user.Id },
    });

    if (existingUserRole) {
      await prisma.pZ_UserRole.update({
        where: { Id: existingUserRole.Id },
        data: {
          RoleId: dbRole.Id,
          ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
          ModifiedDate: new Date(),
        },
      });
    } else {
      await prisma.pZ_UserRole.create({
        data: {
          UserId: user.Id,
          RoleId: dbRole.Id,
          CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
          CreatedDate: new Date(),
        },
      });
    }

    const refreshed = await prisma.pZ_User.findUnique({
      where: { Id: user.Id },
      include: {
        ConfigPosition: true,
        PZ_UserRole: { include: { PZ_Role: true } },
      },
    });

    return res.json(mapFullUser(refreshed!));
  } catch (err) {
    console.error("Error in PATCH /api/users/:id/role:", err);
    return res.status(500).json({ message: "Failed to update role" });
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
app.post("/api/auth/login", authLoginRateLimiter, async (req, res) => {
  const { UserName, UserPassword } = req.body ?? {};

  if (!UserName || !UserPassword) {
    return res.status(400).json({ message: "Username/Email and password are required" });
  }

  try {
    // Allow login with either username or email
    const input = UserName.trim();
    const user = await prisma.pZ_User.findFirst({
      where: {
        OR: [{ UserName: input }, { Email: input }],
        Active: true,
      },
    });

    if (!user || !(await verifyPassword(user, UserPassword))) {
      return res.status(401).json({ message: "Invalid username/email or password" });
    }

    const authUser = mapUserRecord(user);

    res.cookie(AUTH_COOKIE_NAME, String(user.Id), {
      ...AUTH_COOKIE_BASE,
      maxAge: AUTH_COOKIE_MAX_AGE_MS,
    });

    return res.json({ message: "Login successful", user: authUser });
  } catch (err) {
    console.error("Error in /api/auth/login:", err);
    return res.status(500).json({ message: "Login failed" });
  }
});

// Logout
app.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, AUTH_COOKIE_BASE);
  return res.json({ message: "Logout successful" });
});

// Forgot password: send reset link + 6-digit code (token in URL)
app.post("/api/auth/forgot-password", authForgotPasswordRateLimiter, async (req, res) => {
  const { email } = req.body ?? {};

  // Always return success to avoid user enumeration
  const okResponse = () => res.json({ message: "If an account exists, a reset email will be sent." });

  if (!email || typeof email !== "string") return okResponse();
  const input = email.trim();
  if (input === "") return okResponse();

  try {
    // Find by Email first, then fall back to UserName for legacy setups
    const user = await prisma.pZ_User.findFirst({
      where: {
        OR: [{ Email: input }, { UserName: input }],
      },
    });

    if (!user) return okResponse();
    const toEmail = user.Email;
    if (!toEmail) return okResponse();

    const token = crypto.randomBytes(32).toString("hex");
    const code = String(crypto.randomInt(100000, 1000000)); // 6 digits
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    // Keep only the most recent reset token for this user
    await prisma.pZ_UserAuthentication.deleteMany({ where: { UserId: user.Id } });

    try {
      const authRecord = await prisma.pZ_UserAuthentication.create({
        data: {
          UserId: user.Id,
          Token: token,
          SmallToken: code,
          ExpiryDateTime: expiresAt,
          CreatedDateTime: new Date(),
        },
      });
      // Verify the token was stored correctly
      const verifyRecord = await prisma.pZ_UserAuthentication.findUnique({
        where: { Id: authRecord.Id },
      });
      if (!verifyRecord || verifyRecord.Token !== token) {
        console.error(`[forgot-password] WARNING: Token verification failed! Stored: ${verifyRecord?.Token ? verifyRecord.Token.substring(0, 8) : "null"}, Expected: ${token.substring(0, 8)}...`);
      } else {
        console.log(`[forgot-password] Token verified successfully in database`);
      }
    } catch (createErr: unknown) {
      console.error(`[forgot-password] Failed to create auth record:`, createErr);
      throw createErr; // Re-throw to be caught by outer try-catch
    }

    const baseUrl =
      (typeof req.headers.origin === "string" && req.headers.origin) ||
      `${req.protocol}://${req.get("host")}`;
    const resetLink = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}&email=${encodeURIComponent(toEmail)}`;

    const { html, text } = buildForgotPasswordEmail({
      resetLink,
      code,
      userName: user.UserName,
    });

    await sendEmail({
      to: toEmail,
      subject: "Your DenialFlow password reset code",
      html,
      text,
    });

    return okResponse();
  } catch (err) {
    console.error("Error in /api/auth/forgot-password:", err);
    return okResponse();
  }
});

// Validate reset token (used by client/reset-password.tsx)
app.post("/api/auth/validate-reset-token", authSensitiveMutationRateLimiter, async (req, res) => {
  const { token, email } = req.body ?? {};
  if (!token || typeof token !== "string" || !email || typeof email !== "string") {
    console.log(`[validate-reset-token] Missing token or email. Token: ${token ? "present" : "missing"}, Email: ${email ? "present" : "missing"}`);
    return res.json({ valid: false });
  }

  try {
    const now = new Date();
    // Use raw SQL by default - Prisma has issues with SQL Server Text fields
    // SQL Server Text fields require special handling
    let record: PasswordResetAuthRecord | null = null;

    try {
      // Try parameterized query first (safest)
      const rawResults = await prisma.$queryRaw<
        {
          Id: number;
          UserId: number;
          Token: string | null;
          SmallToken: string;
          ExpiryDateTime: Date | null;
          CreatedDateTime: Date | null;
        }[]
      >`
        SELECT Id, UserId, Token, SmallToken, ExpiryDateTime, CreatedDateTime
        FROM dbo.PZ_UserAuthentication
        WHERE CAST(Token AS NVARCHAR(MAX)) = CAST(${token} AS NVARCHAR(MAX))
          AND ExpiryDateTime IS NOT NULL
          AND ExpiryDateTime > ${now}
      `;

      if (rawResults && rawResults.length > 0) {
        record = {
          Id: rawResults[0].Id,
          UserId: rawResults[0].UserId,
          Token: rawResults[0].Token,
          SmallToken: rawResults[0].SmallToken,
          ExpiryDateTime: rawResults[0].ExpiryDateTime ? new Date(rawResults[0].ExpiryDateTime) : null,
          CreatedDateTime: rawResults[0].CreatedDateTime ? new Date(rawResults[0].CreatedDateTime) : null,
        };
        console.log(`[validate-reset-token] Raw SQL query found valid record:`, {
          Id: record.Id,
          UserId: record.UserId,
          Expires: record.ExpiryDateTime?.toISOString(),
        });
      }

      // Debug: Check all records with this token (expired or not) for logging
      const allRecords = await prisma.$queryRaw<
        {
          Id: number;
          UserId: number;
          Token: string | null;
          SmallToken: string;
          ExpiryDateTime: Date | null;
          CreatedDateTime: Date | null;
        }[]
      >`
        SELECT Id, UserId, Token, SmallToken, ExpiryDateTime, CreatedDateTime
        FROM dbo.PZ_UserAuthentication
        WHERE CAST(Token AS NVARCHAR(MAX)) = CAST(${token} AS NVARCHAR(MAX))
      `;

    } catch (rawErr: unknown) {
      console.error(`[validate-reset-token] Raw SQL query error:`, rawErr);
      // Fallback to Prisma (might not work but worth trying)
      try {
        record = await prisma.pZ_UserAuthentication.findFirst({
          where: {
            Token: token,
            ExpiryDateTime: {
              gt: now,
            },
          },
        });
        if (record) {
          console.log(`[validate-reset-token] Prisma fallback found record`);
        }
      } catch (prismaErr) {
        console.error(`[validate-reset-token] Prisma fallback also failed:`, prismaErr);
      }
    }

    if (!record) {
      console.log(`[validate-reset-token] Token not found or expired. Token: ${token.substring(0, 8)}..., Email: ${email}`);
      // Check if token exists but is expired
      const expiredRecord = await prisma.pZ_UserAuthentication.findFirst({
        where: {
          Token: token,
        },
      });
      if (expiredRecord) {
        console.log(`[validate-reset-token] Token found but expired. Expiry: ${expiredRecord.ExpiryDateTime?.toISOString() || "null"}`);
      } else {
        console.log(`[validate-reset-token] Token not found in database at all`);
      }
      return res.json({ valid: false });
    }

    return res.json({ valid: true });
  } catch (err) {
    console.error("Error in /api/auth/validate-reset-token:", err);
    return res.json({ valid: false });
  }
});

// Reset password (token + email + 6-digit code + new password)
app.post("/api/auth/reset-password", authSensitiveMutationRateLimiter, async (req, res) => {
  const { token, email, code, password } = req.body ?? {};

  if (!token || typeof token !== "string") return res.status(400).json({ message: "Token is required" });
  if (!email || typeof email !== "string") return res.status(400).json({ message: "Email is required" });
  if (!code || typeof code !== "string") return res.status(400).json({ message: "Code is required" });
  if (!password || typeof password !== "string") return res.status(400).json({ message: "Password is required" });
  if (password.length < 8) return res.status(400).json({ message: "Password must be at least 8 characters" });
  if (!/^\d{6}$/.test(code.trim())) return res.status(400).json({ message: "Code must be 6 digits" });

  try {
    // Use raw SQL for Text field queries (Prisma has issues with SQL Server Text fields)
    const now = new Date();
    const rawResults = await prisma.$queryRaw<
      {
        Id: number;
        UserId: number;
        Token: string | null;
        SmallToken: string;
        ExpiryDateTime: Date | null;
        CreatedDateTime: Date | null;
      }[]
    >`
      SELECT Id, UserId, Token, SmallToken, ExpiryDateTime, CreatedDateTime
      FROM dbo.PZ_UserAuthentication
      WHERE CAST(Token AS NVARCHAR(MAX)) = CAST(${token} AS NVARCHAR(MAX))
        AND SmallToken = ${code.trim()}
        AND ExpiryDateTime IS NOT NULL
        AND ExpiryDateTime > ${now}
    `;

    let record: PasswordResetAuthRecord | null = null;
    if (rawResults && rawResults.length > 0) {
      record = {
        Id: rawResults[0].Id,
        UserId: rawResults[0].UserId,
        Token: rawResults[0].Token,
        SmallToken: rawResults[0].SmallToken,
        ExpiryDateTime: rawResults[0].ExpiryDateTime ? new Date(rawResults[0].ExpiryDateTime) : null,
        CreatedDateTime: rawResults[0].CreatedDateTime ? new Date(rawResults[0].CreatedDateTime) : null,
      };
    }

    // Fallback to Prisma if raw SQL fails
    if (!record) {
      try {
        record = await prisma.pZ_UserAuthentication.findFirst({
          where: {
            Token: token,
            SmallToken: code.trim(),
            ExpiryDateTime: { gt: now },
          },
        });
      } catch (prismaErr) {
        console.error(`[reset-password] Prisma fallback failed:`, prismaErr);
      }
    }

    if (!record) {
      console.log(`[reset-password] Token/code not found or expired. Token: ${token.substring(0, 8)}..., Code: ${code}`);
      return res.status(400).json({ message: "Invalid or expired token/code" });
    }

    const user = await prisma.pZ_User.findUnique({ where: { Id: record.UserId } });
    if (!user) return res.status(400).json({ message: "Invalid reset request" });

    const matchEmail = user.Email ?? user.UserName;
    if (email.trim() !== String(matchEmail).trim()) {
      return res.status(400).json({ message: "Invalid reset request" });
    }

    await prisma.pZ_User.update({
      where: { Id: user.Id },
      data: {
        UserPassword: hashPassword(password),
        ModifiedBy: "SYSTEM",
        ModifiedDate: new Date(),
      },
    });

    // Invalidate tokens for this user
    await prisma.pZ_UserAuthentication.deleteMany({ where: { UserId: user.Id } });

    return res.json({ message: "Password reset successfully" });
  } catch (err) {
    console.error("Error in /api/auth/reset-password:", err);
    return res.status(500).json({ message: "Failed to reset password" });
  }
});

// Change password for the currently authenticated user
app.post("/api/auth/change-password", authSensitiveMutationRateLimiter, async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { currentPassword, newPassword } = req.body ?? {};

  if (!currentPassword || typeof currentPassword !== "string") {
    return res.status(400).json({ message: "Current password is required" });
  }
  if (!newPassword || typeof newPassword !== "string") {
    return res.status(400).json({ message: "New password is required" });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ message: "New password must be at least 6 characters long" });
  }

  try {
    const dbUser = await prisma.pZ_User.findUnique({
      where: { Id: Number(user.id) },
    });

    if (!dbUser) {
      return res.status(404).json({ message: "User not found" });
    }

    const isValid = await verifyPassword(dbUser, currentPassword);
    if (!isValid) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    await prisma.pZ_User.update({
      where: { Id: dbUser.Id },
      data: {
        UserPassword: hashPassword(newPassword),
        ModifiedBy: dbUser.UserName?.substring(0, 15) || "SELF",
        ModifiedDate: new Date(),
      },
    });

    // Clear auth cookie so user must log in again with the new password
    res.clearCookie(AUTH_COOKIE_NAME, AUTH_COOKIE_BASE);

    return res.json({ message: "Password changed successfully. Please log in again." });
  } catch (err) {
    console.error("Error in POST /api/auth/change-password:", err);
    return res.status(500).json({ message: "Failed to change password" });
  }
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

async function getTaskManagerBatchMachineUser(): Promise<AuthUser | null> {
  const rawUserId = process.env.TASK_MANAGER_BATCH_USER_ID?.trim();
  const userId = rawUserId ? Number(rawUserId) : NaN;

  const user = Number.isFinite(userId)
    ? await prisma.pZ_User.findUnique({
        where: { Id: userId },
        include: { PZ_UserRole: { include: { PZ_Role: true } } },
      })
    : await prisma.pZ_User.findFirst({
        where: { Active: true, IsHide: { not: true }, OR: [{ PositionId: 3 }, { IsAdmin: true }] },
        include: { PZ_UserRole: { include: { PZ_Role: true } } },
        orderBy: { Id: "asc" },
      });

  if (!user || !user.Active) return null;
  return mapUserRecord(user);
}

async function getTaskManagerBatchOpenUser(req: Request, res: Response): Promise<AuthUser | null> {
  const sessionUser = await getAuthUser(req);
  if (sessionUser) return sessionUser;

  const machineUser = await getTaskManagerBatchMachineUser();
  if (!machineUser) {
    res.status(503).json({
      message:
        "No active admin user was found to attribute batch-created notes/tickets. Set TASK_MANAGER_BATCH_USER_ID to an active user id.",
    });
    return null;
  }
  return machineUser;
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
  PaymentReceived: true,
  Payment: true,
  DueAmount: true,
  DueBy: true,
  AdjustmentCode: true,
  Deleted: true,
  IsMedicaidCharge: true,
};

// Normalize user-entered CARC codes (e.g. "co-40", "CO40", "CO 40")
// into the GroupCode + Code + ReasonCode format used in the DB.
function normalizeCarcCode(rawCode: string) {
  const upper = (rawCode ?? "").trim().toUpperCase();
  if (!upper) {
    throw new Error("carcCode is required");
  }

  // Helper to safely truncate strings to column sizes
  const truncate = (value: string, max: number) =>
    value.length > max ? value.slice(0, max) : value;

  // Match patterns like "CO40", "CO-40", "CO 40"
  const match = upper.match(/^([A-Z]{2})\s*[-]?\s*(.+)$/);
  if (match) {
    const groupCodeRaw = match[1];
    const codeRaw = match[2].replace(/\s+/g, "");
    const groupCode = truncate(groupCodeRaw, 2);
    const codePart = truncate(codeRaw, 5); // Code is VarChar(5)
    const reasonCode = truncate(`${groupCode}${codePart}`, 8); // ReasonCode VarChar(8)
    return { groupCode, codePart, reasonCode };
  }

  // Fallback: first 2 chars as group, rest as code
  const groupCode = truncate(upper.slice(0, 2), 2);
  const codePart = truncate(upper.slice(2) || upper, 5);
  const reasonCode = truncate(`${groupCode}${codePart}`, 8);
  return { groupCode, codePart, reasonCode };
}

// Shared helper for Denials filters (used by /api/denials/search and /api/denials/summary)
function buildDenialsBaseWhere(query: Request["query"]): Prisma.ChargesReportDataWhereInput {
  const {
    fromDate,
    toDate,
    payer,
    carcCode,
    rarcCode,
    showContractualAdjustments,
    showPatientResponsibility,
    workedStatus
  } = query ?? {};

  const where: Prisma.ChargesReportDataWhereInput = {
    Deleted: "NO",
    AdjustmentCode: {
      not: null,
      notIn: ["", "CO197", "CO177", "CO18","OA18"]
    }
  };

  // Date range on Date of Service
  if (typeof fromDate === "string" || typeof toDate === "string") {
    const dosFilter: Prisma.DateTimeNullableFilter = {};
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
    const payerTrim = payer.trim();
    // Match when Secondary is set and equals payer, or when Secondary is null/blank and Primary equals payer
    where.OR = [
      { SecondaryInsuranceCompanyName: payerTrim },
      {
        AND: [
          {
            OR: [
              { SecondaryInsuranceCompanyName: null },
              { SecondaryInsuranceCompanyName: "" },
            ],
          },
          { PrimaryInsuranceCompanyName: payerTrim },
        ],
      },
    ];
  }

  if (typeof carcCode === "string" && carcCode.trim() !== "") {
    where.ReasonCode1 = carcCode.trim();
  }
  if (typeof workedStatus === "string" && workedStatus.trim() !== "") {
    if (workedStatus.trim() === "Worked") {
      where.ChargeNoteDate = { not: null };
    } else if (workedStatus.trim() === "Unworked") {
      where.ChargeNoteDate = null;
    }
  }

  if (typeof rarcCode === "string" && rarcCode.trim() !== "") {
    where.RemarkCode1 = rarcCode.trim();
  }

  // Toggle filters for specific CARC groups
  const showCA =
    String(showContractualAdjustments ?? "").toLowerCase() === "true";
  const showPR =
    String(showPatientResponsibility ?? "").toLowerCase() === "true";

  const and: Prisma.ChargesReportDataWhereInput[] = [];

  // When contractual adjustments are hidden, exclude common CO-45 style codes
  //if (!showCA) {
  //  and.push({
  //    OR: [
  //      { ReasonCode1: null },
  //      { NOT: { ReasonCode1: { startsWith: "CO45" } } },
  //    ],
  //  });
  //}

  // When patient responsibility is hidden, exclude PR group codes
  //if (!showPR) {
  //  and.push({
  //    OR: [
  //      { ReasonCode1: null },
  //      { NOT: { ReasonCode1: { startsWith: "PR" } } },
  //    ],
  //  });
  //}

  if (and.length > 0) {
    where.AND = and;
  }

  return where;
}

function buildBaseWhere(query: Request["query"]): Prisma.ChargesReportDataWhereInput {
  const {
    fromDate,
    toDate,
    payer,
    carcCode,
    rarcCode,
    showContractualAdjustments,
    showPatientResponsibility,
  } = query ?? {};

  const where: Prisma.ChargesReportDataWhereInput = {
    Deleted: "NO",
    
  };

  // Date range on Date of Service
  if (typeof fromDate === "string" || typeof toDate === "string") {
    const dosFilter: Prisma.DateTimeNullableFilter = {};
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
    const payerTrim = payer.trim();
    // Match when Secondary is set and equals payer, or when Secondary is null/blank and Primary equals payer
    where.OR = [
      { SecondaryInsuranceCompanyName: payerTrim },
      {
        AND: [
          {
            OR: [
              { SecondaryInsuranceCompanyName: null },
              { SecondaryInsuranceCompanyName: "" },
            ],
          },
          { PrimaryInsuranceCompanyName: payerTrim },
        ],
      },
    ];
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

  const and: Prisma.ChargesReportDataWhereInput[] = [];

  // When contractual adjustments are hidden, exclude common CO-45 style codes
  //if (!showCA) {
  //  and.push({
  //    OR: [
  //      { ReasonCode1: null },
  //      { NOT: { ReasonCode1: { startsWith: "CO45" } } },
  //    ],
  //  });
  //}

  // When patient responsibility is hidden, exclude PR group codes
  //if (!showPR) {
  //  and.push({
  //    OR: [
  //      { ReasonCode1: null },
  //      { NOT: { ReasonCode1: { startsWith: "PR" } } },
  //    ],
  //  });
  //}

  if (and.length > 0) {
    where.AND = and;
  }

  return where;
}

// --- AI Denial Assistant (MSSQL/Prisma) helpers ---

type TopDenialReason = { carcCode: string; description: string; count: number };

type RecoveryPotential = {
  totalDenials: number;
  totalAmount: number;
  highPriorityAmount: number;
  appealableAmount: number;
};

type ProviderDenialStats = {
  providerName: string;
  denialCount: number;
  totalAmount: number;
};

type CptDenialStats = {
  cptCode: string;
  description?: string;
  denialCount: number;
  totalAmount: number;
};

type PayerDenialStats = {
  payerName: string;
  denialCount: number;
  denialRate: number;
  totalAmount: number;
  claimCount: number;
};

type FacilityDenialStats = {
  facilityName: string;
  denialCount: number;
  totalAmount: number;
};

type AgingBucketStats = {
  agingBucket: string;
  denialCount: number;
  totalAmount: number;
};

type RarcDenialStats = {
  rarcCode: string;
  description: string;
  denialCount: number;
  totalAmount: number;
};

type DenialTrendStats = {
  month: string;
  denialCount: number;
  totalAmount: number;
  claimCount: number;
};

type DenialSample = {
  cptCode: string;
  carcCode: string;
  rarcCode: string;
  payer: string;
  amount: string;
  aging: string;
};

type DenialAnalytics = {
  summary: {
    totalDenials: number;
    totalAmount: number;
    avgDenialAmount: number;
    highPriorityAmount: number;
    appealableAmount: number;
  };
  byProvider: ProviderDenialStats[];
  byCptCode: CptDenialStats[];
  byPayer: PayerDenialStats[];
  byFacility: FacilityDenialStats[];
  byAgingBucket: AgingBucketStats[];
  byRarcCode: RarcDenialStats[];
  byCarcCode: TopDenialReason[];
  trends: DenialTrendStats[];
};

function safeTrim(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeMoney(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

async function getTopDenialReasons(limit: number = 10): Promise<TopDenialReason[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  // Grouping by both code + description because the source table may store descriptions
  // that vary across rows. We'll de-duplicate by carcCode in memory.
  const rows = await prisma.chargesReportData.groupBy({
    by: ["ReasonCode1", "ReasonCodeDescription"],
    where: {
      Denial: "Yes",Deleted:"NO",
      ReasonCode1: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    orderBy: { _count: { Id: "desc" } },
    take: Math.max(safeLimit * 3, safeLimit),
  });

  const byCode = new Map<string, TopDenialReason>();
  for (const r of rows) {
    const carcCode = safeTrim(r.ReasonCode1);
    if (!carcCode) continue;
    const count = r._count?.Id ?? 0;
    const description = safeTrim(r.ReasonCodeDescription);

    const existing = byCode.get(carcCode);
    if (!existing || count > existing.count) {
      byCode.set(carcCode, {
        carcCode,
        description,
        count,
      });
    } else if (existing.description.trim() === "" && description.trim() !== "") {
      existing.description = description;
    }
  }

  return Array.from(byCode.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, safeLimit);
}

async function getRecoveryPotential(): Promise<RecoveryPotential> {
  const highPriorityMatchers = ["61", "91", "120"];

  const highPriorityOr: Prisma.ChargesReportDataWhereInput[] = [{ ReviewNeeded: true }];
  for (const m of highPriorityMatchers) {
    highPriorityOr.push({ AgingText: { contains: m } });
    highPriorityOr.push({ Aging: { contains: m } });
  }

  const [totalAgg, appealAgg, highAgg] = await prisma.$transaction([
    prisma.chargesReportData.aggregate({
      where: { Denial: "Yes", Deleted:"NO" },
      _sum: { DenialAmount: true },
      _count: { _all: true },
    }),
    prisma.chargesReportData.aggregate({
      where: {
        Denial: "Yes",Deleted:"NO",
        ReasonCode1: { not: null, notIn: [""] },
      },
      _sum: { DenialAmount: true },
    }),
    prisma.chargesReportData.aggregate({
      where: {
        Denial: "Yes",Deleted:"NO",
        OR: highPriorityOr,
      },
      _sum: { DenialAmount: true },
    }),
  ]);

  const totalDenials = totalAgg._count._all ?? 0;
  const totalAmount = safeMoney(totalAgg._sum.DenialAmount);
  const appealableAmount = safeMoney(appealAgg._sum.DenialAmount);
  const highPriorityAmount = safeMoney(highAgg._sum.DenialAmount);

  return {
    totalDenials,
    totalAmount,
    highPriorityAmount,
    appealableAmount,
  };
}

async function getDenialsByProvider(limit: number = 10): Promise<ProviderDenialStats[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  const rows = await prisma.chargesReportData.groupBy({
    by: ["PerforingProviderName"],
    where: {
      Denial: "Yes",Deleted:"NO",
      PerforingProviderName: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    _sum: { DenialAmount: true },
    orderBy: { _count: { Id: "desc" } },
    take: safeLimit,
  });

  return rows.map((r) => ({
    providerName: safeTrim(r.PerforingProviderName),
    denialCount: r._count?.Id ?? 0,
    totalAmount: safeMoney(r._sum?.DenialAmount),
  }));
}

async function getDenialsByCptCode(limit: number = 10): Promise<CptDenialStats[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  // Group by both CPT and description then de-dupe by CPT in memory.
  const rows = await prisma.chargesReportData.groupBy({
    by: ["CptCode", "Description"],
    where: {
      Denial: "Yes",Deleted:"NO",
      CptCode: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    _sum: { DenialAmount: true },
    orderBy: { _sum: { DenialAmount: "desc" } },
    take: Math.max(safeLimit * 3, safeLimit),
  });

  const byCpt = new Map<string, CptDenialStats>();
  for (const r of rows) {
    const cptCode = safeTrim(r.CptCode);
    if (!cptCode) continue;
    const denialCount = r._count?.Id ?? 0;
    const totalAmount = safeMoney(r._sum?.DenialAmount);
    const description = safeTrim(r.Description);

    const existing = byCpt.get(cptCode);
    if (!existing) {
      byCpt.set(cptCode, { cptCode, description: description || undefined, denialCount, totalAmount });
      continue;
    }

    existing.denialCount += denialCount;
    existing.totalAmount += totalAmount;
    if ((!existing.description || existing.description.trim() === "") && description.trim() !== "") {
      existing.description = description;
    }
  }

  return Array.from(byCpt.values())
    .sort((a, b) => b.totalAmount - a.totalAmount)
    .slice(0, safeLimit);
}

async function getDenialsByPayer(limit: number = 10): Promise<PayerDenialStats[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  const denied = await prisma.chargesReportData.groupBy({
    by: ["InsuranceCompanyName"],
    where: {
      Denial: "Yes",Deleted:"NO",
      InsuranceCompanyName: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    _sum: { DenialAmount: true },
    orderBy: { _count: { Id: "desc" } },
    take: safeLimit,
  });

  const payerNames = denied
    .map((r) => safeTrim(r.InsuranceCompanyName))
    .filter((p) => p !== "");

  const claims =
    payerNames.length === 0
      ? []
      : await prisma.chargesReportData.groupBy({
        by: ["InsuranceCompanyName"],
        where: {
          InsuranceCompanyName: { in: payerNames },
          Deleted:"NO",
        },
        _count: { Id: true },
      });

  const claimCountByPayer = new Map<string, number>();
  for (const c of claims) {
    const payer = safeTrim(c.InsuranceCompanyName);
    if (!payer) continue;
    claimCountByPayer.set(payer, c._count?.Id ?? 0);
  }

  return denied.map((r) => {
    const payerName = safeTrim(r.InsuranceCompanyName);
    const denialCount = r._count?.Id ?? 0;
    const claimCount = claimCountByPayer.get(payerName) ?? 0;
    const denialRate =
      claimCount > 0 ? Number(((denialCount / claimCount) * 100).toFixed(1)) : 0;

    return {
      payerName,
      denialCount,
      denialRate,
      totalAmount: safeMoney(r._sum?.DenialAmount),
      claimCount,
    };
  });
}

async function getDenialsByFacility(limit: number = 10): Promise<FacilityDenialStats[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  const rows = await prisma.chargesReportData.groupBy({
    by: ["PerformingFacilityName"],
    where: {
      Denial: "Yes",Deleted:"NO",
      PerformingFacilityName: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    _sum: { DenialAmount: true },
    orderBy: { _count: { Id: "desc" } },
    take: safeLimit,
  });

  return rows.map((r) => ({
    facilityName: safeTrim(r.PerformingFacilityName),
    denialCount: r._count?.Id ?? 0,
    totalAmount: safeMoney(r._sum?.DenialAmount),
  }));
}

async function getDenialsByAgingBucket(): Promise<AgingBucketStats[]> {
  const textRows = await prisma.chargesReportData.groupBy({
    by: ["AgingText"],
    where: { Denial: "Yes",Deleted:"NO", AgingText: { not: null, notIn: [""] } },
    _count: { Id: true },
    _sum: { DenialAmount: true },
  });

  const legacyRows = await prisma.chargesReportData.groupBy({
    by: ["Aging"],
    where: {
      Denial: "Yes",Deleted:"NO",
      OR: [{ AgingText: null }, { AgingText: "" }],
      Aging: { not: null, notIn: [""] },
    },
    _count: { Id: true },
    _sum: { DenialAmount: true },
  });

  const byBucket = new Map<string, AgingBucketStats>();

  for (const r of textRows) {
    const agingBucket = safeTrim(r.AgingText);
    if (!agingBucket) continue;
    byBucket.set(agingBucket, {
      agingBucket,
      denialCount: r._count?.Id ?? 0,
      totalAmount: safeMoney(r._sum?.DenialAmount),
    });
  }

  for (const r of legacyRows) {
    const agingBucket = safeTrim(r.Aging);
    if (!agingBucket) continue;
    const existing = byBucket.get(agingBucket);
    if (!existing) {
      byBucket.set(agingBucket, {
        agingBucket,
        denialCount: r._count?.Id ?? 0,
        totalAmount: safeMoney(r._sum?.DenialAmount),
      });
    } else {
      existing.denialCount += r._count?.Id ?? 0;
      existing.totalAmount += safeMoney(r._sum?.DenialAmount);
    }
  }

  return Array.from(byBucket.values()).sort((a, b) => b.denialCount - a.denialCount);
}

async function getDenialsByRarcCode(limit: number = 10): Promise<RarcDenialStats[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  const rows = await prisma.chargesReportData.groupBy({
    by: ["RemarkCode1", "Remark1Desc"],
    where: { Denial: "Yes",Deleted:"NO", RemarkCode1: { not: null, notIn: [""] } },
    _count: { Id: true },
    _sum: { DenialAmount: true },
    orderBy: { _count: { Id: "desc" } },
    take: Math.max(safeLimit * 3, safeLimit),
  });

  const byCode = new Map<string, RarcDenialStats>();
  for (const r of rows) {
    const rarcCode = safeTrim(r.RemarkCode1);
    if (!rarcCode) continue;

    const denialCount = r._count?.Id ?? 0;
    const totalAmount = safeMoney(r._sum?.DenialAmount);
    const description = safeTrim(r.Remark1Desc);

    const existing = byCode.get(rarcCode);
    if (!existing) {
      byCode.set(rarcCode, {
        rarcCode,
        description,
        denialCount,
        totalAmount,
      });
      continue;
    }

    existing.denialCount += denialCount;
    existing.totalAmount += totalAmount;
    if (existing.description.trim() === "" && description.trim() !== "") {
      existing.description = description;
    }
  }

  return Array.from(byCode.values())
    .sort((a, b) => b.denialCount - a.denialCount)
    .slice(0, safeLimit);
}

async function getDenialTrends(months: number = 6): Promise<DenialTrendStats[]> {
  const safeMonths =
    Number.isFinite(months) && months > 0 ? Math.floor(months) : 6;

  const rows = await prisma.$queryRaw<
    Array<{
      MonthStart: Date;
      denialCount: number;
      totalAmount: number;
      claimCount: number;
    }>
  >`
    WITH Base AS (
      SELECT
        DATEFROMPARTS(
          YEAR(COALESCE([ChargePostDate], [CreatedDate])),
          MONTH(COALESCE([ChargePostDate], [CreatedDate])),
          1
        ) AS MonthStart,
        CASE WHEN [Denial] = 'Yes' THEN 1 ELSE 0 END AS IsDenial,
        ISNULL([DenialAmount], 0) AS DenialAmount
      FROM [ChargesReportData]
      WHERE COALESCE([ChargePostDate], [CreatedDate]) IS NOT NULL
    )
    SELECT TOP (${safeMonths})
      MonthStart,
      SUM(IsDenial) AS denialCount,
      SUM(CASE WHEN IsDenial = 1 THEN DenialAmount ELSE 0 END) AS totalAmount,
      COUNT(1) AS claimCount
    FROM Base
    GROUP BY MonthStart
    ORDER BY MonthStart DESC;
  `;

  return rows.map((r) => ({
    month:
      r.MonthStart instanceof Date
        ? r.MonthStart.toLocaleString("en-US", { month: "short", year: "numeric" })
        : String(r.MonthStart),
    denialCount: Number(r.denialCount ?? 0),
    totalAmount: safeMoney(r.totalAmount),
    claimCount: Number(r.claimCount ?? 0),
  }));
}

async function getDenialSamples(limit: number = 10): Promise<DenialSample[]> {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;

  const rows = await prisma.chargesReportData.findMany({
    where: { Denial: "Yes",Deleted:"NO" },
    select: {
      CptCode: true,
      ReasonCode1: true,
      RemarkCode1: true,
      InsuranceCompanyName: true,
      DenialAmount: true,
      AgingText: true,
      Aging: true,
      ChargePostDate: true,
      CreatedDate: true,
    },
    orderBy: [{ ChargePostDate: "desc" }, { CreatedDate: "desc" }],
    take: safeLimit,
  });

  return rows.map((s) => ({
    cptCode: safeTrim(s.CptCode) || "Unknown",
    carcCode: safeTrim(s.ReasonCode1) || "None",
    rarcCode: safeTrim(s.RemarkCode1) || "None",
    payer: safeTrim(s.InsuranceCompanyName) || "Unknown",
    amount: String(safeMoney(s.DenialAmount).toFixed(2)),
    aging: safeTrim(s.AgingText) || safeTrim(s.Aging) || "Unknown",
  }));
}

/**
 * Get comprehensive denial analytics for AI Assistant context
 * Aggregates all analytics methods into a single response
 * Used by the denial-chat endpoint to provide LLM with data context (no PHI)
 */
async function getComprehensiveAnalytics(): Promise<DenialAnalytics> {
  const [
    recoveryPotential,
    byProvider,
    byCptCode,
    byPayer,
    byFacility,
    byAgingBucket,
    byRarcCode,
    byCarcCode,
    trends,
  ] = await Promise.all([
    getRecoveryPotential(),
    getDenialsByProvider(10),
    getDenialsByCptCode(10),
    getDenialsByPayer(10),
    getDenialsByFacility(10),
    getDenialsByAgingBucket(),
    getDenialsByRarcCode(10),
    getTopDenialReasons(10),
    getDenialTrends(6),
  ]);

  const totalDenials = recoveryPotential.totalDenials;
  const totalAmount = recoveryPotential.totalAmount;

  return {
    summary: {
      totalDenials,
      totalAmount,
      avgDenialAmount:
        totalDenials > 0 ? Math.round((totalAmount / totalDenials) * 100) / 100 : 0,
      highPriorityAmount: recoveryPotential.highPriorityAmount,
      appealableAmount: recoveryPotential.appealableAmount,
    },
    byProvider,
    byCptCode,
    byPayer,
    byFacility,
    byAgingBucket,
    byRarcCode,
    byCarcCode,
    trends,
  };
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

// In-memory overrides for CARC+RARC combinations (e.g., manual isDenial toggles)
// Key format: `${carcCode}|${rarcCode}` (uppercased, with rarcCode "NONE" when empty)
type CarcRarcOverride = {
  isDenial?: boolean;
  category?: string | null;
  notes?: string | null;
};

const carcRarcOverrides = new Map<string, CarcRarcOverride>();

function makeCarcRarcKey(carcCode: string, rarcCode: string | null | undefined) {
  const carc = (carcCode ?? "").trim().toUpperCase();
  const rarc = (rarcCode ?? "NONE").trim().toUpperCase() || "NONE";
  return `${carc}|${rarc}`;
}

// Helper to load CARC + RARC combinations with actions and descriptions.
// This mirrors the intent of the previous getCarcRarcLinksWithActions()
// helper from the Postgres/Drizzle implementation, but uses the current
// SQL Server / Prisma schema (ChargesReportData + RemarkCodeSolution +
// CARC/RARC master tables) under the hood.
async function getCarcRarcLinksWithActions(): Promise<
  Array<{
    carcCode: string;
    rarcCode: string;
    isDenial: boolean;
    category: string | null;
    notes: string | null;
    carcDescription?: string;
    rarcDescription?: string;
    actions: {
      id: number;
      carcCode: string | null;
      rarcCode: string;
      actionOrder: number;
      actionText: string;
      isActive: boolean;
    }[];
  }>
> {
  // 1) Distinct CARC + RARC pairs seen in denied charges
  // 2) All step-by-step actions keyed by RARC
  // 3) CARC + RARC master tables for canonical descriptions
  const [pairs, remarkSolutions, carcRows, rarcRows] = await prisma.$transaction([
    prisma.chargesReportData.groupBy({
      by: ["ReasonCode1", "RemarkCode1", "ReasonCodeDescription", "Remark1Desc"],
      where: {
        Denial: "Yes",Deleted:"NO",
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
    prisma.configAdjustmentReasonCode.findMany({
      orderBy: { ReasonCode: "asc" },
      take: 2000,
    }),
    prisma.configERARemarkCodes.findMany({
      orderBy: [{ RemarkQualifier: "asc" }, { RemarkCode: "asc" }],
      take: 2000,
    }),
  ]);

  // Build CARC + RARC description lookup maps (similar to previous code logic)
  const carcMap = new Map<string, string>();
  for (const r of carcRows) {
    const carcCode = (r.ReasonCode || `${r.GroupCode ?? ""}${r.Code ?? ""}`).trim();
    if (!carcCode) continue;
    const description =
      r.Description || r.CodeDescription || r.CategoryDescription || "";
    carcMap.set(carcCode, description);
  }

  const rarcMap = new Map<string, string>();
  for (const r of rarcRows) {
    const code = (r.RemarkCode ?? "").trim();
    if (!code) continue;
    const description = r.RemarkMessage ?? "";
    rarcMap.set(code, description);
  }

  // Build actions lookup by RARC code from RemarkCodeSolution
  const actionsByRarc = new Map<
    string,
    {
      id: number;
      carcCode: string | null;
      rarcCode: string;
      actionOrder: number;
      actionText: string;
      isActive: boolean;
    }[]
  >();

  for (const s of remarkSolutions) {
    const code = (s.RemarkCode ?? "").trim();
    if (!code) continue;
    if (!actionsByRarc.has(code)) {
      actionsByRarc.set(code, []);
    }
    actionsByRarc.get(code)!.push({
      id: s.Id,
      carcCode: null,
      rarcCode: code,
      actionOrder: s.StepNumber ?? 0,
      actionText: s.Solution ?? "",
      isActive: true,
    });
  }

  // Build link objects expected by the frontend, applying any in-memory overrides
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

    let isDenial = groupCode !== "PR";

    const key = makeCarcRarcKey(carcCode, rarcCode);
    const override = carcRarcOverrides.get(key);
    if (override && typeof override.isDenial === "boolean") {
      isDenial = override.isDenial;
    }

    return {
      carcCode,
      rarcCode,
      isDenial,
      category: override?.category ?? null,
      carcDescription:
        carcMap.get(carcCode) || (p.ReasonCodeDescription ?? "") || undefined,
      rarcDescription:
        rarcMap.get(rarcCode) || (p.Remark1Desc ?? "") || undefined,
      notes: override?.notes ?? null,
      actions: actionsByRarc.get(rarcCode) ?? [],
    };
  });

  return links;
}

// --- Denial Rules configuration (backed by SQL table DenialRule) ---

type DenialRuleRecord = {
  id: number;
  carcCode: string;
  rarcCode: string | null;
  groupCode: string | null;
  isDenial: boolean;
  category: string | null;
  priority: number;
  notes: string | null;
  isActive: boolean;
};

function mapDenialRuleRow(row: DenialRule): DenialRuleRecord {
  return {
    id: row.Id,
    carcCode: row.CarcCode,
    rarcCode: row.RarcCode ?? null,
    groupCode: row.GroupCode ?? null,
    isDenial: row.IsDenial,
    category: row.Category ?? null,
    priority: row.Priority ?? 0,
    notes: row.Notes ?? null,
    isActive: row.IsActive,
  };
}

// List charges (used by Dashboard, Charges list, etc.)
app.get("/api/charges", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { page, pageSize, search, status, reasonCode } = req.query;
  const reasoncodeLower = req.query["reasoncode"];
  const reasonCodeQuery =
    (typeof reasonCode === "string" ? reasonCode : undefined) ??
    (typeof reasoncodeLower === "string" ? reasoncodeLower : undefined);

  // If any pagination/filter query params are present, return a paginated response
  if (page || pageSize || search || status || reasonCodeQuery) {
    const pageNum = Number(page) > 0 ? Number(page) : 1;
    const limit = Number(pageSize) > 0 ? Number(pageSize) : 25;
    const skip = (pageNum - 1) * limit;

    const where: Prisma.ChargesReportDataWhereInput = {};

    // Status filter (denied vs paid)
    if (status === "denied") {
      where.Denial = "Yes";
    } else if (status === "paid") {
      where.Denial = "No";
    }
    where.Deleted="NO";

    // Filter by exact reason code (e.g. PR27)
    if (typeof reasonCodeQuery === "string" && reasonCodeQuery.trim() !== "") {
      where.ReasonCode1 = reasonCodeQuery.trim();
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

    // Get data for last 1 year based on DosDate
    const oneYearAgo = new Date();
    oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);

    

    const records = await prisma.chargesReportData.findMany({
      where: { 
        Deleted: "NO",
        DosDate: { gte: oneYearAgo }
      },
      select: chargesListSelect,
      orderBy: { DosDate: "desc" },
    });

    const chargesQuery = {
      where: { 
        Deleted: "NO",
        DosDate: { gte: oneYearAgo }
      },
      select: chargesListSelect,
      orderBy: { DosDate: "desc" },
    };
    //console.log("[chargesReportData query]", JSON.stringify(chargesQuery, null, 2));

    const totalDuration = Date.now() - tStart;
    log(`GET /api/charges dashboard: findMany=${totalDuration}ms, records=${records.length}`, "charges");

    return res.json(records);
  } catch (err) {
    console.error("Error in /api/charges:", err);
    return res.status(500).json({ message: "Failed to load charges" });
  }
});



// Get charges where DueBy = Patient (no payment received, patient responsibility)
app.get("/api/nopaymentsduebypatient", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  // Filter: Payment = 0, DueAmount > 0, DueBy = "Patient"
  const where: Prisma.ChargesReportDataWhereInput = {
    Deleted: "NO",
    Payment: 0,
    DueAmount: { gt: 0 },
    DueBy: "Patient",
  };

  try {
    const rows = await prisma.chargesReportData.findMany({
      where,
      orderBy: { DosDate: "desc" },
      select: {
        Id: true,
        ClaimId: true,
        PatientName: true,
        InsuranceCompanyName: true,
        PaymentReceived: true,
        Payment:true,
        DueBy:true,
        DosDate: true,
        DueAmount: true,
        DenialAmount: true,
        ChargeAmount: true,
        ReasonCode1: true,
        RemarkCode1: true,
        Aging: true,
        ClaimStatus: true,
        CptCode: true,
        Description: true,
      },
    });

    return res.json({
      data: rows,
    });
  } catch (err) {
    console.error("Error in /api/nopaymentsduebypatient:", err);
    return res.status(500).json({ message: "Failed to load patient responsibility data" });
  }
});

// Export all charges matching current filters (no pagination) for CSV export
app.get("/api/charges/export", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { search, status, reasonCode } = req.query;
  const reasoncodeLower = req.query["reasoncode"];
  const reasonCodeQuery =
    (typeof reasonCode === "string" ? reasonCode : undefined) ??
    (typeof reasoncodeLower === "string" ? reasoncodeLower : undefined);

  const where: Prisma.ChargesReportDataWhereInput = {
    Deleted: "NO",
  };

  // Status filter (denied vs paid)
  if (status === "denied") {
    where.Denial = "Yes";
  } else if (status === "paid") {
    where.Denial = "No";
  }

  // Filter by exact reason code (e.g. PR27)
  if (typeof reasonCodeQuery === "string" && reasonCodeQuery.trim() !== "") {
    where.ReasonCode1 = reasonCodeQuery.trim();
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

    // For export, return all columns from ChargesReportData (no select)
    const records = await prisma.chargesReportData.findMany({
      where,
      orderBy: { Id: "desc" },
    });

    const totalDuration = Date.now() - tStart;
    log(
      `GET /api/charges/export returned ${records.length} records in ${totalDuration}ms`,
      "charges",
    );

    return res.json({
      data: records,
      total: records.length,
    });
  } catch (err) {
    console.error("Error in /api/charges/export:", err);
    return res.status(500).json({ message: "Failed to export charges" });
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
    //console.log("Error in /api/charges/:id:", err);
    return res.status(500).json({ message: "Failed to load charge" });
  }
});

/** Parse workflow id / run id from medicate availability upstream JSON (shape varies by service version). */
function extractTemporalIdsFromMediateResponse(parsed: unknown): {
  temporalWorkflowId: string | null;
  temporalRunId: string | null;
} {
  if (!parsed || typeof parsed !== "object") return { temporalWorkflowId: null, temporalRunId: null };
  const o = parsed as Record<string, unknown>;
  const temporalWorkflowId =
    typeof o.workflowId === "string"
      ? o.workflowId
      : typeof o.temporalWorkflowId === "string"
        ? o.temporalWorkflowId
        : null;
  let temporalRunId: string | null =
    typeof o.runId === "string"
      ? o.runId
      : typeof o.temporalRunId === "string"
        ? o.temporalRunId
        : null;
  if (!temporalRunId && o.temporal && typeof o.temporal === "object") {
    const t = o.temporal as Record<string, unknown>;
    if (typeof t.runId === "string") temporalRunId = t.runId;
  }
  return { temporalWorkflowId, temporalRunId };
}

function stripInternalMediateFields(body: Record<string, unknown>): Record<string, unknown> {
  const { chargesReportDataId: _omitCrd, chargeId: _omitChg, ...rest } = body;
  return rest;
}

function formatMmDdYyyy(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return null;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yyyy = String(d.getFullYear());
  return `${mm}/${dd}/${yyyy}`;
}

function publicChargeId(id: bigint | number | string): number {
  const n = Number(id);
  if (!Number.isSafeInteger(n)) {
    throw new Error(`Charge id ${String(id)} is outside safe integer range`);
  }
  return n;
}

async function createChargeNoteForStartNow(
  chargeId: number,
  noteCategoryName: string,
  note: string,
  userEmail: string | null | undefined,
) {
  await prisma.chargeNote.create({
    data: {
      ChargeReportDataId: BigInt(chargeId),
      Note: note.trim(),
      NoteCategoryName: noteCategoryName.trim(),
      CreatedBy: (userEmail ?? "SYSTEM").substring(0, 15),
      CreatedDate: new Date(),
    },
  });
}

async function runMedicateAvailabilityProxyCore(
  rawBody: Record<string, unknown>,
  createdById: number,
  opts: { waitForCompletion?: boolean } = {},
) {
  const upstreamJson = stripInternalMediateFields(rawBody);
  const endpoint = opts.waitForCompletion
    ? "http://localhost:3012/medicate-availability-check-await-result"
    : "http://localhost:3012/medicate-availability-check";
  const rawChargeId = rawBody.chargesReportDataId ?? rawBody.chargeId;
  const chargesReportNum =
    rawChargeId === undefined || rawChargeId === null || rawChargeId === ""
      ? NaN
      : Number(rawChargeId);

  let patientId: number | null = null;
  let claimId: number | null = null;
  let ticketMetadata: Record<string, unknown> | undefined;
  if (Number.isFinite(chargesReportNum)) {
    ticketMetadata = { chargesReportDataId: chargesReportNum };
    try {
      const charge = await prisma.chargesReportData.findUnique({
        where: { Id: BigInt(chargesReportNum) },
        select: { PatientId: true, ClaimId: true },
      });
      patientId = charge?.PatientId ?? null;
      claimId = charge?.ClaimId ?? null;
    } catch {
      patientId = null;
      claimId = null;
    }
  }

  let ticketRow: Awaited<ReturnType<typeof TicketService.createSystemTicket>> | null = null;
  try {
    ticketRow = await TicketService.createSystemTicket(prisma, {
      createdById,
      patientId,
      claimId,
      metadata: ticketMetadata,
    });
  } catch (err) {
    throw new Error(`Failed to create system ticket: ${publicApiErrorDetail(err)}`);
  }
  const ticketId = ticketRow.Id;

  let upstream: Awaited<ReturnType<typeof fetch>>;
  try {
    console.log(
      `[TaskManagerBatch] Calling medicate availability service: chargeId=${Number.isFinite(chargesReportNum) ? chargesReportNum : "n/a"} endpoint=${endpoint} waitForCompletion=${opts.waitForCompletion === true}`,
    );
    upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(upstreamJson),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const failed = await TicketService.markFailed(prisma, ticketId, msg);
    throw Object.assign(new Error("Failed to reach medicate availability service"), {
      status: 502,
      ticket: TicketService.toPublic(failed),
      causeMessage: msg,
    });
  }

  const bodyText = await upstream.text();
  const contentType = upstream.headers.get("content-type") || "";

  let parsed: unknown = null;
  if (contentType.includes("application/json")) {
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      parsed = null;
    }
  }

  if (!upstream.ok) {
    const errMsg =
      parsed && typeof parsed === "object" && typeof (parsed as { message?: unknown }).message === "string"
        ? String((parsed as { message: string }).message)
        : bodyText.slice(0, 2000) || upstream.statusText || "Workflow start failed";
    const failed = await TicketService.markFailed(prisma, ticketId, errMsg);
    const ticket = TicketService.toPublic(failed);
    throw Object.assign(new Error(errMsg), {
      status: upstream.status,
      ticket,
      upstream: parsed ?? bodyText,
    });
  }

  const { temporalWorkflowId, temporalRunId } = extractTemporalIdsFromMediateResponse(parsed);
  console.log(
    `[TaskManagerBatch] Medicate availability accepted: chargeId=${Number.isFinite(chargesReportNum) ? chargesReportNum : "n/a"} status=${upstream.status} workflowId=${temporalWorkflowId ?? "n/a"} runId=${temporalRunId ?? "n/a"}`,
  );
  const attached = await TicketService.attachWorkflow(prisma, ticketId, temporalWorkflowId, temporalRunId);
  const ticketOut = TicketService.toPublic(attached);

  return {
    status: upstream.status,
    parsed,
    response:
      parsed && typeof parsed === "object"
        ? { ...(parsed as Record<string, unknown>), ticket: ticketOut }
        : { raw: bodyText, ticket: ticketOut },
  };
}

async function startNowForChargeRecord(
  full: ChargesReportData,
  user: AuthUser,
  opts: { waitForCompletion?: boolean } = {},
) {
  const chargeId = publicChargeId(full.Id);
  const createdById = Number(user.id);
  if (!Number.isFinite(createdById)) {
    throw new Error("Invalid session user id");
  }

  const medicaidBillingNumber =
    (full.PrimaryPolicyNo ?? full.SecondaryPolicyNo ?? "").toString().trim();
  const dateOfBirth = formatMmDdYyyy(full.DOB);
  const dos = formatMmDdYyyy(full.DosDate);
  const companyName = (full.InsuranceCompanyName ?? "").toString().trim();

  if (!medicaidBillingNumber || !dateOfBirth || !dos || !companyName) {
    throw new Error("Policy No, DOB, DOS, and Company Name are required to run availability check.");
  }

  const billingId = full.BillingID != null ? String(full.BillingID).trim() : "";
  if (!billingId) {
    throw new Error("This charge must have a Billing ID for the insurance policy step.");
  }

  console.log(
    `[TaskManagerBatch] Starting chargeId=${chargeId} billingId=${billingId} patientId=${full.PatientId ?? "n/a"} payer=${companyName}`,
  );

  const billingCharge = {
    BillingID: billingId,
    PatientId: full.PatientId != null ? full.PatientId : null,
    ChargePrimaryCompanyId: full.ChargePrimaryCompanyId ?? null,
    PrimaryInsuranceCompanyId: full.PrimaryInsuranceCompanyId ?? null,
    InsuranceCompanyId: full.InsuranceCompanyId ?? null,
    PrimaryPolicyNo: full.PrimaryPolicyNo ?? null,
    DosDate: full.DosDate ?? null,
    FirstName: full.FirstName ?? null,
    LastName: full.LastName ?? null,
    DOB: full.DOB ?? null,
    PrimaryPolicyHolderDOB: full.PrimaryPolicyHolderDOB ?? null,
    PatientPhone: full.PatientPhone ?? null,
  };

  const availability = await runMedicateAvailabilityProxyCore(
    {
      chargesReportDataId: chargeId,
      billingCharge,
      medicateSearch: {
        medicaidBillingNumber,
        dateOfBirth,
        fromDos: dos,
        toDos: dos,
        companyName,
      },
    },
    createdById,
    opts,
  );

  const availabilityJson = availability.response as Record<string, unknown>;

  await createChargeNoteForStartNow(chargeId, "Task Timeline", "Step: Started", user.email);
  const ticket = availabilityJson.ticket as Record<string, unknown> | undefined;
  if (ticket?.ticketNumber) {
    await createChargeNoteForStartNow(
      chargeId,
      "System Ticket",
      `ticketNumber=${ticket.ticketNumber}\nstatus=${ticket.status ?? ""}\nautomationStatus=${ticket.automationStatus ?? ""}`,
      user.email,
    ).catch(() => {});
  }
  await createChargeNoteForStartNow(
    chargeId,
    "Task Timeline",
    "Step: Availability Check (SUCCESS)",
    user.email,
  );

  const workflowId =
    typeof availabilityJson.workflowId === "string" ? availabilityJson.workflowId : "";
  const temporal =
    availabilityJson.temporal && typeof availabilityJson.temporal === "object"
      ? (availabilityJson.temporal as Record<string, unknown>)
      : null;
  const workflowUrl = typeof temporal?.workflowUrl === "string" ? temporal.workflowUrl : "";
  if (workflowId || workflowUrl) {
    await createChargeNoteForStartNow(
      chargeId,
      "Temporal",
      `workflowId=${workflowId}\nworkflowUrl=${workflowUrl}`,
      user.email,
    ).catch(() => {});
  }

  await prisma.chargesReportData.update({
    where: { Id: BigInt(chargeId) },
    data: {
      ReviewNeeded: true,
      ReviewComments: `Task started on ${new Date().toLocaleDateString()}`,
    },
  });

  console.log(`[TaskManagerBatch] Completed Start Now handoff for chargeId=${chargeId}`);

  return {
    chargeId,
    workflowId: workflowId || null,
    workflowUrl: workflowUrl || null,
    ticketNumber: ticket?.ticketNumber ?? null,
  };
}

type StartNowBatchResult = {
  chargeId: number;
  ok: boolean;
  workflowId?: string | null;
  workflowUrl?: string | null;
  ticketNumber?: unknown;
  error?: string;
};

type StartNowBatchJob = {
  id: string;
  status: "running" | "completed" | "failed";
  reasonCode: string;
  medicaidOnly: boolean;
  deniedOnly: boolean;
  waitForCompletion: boolean;
  continueOnError: boolean;
  requestedCount: number;
  processedCount: number;
  succeeded: number;
  failed: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  results: StartNowBatchResult[];
};

const startNowBatchJobs = new Map<string, StartNowBatchJob>();

async function runStartNowBatchSequentially(
  job: StartNowBatchJob,
  records: ChargesReportData[],
  user: AuthUser,
) {
  try {
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const chargeId = publicChargeId(record.Id);
      try {
        console.log(
          `[TaskManagerBatch] Processing ${index + 1}/${records.length}: jobId=${job.id} chargeId=${chargeId}`,
        );
        const started = await startNowForChargeRecord(record, user, {
          waitForCompletion: job.waitForCompletion,
        });
        job.results.push({ ok: true, ...started });
        job.succeeded += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `[TaskManagerBatch] Failed ${index + 1}/${records.length}: jobId=${job.id} chargeId=${chargeId} error=${message}`,
        );
        job.results.push({ chargeId, ok: false, error: message });
        job.failed += 1;
        await createChargeNoteForStartNow(
          chargeId,
          "Task Timeline",
          "Step: Availability Check (FAILED)",
          user.email,
        ).catch(() => {});
        if (!job.continueOnError) break;
      } finally {
        job.processedCount = job.results.length;
      }
    }

    job.status = job.failed === 0 ? "completed" : "failed";
    job.finishedAt = new Date().toISOString();
    console.log(
      `[TaskManagerBatch] Finished jobId=${job.id}: requested=${job.requestedCount} processed=${job.processedCount} succeeded=${job.succeeded} failed=${job.failed}`,
    );
  } catch (err) {
    job.status = "failed";
    job.error = publicApiErrorDetail(err);
    job.finishedAt = new Date().toISOString();
    console.error(`[TaskManagerBatch] Batch crashed jobId=${job.id}: ${job.error}`);
  }
}

// Proxy: medicate availability check (avoids browser CORS issues)
app.post("/api/medicate-availability-check", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const createdById = Number(user.id);
  if (!Number.isFinite(createdById)) {
    return res.status(401).json({ message: "Invalid session user id" });
  }

  try {
    const result = await runMedicateAvailabilityProxyCore((req.body ?? {}) as Record<string, unknown>, createdById);
    return res.status(result.status).json(result.response);
  } catch (err) {
    console.error("Error proxying /api/medicate-availability-check:", err);
    const e = err as Error & { status?: number; ticket?: unknown; upstream?: unknown; causeMessage?: string };
    const status = Number.isFinite(e.status) ? Number(e.status) : 500;
    const body: Record<string, unknown> = {
      message: e.message || "Failed to start medicate availability workflow",
    };
    if (e.ticket) body.ticket = e.ticket;
    if (e.upstream) body.upstream = e.upstream;
    if (e.causeMessage) body.error = e.causeMessage;
    return res.status(status).json(body);
  }
});

app.post("/api/task-manager/start-now-batch", async (req, res) => {
  const user = await getTaskManagerBatchOpenUser(req, res);
  if (!user) return;

  const reasonCode =
    typeof req.body?.reasonCode === "string" && req.body.reasonCode.trim()
      ? req.body.reasonCode.trim().toUpperCase()
      : "PR27";
  const medicaidOnly = req.body?.medicaidOnly !== false;
  const deniedOnly = req.body?.deniedOnly !== false;
  const continueOnError = req.body?.continueOnError !== false;
  const waitForCompletion = req.body?.waitForCompletion !== false;
  const limitRaw = req.body?.limit;
  const limitNum = Math.floor(Number(limitRaw));
  const limit =
    limitRaw !== undefined && limitRaw !== null && String(limitRaw).trim() !== "" && Number.isFinite(limitNum)
      ? Math.min(100, Math.max(1, limitNum))
      : 100;
  const dryRun = req.body?.dryRun === true;
  const background = req.body?.background !== false;

  const where: Prisma.ChargesReportDataWhereInput = {
    Deleted: "NO",
    ReasonCode1: reasonCode,
    ...(medicaidOnly ? { IsMedicaidCharge: true } : {}),
    ...(deniedOnly ? { Denial: "Yes" } : {}),
  };

  try {
    const records = await prisma.chargesReportData.findMany({
      where,
      orderBy: { Id: "desc" },
      take: limit,
    });

    console.log(
      `[TaskManagerBatch] Request received: reasonCode=${reasonCode} medicaidOnly=${medicaidOnly} deniedOnly=${deniedOnly} dryRun=${dryRun} background=${background} waitForCompletion=${waitForCompletion} count=${records.length}`,
    );

    if (dryRun) {
      console.log(
        `[TaskManagerBatch] Dry run only. No Temporal or Playwright workflows were started. chargeIds=${records
          .map((r) => publicChargeId(r.Id))
          .join(",")}`,
      );
      return res.json({
        ok: true,
        dryRun: true,
        reasonCode,
        medicaidOnly,
        deniedOnly,
        background,
        waitForCompletion,
        message: "Dry run only. No Temporal or Playwright workflows were started.",
        count: records.length,
        chargeIds: records.map((r) => publicChargeId(r.Id)),
      });
    }

    const job: StartNowBatchJob = {
      id: `start-now-batch-${crypto.randomUUID()}`,
      status: "running",
      reasonCode,
      medicaidOnly,
      deniedOnly,
      waitForCompletion,
      continueOnError,
      requestedCount: records.length,
      processedCount: 0,
      succeeded: 0,
      failed: 0,
      startedAt: new Date().toISOString(),
      results: [],
    };
    startNowBatchJobs.set(job.id, job);

    if (background) {
      console.log(
        `[TaskManagerBatch] Background job started: jobId=${job.id} requested=${records.length}`,
      );
      void runStartNowBatchSequentially(job, records, user);
      return res.status(202).json({
        ok: true,
        background: true,
        jobId: job.id,
        statusUrl: `/api/task-manager/start-now-batch/${job.id}`,
        reasonCode,
        medicaidOnly,
        deniedOnly,
        waitForCompletion,
        requestedCount: records.length,
        message: "Batch started. Records will run sequentially in the background.",
      });
    }

    await runStartNowBatchSequentially(job, records, user);

    return res.json({
      ok: job.failed === 0,
      background: false,
      jobId: job.id,
      reasonCode,
      medicaidOnly,
      deniedOnly,
      waitForCompletion,
      requestedCount: records.length,
      processedCount: job.processedCount,
      succeeded: job.succeeded,
      failed: job.failed,
      results: job.results,
    });
  } catch (err) {
    console.error("POST /api/task-manager/start-now-batch:", err);
    return res.status(500).json({
      message: "Failed to run Start Now batch",
      error: publicApiErrorDetail(err),
    });
  }
});

app.get("/api/task-manager/start-now-batch/:jobId", (req, res) => {
  const job = startNowBatchJobs.get(req.params.jobId);
  if (!job) {
    return res.status(404).json({ message: "Batch job not found. Jobs are kept in memory until the server restarts." });
  }
  return res.json({ ok: job.status === "completed", ...job });
});

// --- System Tickets ---
/**
 * POST /api/tickets
 * Manually create a new ticket. Available to admins (3) and managers (5).
 */
app.post("/api/tickets", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (user.positionId !== 3 && user.positionId !== 5) {
    return res.status(403).json({ message: "Only admins and managers can create tickets" });
  }
  const { patientId, claimId, subject, priority, description, assigneeIds } = req.body ?? {};
  const validPriority = ["High", "Medium", "Low"].includes(priority) ? priority : "Medium";
  const validSubject = subject ? String(subject).slice(0, 500) : null;
  try {
    const ticketNumber = `SYS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const result = await prisma.$queryRaw<{ Id: number }[]>`
      INSERT INTO dbo.SystemTicket
        (TicketNumber, Type, Source, ProcessType, Status, AutomationStatus, CreatedById, PatientId, ClaimId, Subject, Priority, Description, UpdatedAt)
      OUTPUT INSERTED.Id
      VALUES (
        ${ticketNumber}, N'SYSTEM', N'MANUAL', N'DENIAL_MANAGEMENT',
        N'WAITING_FOR_USER', N'MANUAL',
        ${Number(user.id)},
        ${patientId ? Number(patientId) : null},
        ${claimId ? Number(claimId) : null},
        ${validSubject},
        ${validPriority},
        ${description ? String(description).slice(0, 2000) : null},
        SYSUTCDATETIME()
      )
    `;
    const ticketId = result[0]?.Id;
    if (!ticketId) throw new Error("Ticket insert did not return an Id");

    // Assign users if provided
    if (Array.isArray(assigneeIds) && assigneeIds.length > 0) {
      const ids = assigneeIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
      if (ids.length > 0) {
        const authorName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || `User ${user.id}`;
        await TicketService.replaceAssignees(prisma, ticketId, ids, {
          reassignedById: Number(user.id),
          reassignedByName: authorName,
        });
      }
    }

    await TicketService.recordEvent(prisma, ticketId, "STATUS_CHANGED", {
      text: "Ticket created manually",
      authorId: Number(user.id),
      authorName: [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || `User ${user.id}`,
    });

    return res.status(201).json({ ok: true, ticketId, ticketNumber });
  } catch (e) {
    console.error("Error in POST /api/tickets:", e);
    return res.status(500).json({ message: "Failed to create ticket", error: publicApiErrorDetail(e, 400) });
  }
});

app.get("/api/tickets", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const limitRaw = typeof req.query.limit === "string" ? req.query.limit.trim() : "";
  const limitParsed = limitRaw ? Number(limitRaw) : 100;
  const limit = Number.isFinite(limitParsed)
    ? Math.min(Math.max(limitParsed, 1), 500)
    : 100;

  const userId = Number(user.id);
  const isAdmin = user.positionId === 3;
  const isManager = user.positionId === 5;
  const isBilling = user.positionId === 4;

  if (!isAdmin && !isManager && !isBilling) {
    return res.status(403).json({ message: "Access denied" });
  }

  try {
    await repairStuckAwaitingManagerHandoffs();

    let assigneeTicketIds: number[] = [];

    if (isManager || isBilling) {
      if (!Number.isFinite(userId)) {
        return res.status(403).json({ message: "Invalid user access" });
      }

      const aRows = await prisma.$queryRaw<{ TicketId: number }[]>`
        SELECT DISTINCT TicketId
        FROM dbo.SystemTicketAssignee
        WHERE UserId = ${userId}
      `;

      assigneeTicketIds = (aRows ?? [])
        .map((r) => Number(r.TicketId))
        .filter((n) => Number.isFinite(n));
    }

    const rows = await prisma.systemTicket.findMany({
      take: limit,
      where: isAdmin
        ? undefined
        : assigneeTicketIds.length
          ? { Id: { in: assigneeTicketIds } }
          : { Id: { in: [-1] } },
      orderBy: { CreatedAt: "desc" },
    });

    const ticketIds = rows.map((r) => r.Id);
    const assigneesByTicket = new Map<number, number[]>();

    if (ticketIds.length) {
      const allAssignees = await prisma.$queryRaw<
        { TicketId: number; UserId: number }[]
      >`
        SELECT TicketId, UserId
        FROM dbo.SystemTicketAssignee
        WHERE TicketId IN (${Prisma.join(ticketIds)})
      `;

      for (const ar of allAssignees ?? []) {
        const ticketId = Number(ar.TicketId);
        const assignedUserId = Number(ar.UserId);

        if (!Number.isFinite(ticketId) || !Number.isFinite(assignedUserId)) continue;

        const current = assigneesByTicket.get(ticketId) ?? [];
        current.push(assignedUserId);
        assigneesByTicket.set(ticketId, current);
      }
    }

    const createdByUserIds = rows
      .map((r) => Number(r.CreatedById))
      .filter((n) => Number.isFinite(n));

    const assigneeUserIds = rows.flatMap((r) => assigneesByTicket.get(r.Id) ?? []);

    const byId = await loadUserDisplayMap([
      ...createdByUserIds,
      ...assigneeUserIds,
    ]);

    return res.json({
      data: rows.map((r) => {
        const pub = TicketService.toPublic(r);

        const createdBy = pub.createdById
          ? byId.get(pub.createdById) ?? null
          : null;

        const assigneeIds = (assigneesByTicket.get(r.Id) ?? []).filter((n) =>
          Number.isFinite(n),
        );

        const assignedUsers = assigneeIds
          .map((id) => byId.get(id))
          .filter(Boolean);

        const assignedTo = assignedUsers[0] ?? null;

        return {
          ...pub,
          createdBy,
          assignedTo,
          assignedUsers,
        };
      }),
    });
  } catch (err) {
    console.error("Error in GET /api/tickets:", err);

    return res.status(500).json({
      message: "Failed to load tickets",
      error: publicApiErrorDetail(err),
    });
  }
});


async function canAccessTicket(user: AuthUser, ticketId: number): Promise<boolean> {
  // Admins (PositionId==3) can view all tickets.
  if (user.positionId === 3 || user.role === "Admin") return true;
  const userId = Number(user.id);
  if (!Number.isFinite(userId)) return false;

  const ticket = await prisma.systemTicket.findUnique({
    where: { Id: ticketId },
    select: { CreatedById: true },
  });
  if (!ticket) return false;
  if (ticket.CreatedById === userId) return true;

  try {
    const csvRows = await prisma.$queryRaw<{ ok: number }[]>`
      SELECT TOP 1 1 as ok
      FROM dbo.SystemTicket
      WHERE Id = ${ticketId}
        AND ManagerIdsCsv IS NOT NULL
        AND ',' + REPLACE(REPLACE(LTRIM(RTRIM(ManagerIdsCsv)), ' ', ''), ',', ',') + ','
            LIKE '%,' + CAST(${userId} AS VARCHAR(20)) + ',%'
    `;
    if (Boolean(csvRows?.[0]?.ok)) return true;
  } catch {
    // ignore
  }

  // If assignment table exists, allow assignees to view.
  try {
    const assigneeRows = await prisma.$queryRaw<{ hasRow: number }[]>`
      SELECT TOP 1 1 as hasRow FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId} AND UserId = ${userId}
    `;
    return Boolean(assigneeRows?.[0]?.hasRow);
  } catch {
    return false;
  }
}

/** Managers (PositionId 5), practice admins (PositionId 3), or role Admin may reassign tickets they can already access. */
function canReassignSystemTicket(user: AuthUser): boolean {
  return user.positionId === 5 || user.positionId === 3 || user.role === "Admin";
}

/** Must be registered before `GET /api/tickets/:id` or Express treats `writeoff-approvers` as an id. */
app.get("/api/tickets/writeoff-approvers", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (!canReassignSystemTicket(user)) return res.status(403).json({ message: "Forbidden" });
  try {
    const data = await loadAdminApproversForWriteOff(prisma);
    return res.json({ data });
  } catch (err) {
    console.error("Error in GET /api/tickets/writeoff-approvers:", err);
    return res.status(500).json({ message: "Failed to load write-off approvers" });
  }
});

/** All tickets in WRITE_OFF (admin queue). Must be before `GET /api/tickets/:id`. */
app.get("/api/tickets/pending-writeoffs", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (!canAccessWriteOffAdminQueue(user)) return res.status(403).json({ message: "Forbidden" });

  const viewerId = Number(user.id);
  if (!Number.isFinite(viewerId) || viewerId < 1) return res.status(401).json({ message: "Unauthenticated" });

  try {
    const rows = await prisma.systemTicket.findMany({
      where: { Status: "WRITE_OFF" },
      orderBy: { UpdatedAt: "desc" },
      take: 300,
    });

    const userIds = new Set<number>();
    for (const r of rows) {
      const cb = Number(r.CreatedById);
      if (Number.isFinite(cb) && cb > 0) userIds.add(cb);
      const meta = parseTicketMetaObject(r.Metadata);
      for (const aid of parseWriteOffApproverIdsFromMeta(meta)) userIds.add(aid);
      const rid = Number(meta.writeOffRequestedByUserId);
      if (Number.isFinite(rid) && rid > 0) userIds.add(rid);
    }

    const byId = await loadUserDisplayMap(Array.from(userIds));

    const data = rows.map((row) => {
      const pub = TicketService.toPublic(row);
      const meta = parseTicketMetaObject(row.Metadata);
      const approverIds = parseWriteOffApproverIdsFromMeta(meta);
      const writeOffApproverUserId = approverIds.length === 1 ? approverIds[0]! : null;
      const reqById = Number(meta.writeOffRequestedByUserId);
      const requestedByUserId = Number.isFinite(reqById) && reqById > 0 ? reqById : null;
      const requestedByName =
        typeof meta.writeOffRequestedByName === "string" && meta.writeOffRequestedByName.trim()
          ? meta.writeOffRequestedByName.trim()
          : requestedByUserId
            ? (byId.get(requestedByUserId)?.name ?? null)
            : null;
      const requestedAt =
        typeof meta.writeOffRequestedAt === "string" && meta.writeOffRequestedAt.trim()
          ? meta.writeOffRequestedAt.trim()
          : null;
      const approverName =
        approverIds.length > 0
          ? approverIds.map((uid) => byId.get(uid)?.name ?? `User #${uid}`).join(", ")
          : null;

      const canViewerApprove = approverIds.length > 0 && approverIds.includes(viewerId);
      const canViewerReject =
        canViewerApprove || canAccessWriteOffAdminQueue(user);

      return {
        ...pub,
        writeOffApproverUserIds: approverIds,
        writeOffApproverUserId,
        writeOffApproverName: approverName,
        writeOffRequestedByUserId: requestedByUserId,
        writeOffRequestedByName: requestedByName,
        writeOffRequestedAt: requestedAt,
        canViewerApprove,
        canViewerReject,
      };
    });

    return res.json({ data });
  } catch (err) {
    console.error("Error in GET /api/tickets/pending-writeoffs:", err);
    return res.status(500).json({ message: "Failed to load pending write-offs" });
  }
});

app.get("/api/tickets/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
  if (!row) return res.status(404).json({ message: "Ticket not found" });

  const statusNorm = normalizeLegacyTicketStatus(row.Status);
  if (
    (statusNorm === "WAITING_FOR_USER" || statusNorm === "ESCALATED") &&
    (row.AutomationStatus === "AWAITING_MANAGER_REVIEW" || row.AutomationStatus === "COMPLETED") &&
    row.TemporalWorkflowId
  ) {
    try {
      const assigneeCount = await prisma.systemTicketAssignee.count({ where: { TicketId: id } });
      if (assigneeCount === 0) {
        await TicketService.ensureManagerHandoffAssignees(prisma, id, ticketManagerPositionIdsFromEnv());
      }
    } catch (e) {
      console.warn("[Tickets] GET /api/tickets/:id handoff repair:", (e as Error)?.message ?? String(e));
    }
  }

  const createdById = Number(row.CreatedById);
  // Assigned users are tracked via dbo.SystemTicketAssignee (many-to-many queue style).
  // AssignedToId may be null, so prefer this list for UI display.
  let assigneeRows: { UserId: number; LastActivityAt: Date | null; EscalatedAt: Date | null }[] = [];
  try {
    assigneeRows = await prisma.$queryRaw<
      { UserId: number; LastActivityAt: Date | null; EscalatedAt: Date | null }[]
    >`
      SELECT UserId, LastActivityAt, EscalatedAt
      FROM dbo.SystemTicketAssignee
      WHERE TicketId = ${id}
    `;
  } catch {
    try {
      const basic = await prisma.$queryRaw<{ UserId: number }[]>`
        SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${id}
      `;
      assigneeRows = (basic ?? []).map((r) => ({
        UserId: Number((r as { UserId: number }).UserId),
        LastActivityAt: null,
        EscalatedAt: null,
      }));
    } catch {
      assigneeRows = [];
    }
  }

  const tableUserIds = assigneeRows.map((r) => Number(r.UserId)).filter((n) => Number.isFinite(n));
  let assignedUserIds = tableUserIds.slice();

  // Also merge denormalized CSV if present (some scripts populate ManagerIdsCsv).
  const csv = String(
    (row as SystemTicket & { ManagerIdsCsv?: string | null }).ManagerIdsCsv ?? "",
  ).trim();
  const csvIds = csv
    ? csv
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n))
    : [];
  assignedUserIds = Array.from(new Set([...assignedUserIds, ...csvIds]));

  const viewerId = Number(user.id);
  if (Number.isFinite(viewerId) && viewerId > 0 && tableUserIds.includes(viewerId)) {
    void TicketService.touchAssigneeActivity(prisma, id, viewerId).catch(() => undefined);
  }

  const byId = await loadUserDisplayMap([createdById, ...assignedUserIds].filter((n) => Number.isFinite(n)));

  let metadataForClient: string | null = null;
  let descriptionForClient: string | null = null;
  try {
    const mRows = await prisma.$queryRaw<{ Metadata: string | null; Description: string | null }[]>`
      SELECT Metadata, Description FROM dbo.SystemTicket WHERE Id = ${id}
    `;
    metadataForClient = mRows?.[0]?.Metadata ?? null;
    descriptionForClient = mRows?.[0]?.Description ?? null;
  } catch {
    metadataForClient = (row as { Metadata?: string | null }).Metadata ?? null;
    descriptionForClient = null;
  }

  return res.json({
    ...row,
    Status: normalizeLegacyTicketStatus(row.Status),
    Metadata: metadataForClient,
    MetadataJson: metadataForClient,
    Description: descriptionForClient,
    createdBy: Number.isFinite(createdById) ? byId.get(createdById) ?? null : null,
    assignedTo: assignedUserIds.length ? byId.get(assignedUserIds[0]!) ?? null : null,
    assignedUsers: assignedUserIds
      .map((uid) => {
        const info = byId.get(uid);
        if (!info) return null;
        const meta = assigneeRows.find((ar) => ar.UserId === uid);
        return {
          ...info,
          assigneeEscalated: Boolean(meta?.EscalatedAt),
          escalatedAt: meta?.EscalatedAt ? meta.EscalatedAt.toISOString() : null,
          lastActivityAt: meta?.LastActivityAt != null ? meta.LastActivityAt.toISOString() : null,
        };
      })
      .filter(Boolean),
  });
});

app.get("/api/tickets/:id/history", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const rows = await prisma.systemTicketEvent.findMany({
    where: { TicketId: id },
    orderBy: { CreatedAt: "asc" },
  });
  return res.json(rows);
});

// Active users for reassignment picker (managers / admins with ticket access only).
app.get("/api/tickets/:id/candidate-assignees", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  if (!canReassignSystemTicket(user)) return res.status(403).json({ message: "Forbidden" });
  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

  try {
    // Empty search: list everyone (capped) so the picker is populated by default. With `q`, filter by name fields.
    // POST /assign still requires an active, non-hidden target user.
    const rows = await prisma.pZ_User.findMany({
      where:
        q.length > 0
          ? {
              OR: [
                { FirstName: { contains: q } },
                { LastName: { contains: q } },
                { UserName: { contains: q } },
                { Email: { contains: q } },
              ],
            }
          : {},
      select: { Id: true, FirstName: true, LastName: true, UserName: true, Email: true, Active: true, IsHide: true },
      take: 300,
      orderBy: [{ Active: "desc" }, { LastName: "asc" }, { FirstName: "asc" }, { Id: "asc" }],
    });

    const data = rows.map((u) => {
      const name = [u.FirstName, u.LastName].filter(Boolean).join(" ").trim();
      const hidden = u.IsHide === true;
      const assignable = u.Active === true && !hidden;
      return {
        id: u.Id,
        name: name || u.UserName || u.Email || `User ${u.Id}`,
        userName: u.UserName ?? null,
        email: u.Email ?? null,
        active: u.Active === true,
        assignable,
      };
    });

    return res.json({ data });
  } catch (err) {
    console.error("Error in GET /api/tickets/:id/candidate-assignees:", err);
    return res.status(500).json({ message: "Failed to load users" });
  }
});

app.post("/api/tickets/:id/assign", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  if (!canReassignSystemTicket(user)) return res.status(403).json({ message: "Forbidden" });
  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const body = (req.body ?? {}) as { assigneeUserId?: unknown; assigneeUserIds?: unknown };

  // Accept either a single assigneeUserId or an array assigneeUserIds.
  let assigneeIds: number[] = [];
  if (Array.isArray(body.assigneeUserIds)) {
    assigneeIds = body.assigneeUserIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  } else if (body.assigneeUserId !== undefined) {
    const single = Number(body.assigneeUserId);
    if (Number.isFinite(single) && single > 0) assigneeIds = [single];
  }
  if (assigneeIds.length === 0) {
    return res.status(400).json({ message: "At least one valid assignee user ID is required." });
  }

  // Verify all target users exist, are active, and not hidden.
  const targets = await prisma.pZ_User.findMany({
    where: {
      Id: { in: assigneeIds },
      Active: true,
      OR: [{ IsHide: null }, { IsHide: false }],
    },
    select: { Id: true },
  });
  if (targets.length !== assigneeIds.length) {
    return res.status(400).json({ message: "One or more users were not found or are not eligible for assignment." });
  }

  const ticketRow = await prisma.systemTicket.findUnique({ where: { Id: id }, select: { Id: true } });
  if (!ticketRow) return res.status(404).json({ message: "Ticket not found" });

  const authorId = Number(user.id);
  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    (Number.isFinite(authorId) ? `User ${authorId}` : "User");

  const rawBody: unknown = req.body;
  const description =
    rawBody !== null &&
    typeof rawBody === "object" &&
    "description" in rawBody &&
    typeof (rawBody as { description: unknown }).description === "string"
      ? (rawBody as { description: string }).description.trim()
      : "";

  try {
    await TicketService.replaceAssignees(prisma, id, assigneeIds, {
      reassignedById: Number.isFinite(authorId) ? authorId : 0,
      reassignedByName: authorName,
    });

    // Set default priority to Medium if not already set.
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket
      SET Priority = COALESCE(Priority, 'Medium'), UpdatedAt = SYSUTCDATETIME()
      WHERE Id = ${id}
    `;

    // If a description was provided, persist it on the ticket and record a timeline note.
    if (description) {
      await prisma.$executeRaw`
        UPDATE dbo.SystemTicket SET Description = ${description}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
      `;
      await TicketService.recordEvent(prisma, id, "MANAGER_NOTE", {
        text: description,
        authorId: Number.isFinite(authorId) ? authorId : null,
        authorName,
        source: "ASSIGNMENT_DESCRIPTION",
      });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("Error in POST /api/tickets/:id/assign:", err);
    return res.status(500).json({ message: "Failed to reassign ticket", error: publicApiErrorDetail(err) });
  }
});

/**
 * Generates an AI description for a ticket and saves it to SystemTicket.Description.
 * Skips if description is already set. Non-throwing — logs errors instead.
 */
async function generateAndSaveTicketDescription(ticketId: number): Promise<void> {
  try {
    // Skip if already has a description.
    const existing = await prisma.$queryRaw<{ Description: string | null }[]>`
      SELECT Description FROM dbo.SystemTicket WHERE Id = ${ticketId}
    `;
    if (existing?.[0]?.Description) return;

    // Fetch ticket + charge details.
    const ticket = await prisma.systemTicket.findUnique({
      where: { Id: ticketId },
      select: { Id: true, PatientId: true, ClaimId: true, Metadata: true },
    });
    if (!ticket) return;

    let chargeInfo: {
      PatientName?: string | null;
      CptCode?: string | null;
      Description?: string | null;
      InsuranceCompanyName?: string | null;
      ReasonCode1?: string | null;
      ReasonCodeDescription?: string | null;
      ChargeAmount?: number | null;
      DenialAmount?: number | null;
      DosDate?: Date | null;
    } | null = null;

    try {
      const meta = ticket.Metadata ? (JSON.parse(ticket.Metadata) as Record<string, unknown>) : null;
      const crdId = meta?.chargesReportDataId != null ? Number(meta.chargesReportDataId) : null;
      if (crdId && Number.isFinite(crdId)) {
        const rows = await prisma.$queryRaw<any[]>`
          SELECT TOP 1 PatientName, CptCode, Description, InsuranceCompanyName,
                       ReasonCode1, ReasonCodeDescription, ChargeAmount, DenialAmount, DosDate
          FROM dbo.ChargesReportData WHERE Id = ${crdId}
        `;
        chargeInfo = rows[0] ?? null;
      }
    } catch {
      chargeInfo = null;
    }

    const lines: string[] = [];
    if (chargeInfo?.PatientName) lines.push(`Patient: ${chargeInfo.PatientName}`);
    if (chargeInfo?.CptCode) lines.push(`CPT Code: ${chargeInfo.CptCode}${chargeInfo.Description ? ` – ${chargeInfo.Description}` : ""}`);
    if (chargeInfo?.DosDate) lines.push(`Date of Service: ${new Date(chargeInfo.DosDate).toLocaleDateString("en-US")}`);
    if (chargeInfo?.InsuranceCompanyName) lines.push(`Payer: ${chargeInfo.InsuranceCompanyName}`);
    if (chargeInfo?.ReasonCode1) lines.push(`Denial Reason: ${chargeInfo.ReasonCode1}${chargeInfo.ReasonCodeDescription ? ` – ${chargeInfo.ReasonCodeDescription}` : ""}`);
    if (chargeInfo?.ChargeAmount != null) lines.push(`Charge Amount: $${Number(chargeInfo.ChargeAmount).toFixed(2)}`);
    if (chargeInfo?.DenialAmount != null) lines.push(`Denied Amount: $${Number(chargeInfo.DenialAmount).toFixed(2)}`);

    const contextBlock = lines.length > 0 ? lines.join("\n") : "No charge details available.";

    const systemPrompt =
      "You are a medical billing specialist helping a denial management team. " +
      "Write a clear, professional ticket description (2–4 sentences, under 200 words) that summarises the denial case " +
      "and suggests the primary next action. Do not include any patient PHI beyond what is given.";

    const userPrompt =
      `Generate a ticket description for this denial management case:\n\n${contextBlock}\n\n` +
      `Write a professional summary that explains what the ticket is about and what should be done next.`;

    const description = await callLlmText(systemPrompt, userPrompt);
    if (!description) return;

    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET Description = ${description}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${ticketId}
    `;
    console.log(`[Tickets] Auto-generated description for ticket ${ticketId}`);
  } catch (e) {
    console.warn(`[Tickets] generateAndSaveTicketDescription(${ticketId}):`, (e as Error)?.message ?? String(e));
  }
}

/**
 * POST /api/tickets/:id/generate-description
 * Uses the active LLM settings to generate a professional ticket description
 * from the charge/denial details linked to the ticket.
 */
app.post("/api/tickets/:id/generate-description", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const ticket = await prisma.systemTicket.findUnique({
    where: { Id: id },
    select: { Id: true, PatientId: true, ClaimId: true, Metadata: true, Status: true },
  });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });

  // Pull charge details from ChargesReportData via the stored chargesReportDataId.
  let chargeInfo: {
    PatientName?: string | null;
    CptCode?: string | null;
    Description?: string | null;
    InsuranceCompanyName?: string | null;
    ReasonCode1?: string | null;
    ReasonCodeDescription?: string | null;
    ChargeAmount?: number | null;
    DenialAmount?: number | null;
    DosDate?: Date | null;
  } | null = null;

  try {
    const meta = ticket.Metadata ? (JSON.parse(ticket.Metadata) as Record<string, unknown>) : null;
    const crdId = meta?.chargesReportDataId != null ? Number(meta.chargesReportDataId) : null;
    if (crdId && Number.isFinite(crdId)) {
      const rows = await prisma.$queryRaw<any[]>`
        SELECT TOP 1 PatientName, CptCode, Description, InsuranceCompanyName,
                     ReasonCode1, ReasonCodeDescription, ChargeAmount, DenialAmount, DosDate
        FROM dbo.ChargesReportData WHERE Id = ${crdId}
      `;
      chargeInfo = rows[0] ?? null;
    }
  } catch {
    chargeInfo = null;
  }

  const lines: string[] = [];
  if (chargeInfo?.PatientName) lines.push(`Patient: ${chargeInfo.PatientName}`);
  if (chargeInfo?.CptCode) lines.push(`CPT Code: ${chargeInfo.CptCode}${chargeInfo.Description ? ` – ${chargeInfo.Description}` : ""}`);
  if (chargeInfo?.DosDate) lines.push(`Date of Service: ${new Date(chargeInfo.DosDate).toLocaleDateString("en-US")}`);
  if (chargeInfo?.InsuranceCompanyName) lines.push(`Payer: ${chargeInfo.InsuranceCompanyName}`);
  if (chargeInfo?.ReasonCode1) lines.push(`Denial Reason: ${chargeInfo.ReasonCode1}${chargeInfo.ReasonCodeDescription ? ` – ${chargeInfo.ReasonCodeDescription}` : ""}`);
  if (chargeInfo?.ChargeAmount != null) lines.push(`Charge Amount: $${Number(chargeInfo.ChargeAmount).toFixed(2)}`);
  if (chargeInfo?.DenialAmount != null) lines.push(`Denied Amount: $${Number(chargeInfo.DenialAmount).toFixed(2)}`);

  const contextBlock = lines.length > 0 ? lines.join("\n") : "No charge details available.";

  const systemPrompt =
    "You are a medical billing specialist helping a denial management team. " +
    "Write a clear, professional ticket description (2–4 sentences, under 200 words) that summarises the denial case " +
    "and suggests the primary next action. Do not include any patient PHI beyond what is given.";

  const userPrompt =
    `Generate a ticket description for this denial management case:\n\n${contextBlock}\n\n` +
    `Write a professional summary that explains what the ticket is about and what should be done next.`;

  try {
    const description = await callLlmText(systemPrompt, userPrompt);
    return res.json({ description });
  } catch (err) {
    console.error("Error in POST /api/tickets/:id/generate-description:", err);
    return res.status(500).json({ message: "Failed to generate description", error: publicApiErrorDetail(err, 400) });
  }
});

function parseTicketMetaObject(json: string | null | undefined): Record<string, unknown> {
  try {
    if (!json) return {};
    const p = JSON.parse(json);
    if (p && typeof p === "object" && !Array.isArray(p)) return p as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  return {};
}

/** Eligible write-off approver user ids from metadata (multi + legacy single). */
function parseWriteOffApproverIdsFromMeta(meta: Record<string, unknown>): number[] {
  const fromArr = meta.writeOffApproverUserIds;
  if (Array.isArray(fromArr)) {
    const nums = fromArr.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
    return Array.from(new Set(nums)).sort((a, b) => a - b);
  }
  const single = Number(meta.writeOffApproverUserId);
  if (Number.isFinite(single) && single > 0) return [single];
  return [];
}

/** Merge write-off request fields into ticket metadata (pending approvers). */
function mergeWriteOffRequestMetadata(
  existingJson: string | null | undefined,
  opts: { approverUserIds: number[]; byUserId: number; byName: string; requestNote?: string },
): string {
  const meta = parseTicketMetaObject(existingJson);
  const sorted = Array.from(new Set(opts.approverUserIds.filter((n) => Number.isFinite(n) && n > 0))).sort(
    (a, b) => a - b,
  );
  meta.writeOffApproverUserIds = sorted;
  delete meta.writeOffApproverUserId;
  meta.writeOffRequestedAt = new Date().toISOString();
  meta.writeOffRequestedByUserId = opts.byUserId;
  meta.writeOffRequestedByName = opts.byName;
  const rn = typeof opts.requestNote === "string" ? opts.requestNote.trim().slice(0, 4000) : "";
  if (rn.length > 0) meta.writeOffRequestNote = rn;
  else delete meta.writeOffRequestNote;
  delete meta.writeOffApprovedAt;
  delete meta.writeOffApprovedByUserId;
  delete meta.writeOffOutcome;
  delete meta.writeOffRejectedAt;
  delete meta.writeOffRejectedByUserId;
  delete meta.writeOffRejectedByName;
  delete meta.writeOffRejectReason;
  return JSON.stringify(meta);
}

/** Clear pending write-off request and record rejection audit fields. */
function mergeWriteOffRejectMetadata(
  existingJson: string | null | undefined,
  opts: { byUserId: number; byName: string; reason?: string },
): string {
  const meta = parseTicketMetaObject(existingJson);
  delete meta.writeOffApproverUserId;
  delete meta.writeOffApproverUserIds;
  delete meta.writeOffRequestNote;
  delete meta.writeOffRequestedAt;
  delete meta.writeOffRequestedByUserId;
  delete meta.writeOffRequestedByName;
  delete meta.writeOffApprovedAt;
  delete meta.writeOffApprovedByUserId;
  meta.writeOffRejectedAt = new Date().toISOString();
  meta.writeOffRejectedByUserId = opts.byUserId;
  meta.writeOffRejectedByName = opts.byName;
  const r = typeof opts.reason === "string" ? opts.reason.trim().slice(0, 2000) : "";
  if (r.length > 0) meta.writeOffRejectReason = r;
  else delete meta.writeOffRejectReason;
  meta.writeOffOutcome = "rejected";
  return JSON.stringify(meta);
}

/** Practice admins (PositionId 3) or global Admin role — write-off queue & reject (any ticket). */
function canAccessWriteOffAdminQueue(user: AuthUser): boolean {
  return user.positionId === 3 || user.role === "Admin";
}

/** Merge closure note into `SystemTicket.Metadata` JSON (COMPLETED / "Closed" flow). */
function mergeSystemTicketMetadataWithClosureNote(
  existingJson: string | null | undefined,
  note: string,
  closedBy: string,
): string {
  let meta: Record<string, unknown> = {};
  try {
    if (existingJson) {
      const p = JSON.parse(existingJson);
      if (p && typeof p === "object" && !Array.isArray(p)) meta = { ...(p as Record<string, unknown>) };
    }
  } catch {
    /* invalid JSON — start fresh */
  }
  if (note.length > 0) {
    meta.closureNote = note;
    meta.closureNoteAt = new Date().toISOString();
    meta.closureNoteBy = closedBy;
  } else {
    delete meta.closureNote;
    delete meta.closureNoteAt;
    delete meta.closureNoteBy;
  }
  return JSON.stringify(meta);
}

/** Managers / admins: set ticket lifecycle status (and optionally automation detail). */
async function handleTicketStatusUpdate(req: Request, res: Response) {
  const user = await requireAuth(req, res);
  if (!user) return;
  if (!canReassignSystemTicket(user)) return res.status(403).json({ message: "Forbidden" });

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const body = (req.body ?? {}) as {
    status?: unknown;
    automationStatus?: unknown;
    closureNote?: unknown;
    writeOffApproverUserId?: unknown;
    writeOffApproverUserIds?: unknown;
    writeOffRequestNote?: unknown;
  };
  const nextStatus = typeof body.status === "string" ? body.status.trim() : "";
  if (!nextStatus || !TICKET_LIFECYCLE_STATUS_SET.has(nextStatus)) {
    return res.status(400).json({ message: "Invalid status", allowed: TICKET_LIFECYCLE_STATUSES });
  }

  let nextAutomation: string | null | undefined = undefined;
  if (body.automationStatus !== undefined && body.automationStatus !== null) {
    const a = typeof body.automationStatus === "string" ? body.automationStatus.trim() : "";
    if (!a || a.length > 50) {
      return res.status(400).json({ message: "automationStatus must be 1–50 characters when provided" });
    }
    nextAutomation = a;
  }

  const authorId = Number(user.id);
  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    (Number.isFinite(authorId) ? `User ${authorId}` : "User");

  const hasClosureKey = "closureNote" in body && typeof body.closureNote === "string";
  const closureTrimmed = hasClosureKey ? String(body.closureNote).trim().slice(0, 4000) : "";
  const applyClosureMetadata = nextStatus === "COMPLETED" && hasClosureKey;

  try {
    const ticketRows = await prisma.$queryRaw<
      { Status: string; AutomationStatus: string; Metadata: string | null }[]
    >`
      SELECT Status, AutomationStatus, Metadata FROM dbo.SystemTicket WHERE Id = ${id}
    `;
    const ticket = ticketRows?.[0];
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    if (normalizeLegacyTicketStatus(ticket.Status) === "WRITE_OFF" && nextStatus === "COMPLETED") {
      return res.status(400).json({
        message: 'Use "Approve write-off" on the ticket detail page to complete a write-off.',
      });
    }

    let writeOffApproverIdsForMeta: number[] | undefined;
    if (nextStatus === "WRITE_OFF") {
      let ids: number[] = [];
      if (Array.isArray(body.writeOffApproverUserIds)) {
        ids = (body.writeOffApproverUserIds as unknown[])
          .map((x) => Number(x))
          .filter((n) => Number.isFinite(n) && n > 0);
      } else if (body.writeOffApproverUserId !== undefined) {
        const n = Number(body.writeOffApproverUserId);
        if (Number.isFinite(n) && n > 0) ids = [n];
      }
      ids = Array.from(new Set(ids)).sort((a, b) => a - b);
      if (ids.length === 0) {
        return res.status(400).json({
          message:
            "writeOffApproverUserIds (non-empty array) or writeOffApproverUserId is required when status is WRITE_OFF",
        });
      }
      const approvers = await loadAdminApproversForWriteOff(prisma);
      const valid = new Set(approvers.map((a) => a.id));
      if (!ids.every((uid) => valid.has(uid))) {
        return res.status(400).json({ message: "One or more selected users are not eligible write-off approvers" });
      }
      writeOffApproverIdsForMeta = ids;
    }

    const resolvedAutomation = nextAutomation !== undefined ? nextAutomation : ticket.AutomationStatus;
    const mergedMetaClosure =
      applyClosureMetadata
        ? mergeSystemTicketMetadataWithClosureNote(ticket.Metadata, closureTrimmed, authorName)
        : undefined;
    const writeOffRequestNoteRaw =
      typeof body.writeOffRequestNote === "string" ? body.writeOffRequestNote.trim().slice(0, 4000) : "";
    const mergedMetaWriteOff =
      nextStatus === "WRITE_OFF" && writeOffApproverIdsForMeta !== undefined
        ? mergeWriteOffRequestMetadata(ticket.Metadata, {
            approverUserIds: writeOffApproverIdsForMeta,
            byUserId: Number.isFinite(authorId) ? authorId : 0,
            byName: authorName,
            requestNote: writeOffRequestNoteRaw.length > 0 ? writeOffRequestNoteRaw : undefined,
          })
        : undefined;
    const mergedMeta = mergedMetaClosure ?? mergedMetaWriteOff;

    const statusAutoUnchanged =
      ticket.Status === nextStatus && ticket.AutomationStatus === resolvedAutomation;
    const curMeta = ticket.Metadata ?? "";
    const metaChanged = mergedMeta !== undefined && mergedMeta !== curMeta;

    if (statusAutoUnchanged) {
      if (metaChanged) {
        await prisma.$executeRaw`
          UPDATE dbo.SystemTicket SET Metadata = ${mergedMeta}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
        `;
        const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
        return res.json({ ok: true, ticket: row });
      }
      const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
      return res.json({ ok: true, unchanged: true, ticket: row });
    }

    await prisma.systemTicket.update({
      where: { Id: id },
      data: { Status: nextStatus, AutomationStatus: resolvedAutomation },
    });
    if (mergedMeta !== undefined) {
      await prisma.$executeRaw`
        UPDATE dbo.SystemTicket SET Metadata = ${mergedMeta}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
      `;
    }

    await TicketService.recordTimelineStatusChange(
      prisma,
      id,
      { Status: ticket.Status, AutomationStatus: ticket.AutomationStatus },
      { Status: nextStatus, AutomationStatus: resolvedAutomation },
      {
        reason: nextStatus === "WRITE_OFF" ? "write_off_requested" : "manual_status_update",
        actorName: authorName,
        closureNote: applyClosureMetadata && closureTrimmed.length > 0 ? closureTrimmed : null,
        writeOffApproverUserId: null,
        writeOffApproverUserIds: nextStatus === "WRITE_OFF" ? writeOffApproverIdsForMeta ?? null : null,
        writeOffRequestNote:
          nextStatus === "WRITE_OFF" && writeOffRequestNoteRaw.length > 0 ? writeOffRequestNoteRaw : null,
      },
    );

    const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
    return res.json({ ok: true, ticket: row });
  } catch (err) {
    console.error("Error in /api/tickets/:id/status:", err);
    return res.status(500).json({ message: "Failed to update status", error: publicApiErrorDetail(err) });
  }
}

app.patch("/api/tickets/:id/status", handleTicketStatusUpdate);
app.post("/api/tickets/:id/status", handleTicketStatusUpdate);

/** Only the metadata-designated approver may complete a WRITE_OFF ticket (→ COMPLETED). */
app.post("/api/tickets/:id/writeoff/approve", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const viewerId = Number(user.id);
  if (!Number.isFinite(viewerId) || viewerId < 1) return res.status(401).json({ message: "Unauthenticated" });

  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    `User ${viewerId}`;

  try {
    const ticketRows = await prisma.$queryRaw<
      { Status: string; AutomationStatus: string; Metadata: string | null }[]
    >`
      SELECT Status, AutomationStatus, Metadata FROM dbo.SystemTicket WHERE Id = ${id}
    `;
    const ticket = ticketRows?.[0];
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    if (normalizeLegacyTicketStatus(ticket.Status) !== "WRITE_OFF") {
      return res.status(400).json({ message: "This ticket is not pending write-off approval" });
    }

    const meta = parseTicketMetaObject(ticket.Metadata);
    const approverIds = parseWriteOffApproverIdsFromMeta(meta);
    if (approverIds.length === 0 || !approverIds.includes(viewerId)) {
      return res.status(403).json({ message: "Only a designated write-off approver can approve this ticket" });
    }

    meta.writeOffApprovedAt = new Date().toISOString();
    meta.writeOffApprovedByUserId = viewerId;
    meta.writeOffOutcome = "approved";
    const nextMeta = JSON.stringify(meta);
    const prevAuto = ticket.AutomationStatus;

    await prisma.systemTicket.update({
      where: { Id: id },
      data: { Status: "COMPLETED", AutomationStatus: prevAuto },
    });
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET Metadata = ${nextMeta}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
    `;

    await TicketService.recordTimelineStatusChange(
      prisma,
      id,
      { Status: ticket.Status, AutomationStatus: prevAuto },
      { Status: "COMPLETED", AutomationStatus: prevAuto },
      { reason: "write_off_approved", actorName: authorName },
    );

    const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
    return res.json({ ok: true, ticket: row });
  } catch (err) {
    console.error("Error in POST /api/tickets/:id/writeoff/approve:", err);
    return res.status(500).json({ message: "Failed to approve write-off", error: publicApiErrorDetail(err) });
  }
});

/**
 * Reject a pending write-off: close ticket as COMPLETED with metadata outcome "rejected".
 * Designated approver or practice admin (PositionId 3 / role Admin) may reject.
 */
app.post("/api/tickets/:id/writeoff/reject", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const viewerId = Number(user.id);
  if (!Number.isFinite(viewerId) || viewerId < 1) return res.status(401).json({ message: "Unauthenticated" });

  const body = (req.body ?? {}) as { reason?: unknown };
  const reasonRaw = typeof body.reason === "string" ? body.reason.trim().slice(0, 2000) : "";

  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    `User ${viewerId}`;

  try {
    const ticketRows = await prisma.$queryRaw<
      { Status: string; AutomationStatus: string; Metadata: string | null }[]
    >`
      SELECT Status, AutomationStatus, Metadata FROM dbo.SystemTicket WHERE Id = ${id}
    `;
    const ticket = ticketRows?.[0];
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    if (normalizeLegacyTicketStatus(ticket.Status) !== "WRITE_OFF") {
      return res.status(400).json({ message: "This ticket is not pending write-off approval" });
    }

    const meta = parseTicketMetaObject(ticket.Metadata);
    const approverIds = parseWriteOffApproverIdsFromMeta(meta);
    const isDesignated = approverIds.length > 0 && approverIds.includes(viewerId);
    if (!isDesignated && !canAccessWriteOffAdminQueue(user)) {
      return res.status(403).json({
        message: "Only a designated write-off approver or a practice admin may reject this request",
      });
    }

    const prevAuto = ticket.AutomationStatus;
    const nextMeta = mergeWriteOffRejectMetadata(ticket.Metadata, {
      byUserId: viewerId,
      byName: authorName,
      reason: reasonRaw.length > 0 ? reasonRaw : undefined,
    });

    await prisma.systemTicket.update({
      where: { Id: id },
      data: { Status: "COMPLETED", AutomationStatus: prevAuto },
    });
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET Metadata = ${nextMeta}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
    `;

    await TicketService.recordTimelineStatusChange(
      prisma,
      id,
      { Status: ticket.Status, AutomationStatus: prevAuto },
      { Status: "COMPLETED", AutomationStatus: prevAuto },
      {
        reason: "write_off_rejected",
        actorName: authorName,
        closureNote: reasonRaw.length > 0 ? reasonRaw : null,
      },
    );

    const row = await prisma.systemTicket.findUnique({ where: { Id: id } });
    return res.json({ ok: true, ticket: row });
  } catch (err) {
    console.error("Error in POST /api/tickets/:id/writeoff/reject:", err);
    return res.status(500).json({ message: "Failed to reject write-off", error: publicApiErrorDetail(err) });
  }
});

/** Shared handler: append MANAGER_NOTE timeline event; does not change ticket status. */
async function postTicketUserMessage(req: Request, res: Response, ticketId: number) {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = ticketId;
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const raw = (req.body ?? {}) as { text?: unknown; message?: unknown };
  const textRaw = typeof raw.text === "string" ? raw.text : typeof raw.message === "string" ? raw.message : "";
  const text = textRaw.trim();
  if (!text) return res.status(400).json({ message: "Message is required" });
  if (text.length > 8000) return res.status(400).json({ message: "Message must be 8000 characters or less" });

  const authorId = Number(user.id);
  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    (Number.isFinite(authorId) ? `User ${authorId}` : "User");

  try {
    const ticket = await prisma.systemTicket.findUnique({
      where: { Id: id },
      select: { Id: true },
    });
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    await TicketService.recordEvent(prisma, id, "MANAGER_NOTE", {
      text,
      authorId: Number.isFinite(authorId) ? authorId : null,
      authorName,
    });

    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
    `;

    if (Number.isFinite(authorId) && authorId > 0) {
      await TicketService.touchAssigneeActivity(prisma, id, authorId);
    }

    const row = await prisma.systemTicketEvent.findFirst({
      where: { TicketId: id },
      orderBy: { Id: "desc" },
    });
    return res.status(201).json(row ?? {});
  } catch (err) {
    console.error("Error in POST ticket message:", err);
    return res.status(500).json({ message: "Failed to add message", error: publicApiErrorDetail(err) });
  }
}

// Body-based URL (preferred): avoids dev/prod fallthrough to SPA HTML when older servers lack the :id route.
app.post("/api/tickets/messages", async (req, res) => {
  const body = (req.body ?? {}) as { ticketId?: unknown; text?: unknown; message?: unknown };
  const id = Number(body.ticketId);
  if (!Number.isFinite(id) || id < 1) {
    return res.status(400).json({ message: "ticketId is required and must be a positive number" });
  }
  return postTicketUserMessage(req, res, id);
});

app.post("/api/tickets/:id/messages", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid ticket id" });
  return postTicketUserMessage(req, res, id);
});

/**
/**
 * PUT /api/tickets/:id/priority
 * Updates the ticket priority. Only the ticket creator (CreatedById) who is an admin (positionId=3) can do this.
 */
/**
 * DELETE /api/tickets/:id
 * Hard-deletes a ticket. Only the ticket creator can do this.
 */
app.delete("/api/tickets/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const ticket = await prisma.systemTicket.findUnique({
    where: { Id: id },
    select: { Id: true, CreatedById: true },
  });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });

  if (Number(ticket.CreatedById) !== Number(user.id)) {
    return res.status(403).json({ message: "Only the ticket creator can delete this ticket" });
  }

  try {
    // Delete related records first to avoid FK violations
    await prisma.$executeRaw`DELETE FROM dbo.SystemTicketAssignee WHERE TicketId = ${id}`;
    await prisma.$executeRaw`DELETE FROM dbo.SystemTicketEvent WHERE TicketId = ${id}`;
    await prisma.$executeRaw`DELETE FROM dbo.SystemTicketAttachment WHERE TicketId = ${id}`;
    await prisma.$executeRaw`DELETE FROM dbo.AppNotification WHERE TicketId = ${id}`;
    await prisma.systemTicket.delete({ where: { Id: id } });
    return res.json({ ok: true });
  } catch (e) {
    console.error("Error in DELETE /api/tickets/:id:", e);
    return res.status(500).json({ message: "Failed to delete ticket", error: publicApiErrorDetail(e, 400) });
  }
});

/**
 * PUT /api/tickets/:id
 * Edit ticket fields. Allowed for the ticket creator or any assignee.
 */
app.put("/api/tickets/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const ticket = await prisma.systemTicket.findUnique({
    where: { Id: id },
    select: { Id: true, CreatedById: true },
  });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });

  // Check: creator OR assignee
  const viewerId = Number(user.id);
  const isCreator = Number(ticket.CreatedById) === viewerId;
  let isAssignee = false;
  if (!isCreator) {
    const assigneeRows = await prisma.$queryRaw<{ UserId: number }[]>`
      SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${id} AND UserId = ${viewerId}
    `;
    isAssignee = assigneeRows.length > 0;
  }
  if (!isCreator && !isAssignee) {
    return res.status(403).json({ message: "Only the ticket creator or an assignee can edit this ticket" });
  }

  const { patientId, claimId, subject, priority, description, assigneeIds } = req.body ?? {};
  const validPriority = ["High", "Medium", "Low"].includes(priority) ? (priority as string) : null;

  try {
    // Fetch current values to diff
    const current = await prisma.$queryRaw<{ PatientId: number | null; ClaimId: number | null; Subject: string | null; Priority: string | null; Description: string | null }[]>`
      SELECT PatientId, ClaimId, Subject, Priority, Description FROM dbo.SystemTicket WHERE Id = ${id}
    `;
    const cur = current[0];
    const currentAssignees = await prisma.$queryRaw<{ UserId: number }[]>`
      SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${id} ORDER BY UserId
    `;
    const currentAssigneeIds = currentAssignees.map((r) => r.UserId).sort((a, b) => a - b);

    const newPatientId = patientId ? Number(patientId) : null;
    const newClaimId = claimId ? Number(claimId) : null;
    const newSubject = subject ? String(subject).slice(0, 500) : null;
    const newPriority = validPriority ?? cur?.Priority ?? null;
    const newDescription = description ? String(description).slice(0, 2000) : null;
    const newAssigneeIds = Array.isArray(assigneeIds)
      ? assigneeIds.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
      : currentAssigneeIds;

    // Build change summary
    const changes: string[] = [];
    if (newPatientId !== (cur?.PatientId ?? null)) changes.push(`Patient ID: ${cur?.PatientId ?? "—"} → ${newPatientId ?? "—"}`);
    if (newClaimId !== (cur?.ClaimId ?? null)) changes.push(`Claim ID: ${cur?.ClaimId ?? "—"} → ${newClaimId ?? "—"}`);
    if ((newSubject ?? "") !== (cur?.Subject ?? "")) changes.push("Subject updated");
    if (newPriority !== (cur?.Priority ?? null)) changes.push(`Priority: ${cur?.Priority ?? "—"} → ${newPriority ?? "—"}`);
    if ((newDescription ?? "") !== (cur?.Description ?? "")) changes.push("Description updated");

    const assigneesChanged =
      newAssigneeIds.length !== currentAssigneeIds.length ||
      newAssigneeIds.some((id, i) => id !== currentAssigneeIds[i]);

    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET
        PatientId    = ${newPatientId},
        ClaimId      = ${newClaimId},
        Subject      = ${newSubject},
        Priority     = ${newPriority},
        Description  = ${newDescription},
        UpdatedAt    = SYSUTCDATETIME()
      WHERE Id = ${id}
    `;

    const authorName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || `User ${user.id}`;

    // Only call replaceAssignees if the list actually changed
    if (assigneesChanged && newAssigneeIds.length > 0) {
      changes.push("Assignees updated");
      await TicketService.replaceAssignees(prisma, id, newAssigneeIds, {
        reassignedById: viewerId,
        reassignedByName: authorName,
      });
    }

    // Record a single "Ticket edited" timeline event with a summary of what changed
    const changeText = changes.length > 0
      ? `Ticket edited by ${authorName}. Changes: ${changes.join("; ")}.`
      : `Ticket edited by ${authorName}. No field changes detected.`;

    await TicketService.recordEvent(prisma, id, "STATUS_CHANGED", {
      text: changeText,
      authorId: viewerId,
      authorName,
    });

    return res.json({ ok: true });
  } catch (e) {
    console.error("Error in PUT /api/tickets/:id:", e);
    return res.status(500).json({ message: "Failed to update ticket", error: publicApiErrorDetail(e, 400) });
  }
});

app.put("/api/tickets/:id/priority", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  if (user.positionId !== 3) return res.status(403).json({ message: "Only admins can update priority" });

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid ticket id" });

  const { priority } = req.body ?? {};
  if (!["High", "Medium", "Low"].includes(priority)) {
    return res.status(400).json({ message: "Priority must be High, Medium, or Low" });
  }

  const ticket = await prisma.systemTicket.findUnique({ where: { Id: id }, select: { Id: true } });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });

  try {
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET Priority = ${priority}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
    `;
    const authorName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email || `User ${user.id}`;
    await TicketService.recordEvent(prisma, id, "STATUS_CHANGED", {
      text: `Priority updated to ${priority}`,
      authorId: Number(user.id),
      authorName,
    });
    return res.json({ ok: true, priority });
  } catch (e) {
    console.error("Error in PUT /api/tickets/:id/priority:", e);
    return res.status(500).json({ message: "Failed to update priority" });
  }
});

/**
 * POST /api/tickets/:id/notes
 * Saves the note to dbo.ActionNote AND records a MANAGER_NOTE timeline event.
 *
 * dbo.ActionNote.PatientId references dbo.Patient, but SystemTicket stores external
 * billing-system patient IDs (from ChargesReportData) that do not exist in dbo.Patient.
 * The FK_ActionNote_Patient constraint has been marked NOCHECK via migration
 * (2026-05-07-action-note-nocheck-patient-fk.sql) so inserts with external IDs succeed.
 */
app.post("/api/tickets/:id/notes", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  const raw = (req.body ?? {}) as { text?: unknown };
  const text = (typeof raw.text === "string" ? raw.text : "").trim();
  if (!text) return res.status(400).json({ message: "text is required" });
  if (text.length > 2000) return res.status(400).json({ message: "Note must be 2000 characters or less" });

  const ticket = await prisma.systemTicket.findUnique({
    where: { Id: id },
    select: { Id: true, PatientId: true, ClaimId: true, Metadata: true },
  });
  if (!ticket) return res.status(404).json({ message: "Ticket not found" });

  const authorId = Number(user.id);
  const authorName =
    [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
    user.email ||
    (Number.isFinite(authorId) ? `User ${authorId}` : "User");

  const patientId = ticket.PatientId ?? 0;
  const claimId = ticket.ClaimId ?? null;

  // Resolve ChargeId from ChargesReportData via the ticket's stored chargesReportDataId
  let chargeId: number | null = null;
  try {
    const meta = ticket.Metadata ? (JSON.parse(ticket.Metadata) as Record<string, unknown>) : null;
    const crdId = meta?.chargesReportDataId != null ? Number(meta.chargesReportDataId) : null;
    if (crdId !== null && Number.isFinite(crdId)) {
      const rows = await prisma.$queryRaw<{ ChargeId: number | null }[]>`
        SELECT TOP 1 ChargeId FROM dbo.ChargesReportData WHERE Id = ${crdId}
      `;
      chargeId = rows[0]?.ChargeId ?? null;
    }
  } catch (e) {
    console.warn("POST /api/tickets/:id/notes — could not resolve ChargeId:", e instanceof Error ? e.message : e);
    chargeId = null;
  }

  const practiceId = 1;
  const noteSource = "NS.PATIENT";
  // CreatedBy is VARCHAR(15), ModifiedBy is VARCHAR(50)
  const createdBy = authorName.slice(0, 15);
  const modifiedBy = authorName.slice(0, 50);

  try {
    // 1. Insert into dbo.ActionNote.
    //    FK_ActionNote_Patient, FK_ActionNote_Claim, FK_ActionNote_Charge are all NOCHECK
    //    (see migrations 2026-05-07-action-note-nocheck-*.sql) so external IDs from
    //    ChargesReportData (different ID space than local dbo tables) are accepted.
    await prisma.$executeRaw`
      INSERT INTO dbo.ActionNote
        (PracticeId, PatientId, ChargeId, ClaimId, Note, NoteSourceCD,
         HasAttachment, CreatedBy, CreatedDate, ModifiedBy, ModifiedDate, IsNote)
      VALUES
        (${practiceId}, ${patientId}, ${chargeId}, ${claimId}, ${text}, ${noteSource},
         0, ${createdBy}, SYSUTCDATETIME(), ${modifiedBy}, SYSUTCDATETIME(), 1)
    `;

    // 2. Also record a MANAGER_NOTE event on the ticket timeline so it appears in history.
    await TicketService.recordEvent(prisma, id, "MANAGER_NOTE", {
      text,
      authorId: Number.isFinite(authorId) ? authorId : null,
      authorName,
    });

    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
    `;

    if (Number.isFinite(authorId) && authorId > 0) {
      await TicketService.touchAssigneeActivity(prisma, id, authorId);
    }

    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Error in POST /api/tickets/:id/notes:", err);
    return res.status(500).json({ message: "Failed to save note", error: publicApiErrorDetail(err, 400) });
  }
});

app.get("/api/tickets/:id/attachments", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid ticket id" });

  const allowed = await canAccessTicket(user, id);
  if (!allowed) return res.status(403).json({ message: "Forbidden" });

  try {
    try {
      await ensureSystemTicketAttachmentTable(prisma);
    } catch (e) {
      console.warn("[Tickets] ensureSystemTicketAttachmentTable (GET attachments):", (e as Error)?.message ?? String(e));
    }
    const rows = await prisma.$queryRaw<any[]>`
      SELECT
        Id,
        TicketId,
        FileName,
        FileUrl,
        FileType,
        SourceStep,
        UploadedById,
        MetadataJson,
        CreatedAt
      FROM dbo.SystemTicketAttachment
      WHERE TicketId = ${id}
      ORDER BY CreatedAt ASC
    `;

    // Resolve S3 keys to pre-signed URLs (keys start with "uploads/")
    const resolved = await Promise.all(
      (rows ?? []).map(async (row) => {
        const url: string = row.FileUrl ?? "";
        const isS3Key = url.startsWith("uploads/") || url.startsWith("ohid/");
        if (isS3Key) {
          try {
            row.FileUrl = await getPresignedUrl(url);
          } catch {
            // Leave original value if pre-signing fails
          }
        }
        return row;
      })
    );
    return res.json(resolved);
  } catch (err) {
    const metaMsg =
      typeof err === "object" && err && "meta" in err
        ? String((err as { meta?: { message?: string } }).meta?.message ?? "")
        : "";
    const top = err instanceof Error ? err.message : String(err);
    const combined = `${top} ${metaMsg}`;
    const missingAttachmentTable =
      (err as { code?: string }).code === "P2010" &&
      (combined.includes("SystemTicketAttachment") || combined.includes("Invalid object name"));
    if (missingAttachmentTable) {
      return res.json([]);
    }
    console.error("Error in GET /api/tickets/:id/attachments:", err);
    return res.status(500).json({ message: "Failed to load attachments" });
  }
});

type UploadedTicketFile = { buffer: Buffer; originalname: string; mimetype: string };

app.post(
  "/api/tickets/:id/attachments",
  (req, res, next) => {
    ticketAttachmentUpload.array("files", 5)(req, res, (err: unknown) => {
      if (!err) return next();
      const e = err as { code?: string; message?: string };
      if (e?.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ message: "Each file must be at most 15 MB" });
        return;
      }
      if (e?.code === "LIMIT_FILE_COUNT" || e?.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({ message: "You can upload at most 5 files at once" });
        return;
      }
      res.status(400).json({ message: e?.message || "Upload failed" });
    });
  },
  async (req: Request, res: Response) => {
    const user = await requireAuth(req, res);
    if (!user) return;
    if (!canReassignSystemTicket(user)) return res.status(403).json({ message: "Forbidden" });

    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id < 1) return res.status(400).json({ message: "Invalid ticket id" });

    const allowed = await canAccessTicket(user, id);
    if (!allowed) return res.status(403).json({ message: "Forbidden" });

    const files = (req as Request & { files?: UploadedTicketFile[] }).files;
    if (!files?.length) return res.status(400).json({ message: "No files uploaded" });

    try {
      await ensureSystemTicketAttachmentTable(prisma);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[Tickets] ensureSystemTicketAttachmentTable (POST attachments):", msg);
      return res.status(500).json({
        message: "Could not create attachment storage. Ensure the database user can create tables, or run script/migrations/2026-05-04-system-ticket-attachment.sql.",
        error: publicApiErrorDetail(e, 400),
      });
    }

    const authorId = Number(user.id);
    const outRows: Record<string, unknown>[] = [];

    const bodyStep = (req as Request & { body?: { sourceStep?: string } }).body?.sourceStep;
    let sourceStep = "MANUAL_CLOSE";
    if (typeof bodyStep === "string" && bodyStep.trim().toUpperCase() === "WRITE_OFF_REQUEST") {
      sourceStep = "WRITE_OFF_REQUEST";
    }

    for (const f of files) {
      const displayName = f.originalname.slice(0, 480);
      const mime = (f.mimetype || "").slice(0, 180);
      const safeBase = path
        .basename(f.originalname)
        .replace(/[^\w.\-()\[\] ]+/g, "_")
        .trim()
        .slice(0, 160);
      const s3Filename = `${Date.now()}-${safeBase || "file"}`;
      const s3Key = ticketAttachmentKey(id, s3Filename);

      try {
        // Upload buffer to S3
        await uploadToS3({ key: s3Key, body: f.buffer, contentType: mime || "application/octet-stream" });

        // Store the S3 key as FileUrl — resolved to a pre-signed URL on GET
        let inserted: { Id: number }[];
        try {
          inserted = await prisma.$queryRaw<{ Id: number }[]>`
          INSERT INTO dbo.SystemTicketAttachment (TicketId, FileName, FileUrl, FileType, SourceStep, UploadedById, MetadataJson)
          OUTPUT INSERTED.Id AS Id
          VALUES (
            ${id},
            ${displayName},
            ${s3Key},
            ${mime},
            ${sourceStep},
            ${Number.isFinite(authorId) && authorId > 0 ? authorId : null},
            NULL
          )
        `;
        } catch (dbErr) {
          try {
            await deleteFromS3(s3Key);
          } catch (compErr) {
            console.error("[Tickets] S3 compensation failed after DB error:", s3Key, compErr);
          }
          throw dbErr;
        }
        const newId = inserted?.[0]?.Id;
        const signedUrl = await getPresignedUrl(s3Key);
        outRows.push({
          Id: newId,
          TicketId: id,
          FileName: displayName,
          FileUrl: signedUrl,
          FileType: mime,
          SourceStep: sourceStep,
          UploadedById: Number.isFinite(authorId) && authorId > 0 ? authorId : null,
          MetadataJson: null,
          CreatedAt: new Date().toISOString(),
        });
      } catch (err) {
        const metaMsg =
          typeof err === "object" && err && "meta" in err
            ? String((err as { meta?: { message?: string } }).meta?.message ?? "")
            : "";
        const top = err instanceof Error ? err.message : String(err);
        const combined = `${top} ${metaMsg}`;
        console.error("POST /api/tickets/:id/attachments:", err);
        return res.status(500).json({ message: "Failed to save attachment", error: publicApiErrorDetail(combined, 500) });
      }
    }

    try {
      await prisma.$executeRaw`
        UPDATE dbo.SystemTicket SET UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
      `;
    } catch {
      /* ignore */
    }

    return res.status(201).json({ ok: true, files: outRows });
  },
);

// Machine-to-machine: Playwright uploads the Search Eligibility screenshot by Temporal workflow ID.
// Auth: X-Playwright-Key header must match PLAYWRIGHT_UPLOAD_KEY in .env (no user session required).
app.post(
  "/api/internal/tickets/by-workflow/:workflowId/attachments",
  internalPlaywrightUploadRateLimiter,
  (req, res, next) => {
    ticketAttachmentUpload.array("files", 5)(req, res, (err: unknown) => {
      if (!err) return next();
      const e = err as { code?: string; message?: string };
      if (e?.code === "LIMIT_FILE_SIZE") {
        res.status(400).json({ message: "Each file must be at most 15 MB" });
        return;
      }
      if (e?.code === "LIMIT_FILE_COUNT" || e?.code === "LIMIT_UNEXPECTED_FILE") {
        res.status(400).json({ message: "You can upload at most 5 files at once" });
        return;
      }
      res.status(400).json({ message: e?.message || "Upload failed" });
    });
  },
  async (req: Request, res: Response) => {
    const serverKey = process.env.PLAYWRIGHT_UPLOAD_KEY?.trim();
    if (!serverKey) {
      return res.status(503).json({ message: "PLAYWRIGHT_UPLOAD_KEY not configured on server" });
    }
    const provided = ((req.headers["x-playwright-key"] as string | undefined) ?? "").trim();
    if (provided !== serverKey) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const workflowId = (req.params.workflowId ?? "").trim();
    if (!workflowId) return res.status(400).json({ message: "workflowId is required" });

    const id = await resolveSystemTicketIdByTemporalWorkflowId(workflowId);
    if (!id) {
      return res.status(404).json({ message: `No ticket found for workflow ${workflowId}` });
    }

    const files = (req as Request & { files?: UploadedTicketFile[] }).files;
    if (!files?.length) return res.status(400).json({ message: "No files uploaded" });

    try {
      await ensureSystemTicketAttachmentTable(prisma);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[Tickets] ensureSystemTicketAttachmentTable (playwright upload):", msg);
      return res.status(500).json({
        message: "Could not create attachment storage.",
        error: publicApiErrorDetail(e, 400),
      });
    }

    const outRows: Record<string, unknown>[] = [];

    for (const f of files) {
      const displayName = f.originalname.slice(0, 480);
      const mime = (f.mimetype || "image/png").slice(0, 180);
      const safeBase = path
        .basename(f.originalname)
        .replace(/[^\w.\-()\[\] ]+/g, "_")
        .trim()
        .slice(0, 160);
      const s3Filename = `${Date.now()}-${safeBase || "screenshot.png"}`;
      const s3Key = ticketAttachmentKey(id, s3Filename);

      try {
        await uploadToS3({ key: s3Key, body: f.buffer, contentType: mime });
        let inserted: { Id: number }[];
        try {
          inserted = await prisma.$queryRaw<{ Id: number }[]>`
          INSERT INTO dbo.SystemTicketAttachment (TicketId, FileName, FileUrl, FileType, SourceStep, UploadedById, MetadataJson)
          OUTPUT INSERTED.Id AS Id
          VALUES (
            ${id},
            ${displayName},
            ${s3Key},
            ${mime},
            'PLAYWRIGHT_SCREENSHOT',
            NULL,
            NULL
          )
        `;
        } catch (dbErr) {
          try {
            await deleteFromS3(s3Key);
          } catch (compErr) {
            console.error("[Tickets] Playwright upload: S3 compensation failed after DB error:", s3Key, compErr);
          }
          throw dbErr;
        }
        const newId = inserted?.[0]?.Id;
        const signedUrl = await getPresignedUrl(s3Key);
        outRows.push({
          Id: newId,
          TicketId: id,
          FileName: displayName,
          FileUrl: signedUrl,
          FileType: mime,
          SourceStep: "PLAYWRIGHT_SCREENSHOT",
          UploadedById: null,
          MetadataJson: null,
          CreatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error("POST /api/internal/tickets/by-workflow/:workflowId/attachments:", err);
        const top = err instanceof Error ? err.message : String(err);
        return res.status(500).json({ message: "Failed to save attachment", error: publicApiErrorDetail(err, 500) });
      }
    }

    try {
      await prisma.$executeRaw`
        UPDATE dbo.SystemTicket SET UpdatedAt = SYSUTCDATETIME() WHERE Id = ${id}
      `;
    } catch {
      /* ignore */
    }

    return res.status(201).json({ ok: true, ticketId: id, files: outRows });
  },
);

// --- In-app notifications (dbo.AppNotification; see script/migrations/2026-05-01-app-notification.sql) ---
function isMissingAppNotificationTable(err: unknown): boolean {
  const metaMsg =
    typeof err === "object" && err && "meta" in err
      ? String((err as { meta?: { message?: string } }).meta?.message ?? "")
      : "";
  const top = err instanceof Error ? err.message : String(err);
  const msg = `${top} ${metaMsg}`;
  if ((err as { code?: string })?.code === "P2010" && (msg.includes("AppNotification") || metaMsg.includes("208")))
    return true;
  return msg.includes("AppNotification") && (msg.includes("Invalid object name") || msg.includes("208"));
}

app.get("/api/notifications/unread-count", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const userId = Number(user.id);
  if (!Number.isFinite(userId)) return res.json({ count: 0 });

  try {
    const rows = await prisma.$queryRaw<{ c: bigint | number }[]>`
      SELECT COUNT(*) AS c FROM dbo.AppNotification WHERE UserId = ${userId} AND ReadAt IS NULL
    `;
    const c = rows?.[0]?.c ?? 0;
    return res.json({ count: typeof c === "bigint" ? Number(c) : Number(c) });
  } catch (err) {
    if (isMissingAppNotificationTable(err)) return res.json({ count: 0 });
    console.error("Error in GET /api/notifications/unread-count:", err);
    return res.status(500).json({ message: "Failed to load notification count" });
  }
});

app.get("/api/notifications", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const userId = Number(user.id);
  if (!Number.isFinite(userId)) return res.json({ data: [] });

  try {
    const rows = await prisma.$queryRaw<
      {
        Id: number;
        NotificationType: string;
        Title: string;
        Body: string | null;
        TicketId: number | null;
        ReadAt: Date | null;
        CreatedAt: Date;
      }[]
    >`
      SELECT TOP 40
        Id,
        NotificationType,
        Title,
        Body,
        TicketId,
        ReadAt,
        CreatedAt
      FROM dbo.AppNotification
      WHERE UserId = ${userId}
      ORDER BY CASE WHEN ReadAt IS NULL THEN 0 ELSE 1 END, CreatedAt DESC
    `;
    const data = (rows ?? []).map((r) => ({
      id: Number(r.Id),
      notificationType: r.NotificationType,
      title: r.Title,
      body: r.Body,
      ticketId: r.TicketId == null ? null : Number(r.TicketId),
      readAt: r.ReadAt ? r.ReadAt.toISOString() : null,
      createdAt: r.CreatedAt.toISOString(),
    }));
    return res.json({ data });
  } catch (err) {
    if (isMissingAppNotificationTable(err)) return res.json({ data: [] });
    console.error("Error in GET /api/notifications:", err);
    return res.status(500).json({ message: "Failed to load notifications" });
  }
});

app.post("/api/notifications/:id/read", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const nid = Number(req.params.id);
  const userId = Number(user.id);
  if (!Number.isFinite(nid) || !Number.isFinite(userId)) return res.status(400).json({ message: "Invalid id" });

  try {
    await prisma.$executeRaw`
      UPDATE dbo.AppNotification SET ReadAt = SYSUTCDATETIME()
      WHERE Id = ${nid} AND UserId = ${userId} AND ReadAt IS NULL
    `;
    return res.json({ ok: true });
  } catch (err) {
    if (isMissingAppNotificationTable(err)) return res.json({ ok: true });
    console.error("Error in POST /api/notifications/:id/read:", err);
    return res.status(500).json({ message: "Failed to update notification" });
  }
});

app.post("/api/notifications/read-all", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const userId = Number(user.id);
  if (!Number.isFinite(userId)) return res.status(400).json({ message: "Invalid user" });

  try {
    await prisma.$executeRaw`
      UPDATE dbo.AppNotification SET ReadAt = SYSUTCDATETIME()
      WHERE UserId = ${userId} AND ReadAt IS NULL
    `;
    return res.json({ ok: true });
  } catch (err) {
    if (isMissingAppNotificationTable(err)) return res.json({ ok: true });
    console.error("Error in POST /api/notifications/read-all:", err);
    return res.status(500).json({ message: "Failed to mark notifications read" });
  }
});

function messageFromUnknown(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  return String(err);
}

/** Extract `history.events` from Temporal `getWorkflowExecutionHistory` response shapes. */
function temporalHistoryRawEvents(historyResp: unknown): unknown[] {
  if (historyResp === null || typeof historyResp !== "object") return [];
  const history = (historyResp as Record<string, unknown>).history;
  if (history === null || typeof history !== "object") return [];
  const events = (history as Record<string, unknown>).events;
  return Array.isArray(events) ? events : [];
}

function temporalHistoryErrorForClient(historyResp: unknown): unknown {
  if (historyResp === null || typeof historyResp !== "object") return null;
  return (historyResp as Record<string, unknown>).error ?? null;
}

// --- Temporal (workflow history) ---
let temporalConnectionPromise: Promise<Connection> | null = null;
let temporalClientPromise: Promise<WorkflowClient> | null = null;

function temporalAddress() {
  return process.env.TEMPORAL_ADDRESS || "127.0.0.1:7233";
}

function getTemporalConnection(): Connection {
  // Connection.lazy() skips the eager gRPC health-check that times out against
  // the embedded Temporal dev server. The actual TCP connection is established
  // on the first real RPC call.
  return Connection.lazy({ address: temporalAddress() });
}

async function getTemporalClient() {
  if (!temporalClientPromise) {
    const p = Promise.resolve(
      new WorkflowClient({
        connection: getTemporalConnection(),
        namespace: process.env.TEMPORAL_NAMESPACE || "default",
      })
    );
    temporalClientPromise = p;
    p.catch(() => { if (temporalClientPromise === p) temporalClientPromise = null; });
  }
  return temporalClientPromise;
}

async function fetchTemporalHistoryRaw(workflowId: string, runId?: string): Promise<unknown> {
  const connection = getTemporalConnection();

  return await connection.workflowService.getWorkflowExecutionHistory({
    namespace: process.env.TEMPORAL_NAMESPACE || "default",
    execution: { workflowId, runId },
    waitNewEvent: false,
    historyEventFilterType: 0,
    skipArchival: true,
  } as any);
}

/** Decode first payload in Temporal `Payloads` protobuf (base64 JSON), or null. */
function decodeTemporalPayloadDataPayloads(payloads: unknown): unknown | null {
  try {
    if (!Array.isArray(payloads) || payloads.length === 0) return null;
    const data = (payloads[0] as { data?: unknown })?.data;
    if (data == null) return null;
    const json = Buffer.from(String(data), "base64").toString("utf8");
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

function deriveTicketStateFromTemporalHistory(historyResp: unknown): {
  stepName: string | null;
  closeEventType: string | null;
  activities: Array<{ activityType: string | null; status: string }>;
  workflowResult: unknown | null;
  workflowStartInput: unknown | null;
} {
  const rawEvents = temporalHistoryRawEvents(historyResp);
  const plainEvents: unknown[] = jsonCloneWithBigInt(rawEvents);

  const NUMERIC_EVENT_TYPE: Record<string, string> = {
    "1": "WORKFLOW_EXECUTION_STARTED",
    "2": "WORKFLOW_EXECUTION_COMPLETED",
    "3": "WORKFLOW_EXECUTION_FAILED",
    "4": "WORKFLOW_EXECUTION_TIMED_OUT",
    "5": "WORKFLOW_TASK_SCHEDULED",
    "6": "WORKFLOW_TASK_STARTED",
    "7": "WORKFLOW_TASK_COMPLETED",
    "8": "WORKFLOW_TASK_TIMED_OUT",
    "9": "WORKFLOW_TASK_FAILED",
    "10": "ACTIVITY_TASK_SCHEDULED",
    "11": "ACTIVITY_TASK_STARTED",
    "12": "ACTIVITY_TASK_COMPLETED",
    "13": "ACTIVITY_TASK_FAILED",
    "14": "ACTIVITY_TASK_TIMED_OUT",
    "15": "ACTIVITY_TASK_CANCEL_REQUESTED",
    "16": "ACTIVITY_TASK_CANCELED",
    "17": "TIMER_STARTED",
    "18": "TIMER_FIRED",
    "19": "TIMER_CANCELED",
    "20": "WORKFLOW_EXECUTION_CANCEL_REQUESTED",
    "21": "WORKFLOW_EXECUTION_CANCELED",
    "22": "REQUEST_CANCEL_EXTERNAL_WORKFLOW_EXECUTION_INITIATED",
    "23": "REQUEST_CANCEL_EXTERNAL_WORKFLOW_EXECUTION_FAILED",
    "24": "EXTERNAL_WORKFLOW_EXECUTION_CANCEL_REQUESTED",
    "25": "MARKER_RECORDED",
    "26": "WORKFLOW_EXECUTION_SIGNALED",
    "27": "WORKFLOW_EXECUTION_TERMINATED",
    "28": "WORKFLOW_EXECUTION_CONTINUED_AS_NEW",
    "29": "CHILD_WORKFLOW_EXECUTION_STARTED",
    "30": "START_CHILD_WORKFLOW_EXECUTION_INITIATED",
  };

  const normalizeEventType = (raw: unknown): string => {
    const s = String(raw ?? "");
    if (s.startsWith("EVENT_TYPE_")) return s.slice("EVENT_TYPE_".length);
    return NUMERIC_EVENT_TYPE[s] ?? s;
  };

  const activitiesByScheduled = new Map<number, { activityType: string | null; status: string }>();
  let closeEventType: string | null = null;
  let workflowResult: unknown | null = null;
  let workflowStartInput: unknown | null = null;

  for (const e of plainEvents) {
    const ev =
      e !== null && typeof e === "object" ? (e as Record<string, unknown>) : null;
    const type = normalizeEventType(ev?.eventType);
    const resolveAttrs = (field: string): Record<string, unknown> => {
      const v = ev?.[field];
      return v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};
    };

    if (type === "WORKFLOW_EXECUTION_STARTED") {
      const attrs = resolveAttrs("workflowExecutionStartedEventAttributes");
      const inputWrap =
        attrs.input !== null && typeof attrs.input === "object"
          ? (attrs.input as { payloads?: unknown })
          : null;
      const decodedStart = decodeTemporalPayloadDataPayloads(inputWrap?.payloads ?? []);
      if (decodedStart !== null) workflowStartInput = decodedStart;
    }

    if (
      type === "WORKFLOW_EXECUTION_COMPLETED" ||
      type === "WORKFLOW_EXECUTION_FAILED" ||
      type === "WORKFLOW_EXECUTION_TERMINATED" ||
      type === "WORKFLOW_EXECUTION_TIMED_OUT" ||
      type === "WORKFLOW_EXECUTION_CANCELED"
    ) {
      closeEventType = type;
      if (type === "WORKFLOW_EXECUTION_COMPLETED") {
        const attrs = resolveAttrs("workflowExecutionCompletedEventAttributes");
        const resultWrap =
          attrs.result !== null && typeof attrs.result === "object"
            ? (attrs.result as { payloads?: unknown })
            : null;
        const decoded = decodeTemporalPayloadDataPayloads(resultWrap?.payloads ?? []);
        if (decoded !== null) workflowResult = decoded;
      }
    }

    if (type === "ACTIVITY_TASK_SCHEDULED") {
      const a = resolveAttrs("activityTaskScheduledEventAttributes");
      const scheduledEventId = Number(ev?.eventId);
      const atRaw = a.activityType;
      const activityTypeName =
        atRaw !== null &&
        typeof atRaw === "object" &&
        "name" in atRaw &&
        typeof (atRaw as { name: unknown }).name === "string"
          ? (atRaw as { name: string }).name
          : typeof atRaw === "string"
            ? atRaw
            : typeof a.activityTypeName === "string"
              ? a.activityTypeName
              : null;
      activitiesByScheduled.set(scheduledEventId, {
        activityType: typeof activityTypeName === "string" ? activityTypeName : null,
        status: "SCHEDULED",
      });
    }

    if (type === "ACTIVITY_TASK_STARTED") {
      const a = resolveAttrs("activityTaskStartedEventAttributes");
      const scheduledEventId = Number(a?.scheduledEventId);
      const act = activitiesByScheduled.get(scheduledEventId);
      if (act) act.status = "STARTED";
    }
    if (type === "ACTIVITY_TASK_COMPLETED") {
      const a = resolveAttrs("activityTaskCompletedEventAttributes");
      const scheduledEventId = Number(a?.scheduledEventId);
      const act = activitiesByScheduled.get(scheduledEventId);
      if (act) act.status = "COMPLETED";
    }
    if (type === "ACTIVITY_TASK_FAILED") {
      const a = resolveAttrs("activityTaskFailedEventAttributes");
      const scheduledEventId = Number(a?.scheduledEventId);
      const act = activitiesByScheduled.get(scheduledEventId);
      if (act) act.status = "FAILED";
    }
    if (type === "ACTIVITY_TASK_TIMED_OUT") {
      const a = resolveAttrs("activityTaskTimedOutEventAttributes");
      const scheduledEventId = Number(a?.scheduledEventId);
      const act = activitiesByScheduled.get(scheduledEventId);
      if (act) act.status = "TIMED_OUT";
    }
    if (type === "ACTIVITY_TASK_CANCELED") {
      const a = resolveAttrs("activityTaskCanceledEventAttributes");
      const scheduledEventId = Number(a?.scheduledEventId);
      const act = activitiesByScheduled.get(scheduledEventId);
      if (act) act.status = "CANCELED";
    }
  }

  const activities = Array.from(activitiesByScheduled.entries())
    .sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0))
    .map(([, v]) => v);

  const running = activities.find((a) => a.status === "STARTED");
  const lastCompleted = [...activities].reverse().find((a) => a.status === "COMPLETED");
  const stepName = running?.activityType ?? lastCompleted?.activityType ?? null;

  return { stepName, closeEventType, activities, workflowResult, workflowStartInput };
}

let managerIdleEscalationStarted = false;
function startManagerIdleEscalationLoop() {
  if (managerIdleEscalationStarted) return;
  managerIdleEscalationStarted = true;

  /** How often we scan for idle assignees (seconds). Min 15s; max 90d so production can align with long idle windows. */
  const pollSecRaw = Number(process.env.TICKET_MANAGER_IDLE_ESCALATION_POLL_SEC ?? "60");
  const pollSec = Math.min(
    Math.max(Number.isFinite(pollSecRaw) && pollSecRaw > 0 ? pollSecRaw : 60, 15),
    90 * 24 * 60 * 60,
  );
  const intervalMs = pollSec * 1000;

  setInterval(() => {
    void TicketService.runIdleManagerEscalationPass(prisma).catch((e) =>
      console.warn("[Tickets] Manager idle escalation:", (e as Error)?.message ?? String(e)),
    );
  }, intervalMs);
}

let ticketSyncStarted = false;
function startTemporalTicketSyncLoop() {
  if (ticketSyncStarted) return;
  ticketSyncStarted = true;

  const intervalMs = 5000;
  setInterval(async () => {
    try {
      await repairStuckAwaitingManagerHandoffs();

      const candidates = await prisma.systemTicket.findMany({
        take: 25,
        where: {
          TemporalWorkflowId: { not: null },
          Status: {
            notIn: ["COMPLETED", "FAILED", "CANCELLED", "RESOLVED", "CLOSED", "WRITE_OFF"],
          },
        },
        orderBy: { UpdatedAt: "desc" },
        select: {
          Id: true,
          Status: true,
          AutomationStatus: true,
          ErrorMessage: true,
          TemporalWorkflowId: true,
          TemporalRunId: true,
        },
      });

      if (candidates.length === 0) return;

      for (const t of candidates) {
        const workflowId = t.TemporalWorkflowId ?? "";
        if (!workflowId) continue;
        // WRITE_OFF is a manual lifecycle gate (pending admin approval); never overwrite from Temporal.
        if (normalizeLegacyTicketStatus(t.Status) === "WRITE_OFF") continue;
        let historyResp: unknown;
        try {
          historyResp = await fetchTemporalHistoryRaw(workflowId, t.TemporalRunId ?? undefined);
        } catch (e) {
          // Temporal might be down or workflow not found; don't spam updates.
          continue;
        }

        const { stepName, closeEventType, activities, workflowResult, workflowStartInput } =
          deriveTicketStateFromTemporalHistory(historyResp);

        let nextStatus = t.Status;
        let nextAutomation: string | null = t.AutomationStatus;
        let nextError: string | null | undefined = undefined;

        if (closeEventType) {
          if (closeEventType === "WORKFLOW_EXECUTION_COMPLETED") {
            nextStatus = "WAITING_FOR_USER";
            nextAutomation = "COMPLETED";
            nextError = null;
          } else {
            nextStatus = "WAITING_FOR_USER";
            nextAutomation = "FAILED";
            nextError = closeEventType;
          }
        } else {
          nextStatus = "WAITING_FOR_SYSTEM";
          nextAutomation = stepName ?? "RUNNING";
        }

        const statusOrAutoChanged = t.Status !== nextStatus || t.AutomationStatus !== nextAutomation;
        const errorChanged = nextError !== undefined && (t.ErrorMessage ?? null) !== nextError;
        const changed = statusOrAutoChanged || errorChanged;

        if (changed) {
          await prisma.systemTicket.update({
            where: { Id: t.Id },
            data: {
              Status: nextStatus,
              AutomationStatus: nextAutomation,
              ...(nextError !== undefined ? { ErrorMessage: nextError } : {}),
            },
          });
          if (statusOrAutoChanged) {
            await TicketService.recordTimelineStatusChange(
              prisma,
              t.Id,
              { Status: t.Status, AutomationStatus: t.AutomationStatus },
              { Status: nextStatus, AutomationStatus: nextAutomation },
              { reason: "temporal_sync", actorName: "System" },
            );
          }
        }

        // Workflow ticket unchanged; billing team gets a separate summary ticket (PositionId 4 assignees).
        if (closeEventType === "WORKFLOW_EXECUTION_COMPLETED") {
          try {
            await TicketService.ensureOhidBillingSummaryTicket(prisma, t.Id, {
              activities,
              closeEventType,
              workflowResult,
              workflowStartInput,
            });
          } catch (repErr) {
            console.warn("[Tickets] ensureOhidBillingSummaryTicket:", messageFromUnknown(repErr));
          }
        }
      }
    } catch (e) {
      // Keep loop resilient; log once in a while.
      console.warn("[Tickets] Temporal sync loop error:", messageFromUnknown(e));
    }
  }, intervalMs);
}

app.get("/api/temporal/workflows/:workflowId/history", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const workflowId = String(req.params.workflowId || "").trim();
  const runId = typeof req.query.runId === "string" ? req.query.runId.trim() : undefined;
  if (!workflowId) return res.status(400).json({ message: "workflowId is required" });

  try {
    const client = await getTemporalClient();
    const handle = client.getHandle(workflowId, runId);
    // `fetchHistory()` appears to return empty in some environments; prefer direct gRPC call.
    let historyResp: unknown = null;
    try {
      historyResp = await fetchTemporalHistoryRaw(workflowId, runId);
    } catch (e) {
      console.error("Temporal getWorkflowExecutionHistory failed:", e);
      historyResp = { error: messageFromUnknown(e) };
    }

    const rawEvents = temporalHistoryRawEvents(historyResp);
    console.log(`[Temporal] workflowId=${workflowId} rawEvents.length=${rawEvents.length}`);

    // Temporal gRPC returns timestamps as protobuf Timestamp objects:
    // { seconds: string | number, nanos: number }
    const safeIso = (value: unknown): string | null => {
      if (!value) return null;
      // Handle protobuf Timestamp: { seconds, nanos }
      if (typeof value === "object" && "seconds" in (value as object)) {
        const ts = value as Record<string, unknown>;
        const secs = Number(ts.seconds);
        if (Number.isNaN(secs)) return null;
        const nanosRaw = ts.nanos;
        const nanos = typeof nanosRaw === "number" ? nanosRaw : Number(nanosRaw) || 0;
        const ms = secs * 1000 + Math.floor(nanos / 1e6);
        return new Date(ms).toISOString();
      }
      if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) return null;
        return value.toISOString();
      }
      const d = new Date(String(value));
      if (Number.isNaN(d.getTime())) return null;
      return d.toISOString();
    };

    // protobuf.js returns enum fields as NUMERIC integers when accessed as JS properties.
    // JSON.stringify/toJSON converts them to strings, but direct property access gives numbers.
    // Solution: force a plain JSON round-trip so all values are the serialized string forms.
    const plainEvents: any[] = jsonCloneWithBigInt(rawEvents);

    // Correct Temporal proto EventType enum values (temporal.api.enums.v1.EventType)
    const NUMERIC_EVENT_TYPE: Record<string, string> = {
      "1":  "WORKFLOW_EXECUTION_STARTED",
      "2":  "WORKFLOW_EXECUTION_COMPLETED",
      "3":  "WORKFLOW_EXECUTION_FAILED",
      "4":  "WORKFLOW_EXECUTION_TIMED_OUT",
      "5":  "WORKFLOW_TASK_SCHEDULED",
      "6":  "WORKFLOW_TASK_STARTED",
      "7":  "WORKFLOW_TASK_COMPLETED",
      "8":  "WORKFLOW_TASK_TIMED_OUT",
      "9":  "WORKFLOW_TASK_FAILED",
      "10": "ACTIVITY_TASK_SCHEDULED",
      "11": "ACTIVITY_TASK_STARTED",
      "12": "ACTIVITY_TASK_COMPLETED",
      "13": "ACTIVITY_TASK_FAILED",
      "14": "ACTIVITY_TASK_TIMED_OUT",
      "15": "ACTIVITY_TASK_CANCEL_REQUESTED",
      "16": "ACTIVITY_TASK_CANCELED",
      "17": "TIMER_STARTED",
      "18": "TIMER_FIRED",
      "19": "TIMER_CANCELED",
      "20": "WORKFLOW_EXECUTION_CANCEL_REQUESTED",
      "21": "WORKFLOW_EXECUTION_CANCELED",
      "22": "REQUEST_CANCEL_EXTERNAL_WORKFLOW_EXECUTION_INITIATED",
      "23": "REQUEST_CANCEL_EXTERNAL_WORKFLOW_EXECUTION_FAILED",
      "24": "EXTERNAL_WORKFLOW_EXECUTION_CANCEL_REQUESTED",
      "25": "MARKER_RECORDED",
      "26": "WORKFLOW_EXECUTION_SIGNALED",
      "27": "WORKFLOW_EXECUTION_TERMINATED",
      "28": "WORKFLOW_EXECUTION_CONTINUED_AS_NEW",
      "29": "CHILD_WORKFLOW_EXECUTION_STARTED",
      "30": "START_CHILD_WORKFLOW_EXECUTION_INITIATED",
    };

    const normalizeEventType = (raw: unknown): string => {
      const s = String(raw ?? "");
      // Full string name like "EVENT_TYPE_ACTIVITY_TASK_SCHEDULED"
      if (s.startsWith("EVENT_TYPE_")) return s.slice("EVENT_TYPE_".length);
      // Numeric protobuf value → map via correct enum table
      return NUMERIC_EVENT_TYPE[s] ?? s;
    };

    const events = plainEvents.map((e: any) => ({
      eventId: e.eventId,
      eventTime: safeIso(e.eventTime),
      eventType: normalizeEventType(e.eventType),
      // Expose all raw keys so the debug UI can show what arrived from Temporal
      raw: e,
    }));

    // Build a minimal activity timeline keyed by scheduledEventId
    const activitiesByScheduled = new Map<number, any>();
    const workflow = {
      startedAt: null as string | null,
      closedAt: null as string | null,
      closeEventType: null as string | null,
      resultMessage: null as string | null,
    };

    // Decode a Temporal base64 payload bytes field → parsed JSON
    const decodePayload = (payloads: any[]): any => {
      try {
        const data = payloads?.[0]?.data;
        if (!data) return null;
        const json = Buffer.from(String(data), "base64").toString("utf8");
        return JSON.parse(json);
      } catch {
        return null;
      }
    };

    let workflowCompletionPayload: unknown | null = null;
    let workflowStartInputPayload: unknown | null = null;

    for (const e of plainEvents) {
      const t = safeIso(e?.eventTime);
      const type = normalizeEventType(e?.eventType);

      // After the JSON round-trip, attributes are directly on `e` as named fields
      // (e.g. e.activityTaskScheduledEventAttributes). The `e.attributes` property
      // in protobuf.js is just the oneof discriminator string — we skip it.
      const resolveAttrs = (field: string): any =>
        e?.[field] ?? {};

      if (type === "WORKFLOW_EXECUTION_STARTED") {
        workflow.startedAt = t;
        const startedAttrs = resolveAttrs("workflowExecutionStartedEventAttributes");
        const decodedStart = decodePayload(startedAttrs?.input?.payloads ?? []);
        if (decodedStart !== null) workflowStartInputPayload = decodedStart;
      }
      if (
        type === "WORKFLOW_EXECUTION_COMPLETED" ||
        type === "WORKFLOW_EXECUTION_FAILED" ||
        type === "WORKFLOW_EXECUTION_TERMINATED" ||
        type === "WORKFLOW_EXECUTION_TIMED_OUT" ||
        type === "WORKFLOW_EXECUTION_CANCELED"
      ) {
        workflow.closedAt = t;
        workflow.closeEventType = type;

        // Decode workflow result payload and surface the `message` field
        if (type === "WORKFLOW_EXECUTION_COMPLETED") {
          const attrs = resolveAttrs("workflowExecutionCompletedEventAttributes");
          const decoded = decodePayload(attrs?.result?.payloads ?? []);
          if (decoded !== null) {
            workflowCompletionPayload = decoded;
            console.log("[Temporal] workflow result decoded:", JSON.stringify(decoded).slice(0, 400));
            // Try every known path where `message` can live in the result
            workflow.resultMessage =
              decoded?.message ??
              decoded?.companyMatch?.message ??
              decoded?.searchEligibility?.companyMatch?.message ??
              decoded?.searchEligibility?.message ??
              decoded?.result?.companyMatch?.message ??
              decoded?.result?.message ??
              null;
            console.log("[Temporal] resultMessage:", workflow.resultMessage);
          }
        }
      }

      if (type === "ACTIVITY_TASK_SCHEDULED") {
        const a = resolveAttrs("activityTaskScheduledEventAttributes");
        const scheduledEventId = Number(e.eventId);
        const activityTypeName =
          a?.activityType?.name ??
          a?.activityType ??
          a?.activityTypeName ??
          null;
        activitiesByScheduled.set(scheduledEventId, {
          scheduledEventId,
          activityId: a?.activityId ?? null,
          activityType: activityTypeName,
          scheduledAt: t,
          startedAt: null,
          completedAt: null,
          failedAt: null,
          canceledAt: null,
          timedOutAt: null,
          status: "SCHEDULED",
        });
      }

      if (type === "ACTIVITY_TASK_STARTED") {
        const a = resolveAttrs("activityTaskStartedEventAttributes");
        const scheduledEventId = Number(a?.scheduledEventId);
        const act = activitiesByScheduled.get(scheduledEventId);
        if (act) {
          act.startedAt = t;
          act.status = "STARTED";
        }
      }

      if (type === "ACTIVITY_TASK_COMPLETED") {
        const a = resolveAttrs("activityTaskCompletedEventAttributes");
        const scheduledEventId = Number(a?.scheduledEventId);
        const act = activitiesByScheduled.get(scheduledEventId);
        if (act) {
          act.completedAt = t;
          act.status = "COMPLETED";
        }
      }

      if (type === "ACTIVITY_TASK_FAILED") {
        const a = resolveAttrs("activityTaskFailedEventAttributes");
        const scheduledEventId = Number(a?.scheduledEventId);
        const act = activitiesByScheduled.get(scheduledEventId);
        if (act) {
          act.failedAt = t;
          act.status = "FAILED";
        }
      }

      if (type === "ACTIVITY_TASK_CANCELED") {
        const a = resolveAttrs("activityTaskCanceledEventAttributes");
        const scheduledEventId = Number(a?.scheduledEventId);
        const act = activitiesByScheduled.get(scheduledEventId);
        if (act) {
          act.canceledAt = t;
          act.status = "CANCELED";
        }
      }

      if (type === "ACTIVITY_TASK_TIMED_OUT") {
        const a = resolveAttrs("activityTaskTimedOutEventAttributes");
        const scheduledEventId = Number(a?.scheduledEventId);
        const act = activitiesByScheduled.get(scheduledEventId);
        if (act) {
          act.timedOutAt = t;
          act.status = "TIMED_OUT";
        }
      }
    }

    const activities = Array.from(activitiesByScheduled.values()).sort(
      (a, b) => (a.scheduledEventId ?? 0) - (b.scheduledEventId ?? 0),
    );
    console.log(`[Temporal] activities built (${activities.length}):`, JSON.stringify(activities.map(a => ({ type: a.activityType, status: a.status }))));

    // Best-effort: keep the System Ticket in sync with the latest Temporal activity step.
    // This endpoint is polled by the UI, so we update when history is fetched (no worker/workflow changes required).
    try {
      const ticketPk = await resolveSystemTicketIdByTemporalWorkflowId(workflowId, runId);
      const ticket =
        ticketPk != null ? await prisma.systemTicket.findUnique({ where: { Id: ticketPk } }) : null;

      if (ticket) {
        const skipLifecycleSync = normalizeLegacyTicketStatus(ticket.Status) === "WRITE_OFF";

        const running = activities.find((a) => a.status === "STARTED");
        const lastCompleted = [...activities].reverse().find((a) => a.status === "COMPLETED");
        const stepName =
          (running?.activityType ?? lastCompleted?.activityType ?? null) &&
          typeof (running?.activityType ?? lastCompleted?.activityType) === "string"
            ? String(running?.activityType ?? lastCompleted?.activityType)
            : null;

        let nextStatus: string | null = null;
        let nextAutomation: string | null = null;
        let nextError: string | null | undefined = undefined;

        if (!skipLifecycleSync) {
          if (workflow.closeEventType) {
            if (workflow.closeEventType === "WORKFLOW_EXECUTION_COMPLETED") {
              nextStatus = "WAITING_FOR_USER";
              nextAutomation = "COMPLETED";
              nextError = null;
            } else {
              nextStatus = "WAITING_FOR_USER";
              nextAutomation = "FAILED";
              nextError = workflow.closeEventType;
            }
          } else {
            nextStatus = "WAITING_FOR_SYSTEM";
            nextAutomation = stepName ?? "RUNNING";
          }

          const statusOrAutoChanged = ticket.Status !== nextStatus || ticket.AutomationStatus !== nextAutomation;
          const errorChanged = nextError !== undefined && (ticket.ErrorMessage ?? null) !== nextError;
          const changed = statusOrAutoChanged || errorChanged;

          if (changed) {
            await prisma.systemTicket.update({
              where: { Id: ticket.Id },
              data: {
                Status: nextStatus!,
                AutomationStatus: nextAutomation!,
                ...(nextError !== undefined ? { ErrorMessage: nextError } : {}),
              },
            });
            if (statusOrAutoChanged) {
              await TicketService.recordTimelineStatusChange(
                prisma,
                ticket.Id,
                { Status: ticket.Status, AutomationStatus: ticket.AutomationStatus },
                { Status: nextStatus!, AutomationStatus: nextAutomation! },
                { reason: "temporal_history_fetch", actorName: "System" },
              );
            }
          }
        }

        // Separate billing-summary ticket; parent denial ticket assignees unchanged.
        if (!skipLifecycleSync && workflow.closeEventType === "WORKFLOW_EXECUTION_COMPLETED") {
          try {
            await TicketService.ensureOhidBillingSummaryTicket(prisma, ticket.Id, {
              activities: activities.map((a) => ({
                activityType: typeof a.activityType === "string" ? a.activityType : null,
                status: typeof a.status === "string" ? a.status : String(a.status ?? ""),
              })),
              closeEventType: workflow.closeEventType ?? null,
              workflowResult: workflowCompletionPayload,
              workflowStartInput: workflowStartInputPayload,
            });
          } catch (repErr) {
            console.warn("[Tickets] ensureOhidBillingSummaryTicket (history fetch):", messageFromUnknown(repErr));
          }
        }
      }
    } catch (e) {
      console.warn("[Tickets] Failed to sync ticket from Temporal history:", messageFromUnknown(e));
    }

    return res.json({
      workflowId,
      runId: runId ?? null,
      workflow,
      activities,
      events,
      historyError: temporalHistoryErrorForClient(historyResp),
    });
  } catch (err: unknown) {
    console.error("Error fetching Temporal history:", err);
    return res.status(500).json({ message: "Failed to fetch workflow history" });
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

// --- Charge Notes API (per-charge notes history) ---

// Get all notes for a given charge (by ChargesReportData Id)
app.get("/api/charges/:id/notes", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid charge id" });
  }

  try {
    const notes = await prisma.chargeNote.findMany({
      where: { ChargeReportDataId: BigInt(id) },
      orderBy: { CreatedDate: "desc" },
    });

    return res.json(notes);
  } catch (err) {
    console.error("Error in GET /api/charges/:id/notes:", err);
    return res.status(500).json({ message: "Failed to load charge notes" });
  }
});

// Create a new note for a charge
app.post("/api/charges/:id/notes", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid charge id" });
  }

  const { note, noteCategoryName } = req.body ?? {};

  if (!note || typeof note !== "string" || note.trim() === "") {
    return res.status(400).json({ message: "note is required" });
  }

  try {
    const charge = await prisma.chargesReportData.findUnique({
      where: { Id: BigInt(id) },
      select: { Id: true },
    });

    if (!charge) {
      return res.status(404).json({ message: "Charge not found" });
    }

    const created = await prisma.chargeNote.create({
      data: {
        ChargeReportDataId: charge.Id,
        Note: note.trim(),
        NoteCategoryName:
          typeof noteCategoryName === "string" && noteCategoryName.trim() !== ""
            ? noteCategoryName.trim()
            : null,
        CreatedBy: (user.email ?? "SYSTEM").substring(0, 15),
        CreatedDate: new Date(),
      },
    });

    return res.status(201).json(created);
  } catch (err) {
    console.error("Error in POST /api/charges/:id/notes:", err);
    return res.status(500).json({ message: "Failed to create charge note" });
  }
});

// Update an existing charge note
app.patch("/api/charge-notes/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid note id" });
  }

  const { note, noteCategoryName } = req.body ?? {};

  if (
    (note === undefined || note === null) &&
    (noteCategoryName === undefined || noteCategoryName === null)
  ) {
    return res.status(400).json({ message: "No updatable fields provided" });
  }

  const data: Prisma.ChargeNoteUpdateInput = {
    ModifiedBy: (user.email ?? "SYSTEM").substring(0, 15),
    ModifiedDate: new Date(),
  };

  if (typeof note === "string") {
    if (note.trim() === "") {
      return res.status(400).json({ message: "note cannot be empty" });
    }
    data.Note = note.trim();
  }

  if (typeof noteCategoryName === "string") {
    data.NoteCategoryName =
      noteCategoryName.trim() === "" ? null : noteCategoryName.trim();
  }

  try {
    const updated = await prisma.chargeNote.update({
      where: { Id: id },
      data,
    });

    return res.json(updated);
  } catch (err: unknown) {
    console.error("Error in PATCH /api/charge-notes/:id:", err);
    if (prismaClientErrorCode(err) === "P2025") {
      return res.status(404).json({ message: "Charge note not found" });
    }
    return res.status(500).json({ message: "Failed to update charge note" });
  }
});

// Delete a charge note
app.delete("/api/charge-notes/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid note id" });
  }

  try {
    await prisma.chargeNote.delete({
      where: { Id: id },
    });

    return res.status(204).end();
  } catch (err: unknown) {
    console.error("Error in DELETE /api/charge-notes/:id:", err);
    if (prismaClientErrorCode(err) === "P2025") {
      return res.status(404).json({ message: "Charge note not found" });
    }
    return res.status(500).json({ message: "Failed to delete charge note" });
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
      where: { Deleted: "NO", InsuranceCompanyName: { not: null } },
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

  const { page, pageSize, search } = req.query;

  // When pagination or search is requested, return a paginated response
  if (page || pageSize || search) {
    const pageNum = Number(page) > 0 ? Number(page) : 1;
    const limit = Number(pageSize) > 0 ? Number(pageSize) : 50;
    const skip = (pageNum - 1) * limit;

    const where: Prisma.ConfigAdjustmentReasonCodeWhereInput = {};

    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim();
      where.OR = [
        { ReasonCode: { contains: q } },
        { Code: { contains: q } },
        { GroupCode: { contains: q } },
        { Description: { contains: q } },
        { CodeDescription: { contains: q } },
        { CategoryDescription: { contains: q } },
      ];
    }

    try {
      const [rows, total] = await prisma.$transaction([
        prisma.configAdjustmentReasonCode.findMany({
          where,
          orderBy: { ReasonCode: "asc" },
          skip,
          take: limit,
        }),
        prisma.configAdjustmentReasonCode.count({ where }),
      ]);

      const data = rows.map((r) => {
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

      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

      return res.json({
        data,
        total,
        page: pageNum,
        pageSize: limit,
        totalPages,
      });
    } catch (err) {
      console.error("Error in paginated /api/carc:", err);
      return res.status(500).json({ message: "Failed to load CARC codes" });
    }
  }

  // Legacy simple list with in-memory cache (used when no pagination/search)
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

app.get("/api/carc/all", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{
      ReasonCode: string | null;
      Description: string | null;
    }>>(`
      SELECT ReasonCode, CodeDescription AS Description 
      FROM [dbo].[ConfigAdjustmentReasonCode]
      UNION
      SELECT ReasonCode, Description 
      FROM [dbo].[AdjustmentReasonCode]
      ORDER BY ReasonCode
    `);
    const data = rows
      .map((r) => {
        const carcCode = (r.ReasonCode || "").trim();
        const description = (r.Description || "").trim();
        return { carcCode, description };
      })
      .filter((item) => item.carcCode !== ""); // Filter out empty codes
    return res.json(data);
  } catch (err) {
    console.error("Error in /api/carc/all:", err);
    return res
      .status(500)
      .json({ message: "Failed to load CARC codes", error: publicApiErrorDetail(err) });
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
    const { groupCode, codePart, reasonCode } = normalizeCarcCode(carcCode);
    const rawDesc = (description ?? "").trim();
    // CodeDescription is VarChar(2000); enforce that limit defensively
    const desc = rawDesc.length > 2000 ? rawDesc.slice(0, 2000) : rawDesc;
    const activeFlag = isActive === false ? 0 : 1;

    // First, try updating an existing row without touching computed columns.
    // Use GroupCode + Code to match, since ReasonCode formatting may differ (e.g. "CO-40" vs "CO40").
    const updated = await prisma.configAdjustmentReasonCode.updateMany({
      where: {
        GroupCode: groupCode,
        Code: codePart,
      },
      data: {
        // Many columns on this view are computed; only update safe, non-computed fields.
        CodeType:
          typeof sourceVersion === "string" && sourceVersion.trim() !== ""
            ? sourceVersion.trim().slice(0, 12) // CodeType VarChar(12)
            : "CUSTOM",
        ActiveFlag: activeFlag,
      },
    });

    // If no row was updated, insert a new one using raw SQL.
    // We still avoid touching computed columns like ReasonCode, but we must
    // provide non-null values for required base-table columns such as Category.
    if (updated.count === 0) {
      await prisma.$executeRaw`
        INSERT INTO [ConfigAdjustmentReasonCode] (
          [GroupCode],
          [Code],
          [CodeType],
          [Category],
          [CategoryDescription],
          [CodeDescription],
          [ActiveFlag]
        )
        VALUES (
          ${groupCode},
          ${codePart},
          ${typeof sourceVersion === "string" && sourceVersion.trim() !== ""
          ? sourceVersion.trim().slice(0, 12)
          : "CUSTOM"
        },
          ${""},
          ${""},
          ${desc},
          ${activeFlag}
        )
      `;
    }

    carcCache = null; // bust cache

    return res.status(201).json({
      carcCode: reasonCode,
      description: desc,
      isActive: activeFlag !== 0,
      sourceVersion: sourceVersion || "CUSTOM",
    });
  } catch (err: unknown) {
    console.error("Error in POST /api/carc:", err);

    // Handle duplicate key (CARC already exists) with a clear, user-friendly error
    const code = prismaClientErrorCode(err);
    const isPrismaKnown = code === "P2010" || code === "P2002";
    const sqlCode = prismaClientMetaSqlCode(err);
    if (isPrismaKnown && sqlCode === "2627") {
      // 2627 = SQL Server unique key violation
      return res.status(409).json({
        message: "A CARC code with this code already exists. Please use a different CARC code.",
        code: "CARC_ALREADY_EXISTS",
      });
    }

    return res.status(500).json({
      message: "Failed to save CARC code",
      error: publicApiErrorDetail(err),
    });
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
    const { groupCode, codePart, reasonCode } = normalizeCarcCode(codeParam);
    const desc = (description ?? "").trim();
    const activeFlag = isActive === false ? 0 : 1;

    await prisma.configAdjustmentReasonCode.updateMany({
      where: {
        GroupCode: groupCode,
        Code: codePart,
      },
      data: {
        // Only update non-computed metadata fields
        CodeType: sourceVersion || undefined,
        ActiveFlag: activeFlag,
      },
    });

    carcCache = null;

    return res.json({
      carcCode: reasonCode,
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
    const { groupCode, codePart } = normalizeCarcCode(codeParam);
    await prisma.configAdjustmentReasonCode.deleteMany({
      where: {
        GroupCode: groupCode,
        Code: codePart,
      },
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

  const { page, pageSize, search } = req.query;

  // When pagination or search is requested, return a paginated response
  if (page || pageSize || search) {
    const pageNum = Number(page) > 0 ? Number(page) : 1;
    const limit = Number(pageSize) > 0 ? Number(pageSize) : 50;
    const skip = (pageNum - 1) * limit;

    const where: Prisma.ConfigERARemarkCodesWhereInput = {};

    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim();
      where.OR = [
        { RemarkCode: { contains: q } },
        { RemarkMessage: { contains: q } },
      ];
    }

    try {
      const [rows, total] = await prisma.$transaction([
        prisma.configERARemarkCodes.findMany({
          where,
          orderBy: [{ RemarkQualifier: "asc" }, { RemarkCode: "asc" }],
          skip,
          take: limit,
        }),
        prisma.configERARemarkCodes.count({ where }),
      ]);

      const data = rows.map((r) => ({
        rarcCode: (r.RemarkCode ?? "").trim(),
        description: r.RemarkMessage ?? "",
        isActive: r.IsActive ?? true,
        sourceVersion: "",
      }));

      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

      return res.json({
        data,
        total,
        page: pageNum,
        pageSize: limit,
        totalPages,
      });
    } catch (err) {
      console.error("Error in paginated /api/rarc:", err);
      return res.status(500).json({ message: "Failed to load RARC codes" });
    }
  }

  // Legacy simple list with in-memory cache (used when no pagination/search)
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

app.delete("/api/rarc/:code", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const codeParam = req.params.code;
  if (!codeParam) {
    return res.status(400).json({ message: "rarc code is required" });
  }

  try {
    const code = codeParam.trim().toUpperCase();

    await prisma.configERARemarkCodes.deleteMany({
      where: {
        RemarkQualifier: "",
        RemarkCode: code,
      },
    });

    rarcCache = null;

    return res.status(204).end();
  } catch (err) {
    console.error("Error in DELETE /api/rarc/:code:", err);
    return res.status(500).json({ message: "Failed to delete RARC code" });
  }
});

// CARC + RARC combinations with associated actions and descriptions
app.get("/api/carc-rarc-links/with-actions", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const tStart = Date.now();

    // Load links using the shared helper that mirrors the previous
    // getCarcRarcLinksWithActions() logic (links + actions + descriptions).
    const links = await getCarcRarcLinksWithActions();

    // 4) Optional search and filter parameters (used by CARC/RARC Master page)
    const { search, group, denial } = req.query;

    let filtered = links;

    if (typeof search === "string" && search.trim() !== "") {
      const q = search.trim().toLowerCase();
      filtered = filtered.filter((link) => {
        return (
          link.carcCode.toLowerCase().includes(q) ||
          link.rarcCode.toLowerCase().includes(q) ||
          (link.carcDescription ?? "").toLowerCase().includes(q) ||
          (link.rarcDescription ?? "").toLowerCase().includes(q)
        );
      });
    }

    if (typeof group === "string" && group !== "" && group !== "all") {
      filtered = filtered.filter((link) => {
        const code = link.carcCode || "";
        const gc = code.startsWith("CO")
          ? "CO"
          : code.startsWith("PR")
            ? "PR"
            : code.startsWith("OA")
              ? "OA"
              : code.startsWith("PI")
                ? "PI"
                : "Other";
        return gc === group;
      });
    }

    if (typeof denial === "string" && denial !== "" && denial !== "all") {
      if (denial === "denial") {
        filtered = filtered.filter((link) => link.isDenial === true);
      } else if (denial === "non-denial") {
        filtered = filtered.filter((link) => link.isDenial !== true);
      }
    }

    const duration = Date.now() - tStart;
    log(
      `GET /api/carc-rarc-links/with-actions returned ${filtered.length} (from ${links.length}) in ${duration}ms`,
      "carc-rarc",
    );

    return res.json(filtered);
  } catch (err) {
    console.error("Error in /api/carc-rarc-links/with-actions:", err);
    return res
      .status(500)
      .json({ message: "Failed to load CARC/RARC combinations with actions" });
  }
});

// Lightweight config endpoint to update CARC+RARC link metadata (e.g., isDenial flag)
// This currently stores overrides in memory for the lifetime of the server process.
app.patch("/api/carc-rarc-links/:carcCode/:rarcCode", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const carcCodeParam = req.params.carcCode;
  const rarcCodeParam = req.params.rarcCode;

  if (!carcCodeParam) {
    return res.status(400).json({ message: "carcCode is required" });
  }

  const { isDenial, category, notes } = req.body ?? {};

  // Validate payload (for now we only support isDenial/category/notes)
  if (
    typeof isDenial !== "boolean" &&
    typeof category !== "string" &&
    typeof notes !== "string" &&
    (category !== null && notes !== null)
  ) {
    return res.status(400).json({
      message: "At least one of isDenial, category, or notes must be provided.",
    });
  }

  try {
    const carcCode = carcCodeParam.trim().toUpperCase();
    const rarcCode = (rarcCodeParam ?? "NONE").trim().toUpperCase() || "NONE";
    const key = makeCarcRarcKey(carcCode, rarcCode);

    const existing = carcRarcOverrides.get(key) ?? {};
    const updated: CarcRarcOverride = {
      ...existing,
      ...(typeof isDenial === "boolean" ? { isDenial } : {}),
      ...(typeof category === "string" || category === null ? { category } : {}),
      ...(typeof notes === "string" || notes === null ? { notes } : {}),
    };

    carcRarcOverrides.set(key, updated);

    return res.json({
      carcCode,
      rarcCode,
      ...updated,
    });
  } catch (err) {
    console.error("Error in PATCH /api/carc-rarc-links/:carcCode/:rarcCode:", err);
    return res.status(500).json({ message: "Failed to update CARC/RARC link" });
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

// --- Denial Rules API (backed by SQL table DenialRule) ---

// List denial rules with search, filters, and optional pagination
app.get("/api/denial-rules", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { search, denial, category, page, pageSize } = req.query;

  const q = typeof search === "string" ? search.trim().toLowerCase() : "";
  const denialFilter =
    typeof denial === "string" && denial !== "" && denial !== "all"
      ? denial
      : "all";
  const categoryFilter =
    typeof category === "string" && category !== "" && category !== "_all"
      ? category
      : "";

  const where: Prisma.DenialRuleWhereInput = {};

  if (q) {
    where.OR = [
      { CarcCode: { contains: q } },
      { RarcCode: { contains: q } },
      { Category: { contains: q } },
      { Notes: { contains: q } },
    ];
  }

  if (categoryFilter) {
    where.Category = categoryFilter;
  }

  if (denialFilter === "denial") {
    where.IsDenial = true;
  } else if (denialFilter === "non-denial") {
    where.IsDenial = false;
  }

  try {
    const allRows = await prisma.denialRule.findMany({
      where,
      orderBy: { Id: "asc" },
    });

    const all: DenialRuleRecord[] = allRows.map(mapDenialRuleRow);

    const denialCount = all.filter(
      (r) => r.isDenial && r.isActive,
    ).length;
    const nonDenialCount = all.filter(
      (r) => !r.isDenial && r.isActive,
    ).length;
    const inactiveCount = all.filter((r) => !r.isActive).length;

    // If a page is specified, return a paginated response with metadata.
    if (typeof page === "string" && page.trim() !== "") {
      const pageNum = Number(page) > 0 ? Number(page) : 1;
      const limit =
        typeof pageSize === "string" && Number(pageSize) > 0
          ? Number(pageSize)
          : 25;

      const total = all.length;
      const totalPages = total === 0 ? 1 : Math.ceil(total / limit);
      const safePage = Math.min(Math.max(pageNum, 1), totalPages);
      const start = (safePage - 1) * limit;
      const data = all.slice(start, start + limit);

      return res.json({
        data,
        total,
        page: safePage,
        pageSize: limit,
        denialCount,
        nonDenialCount,
        inactiveCount,
      });
    }

    // Backwards-compatible response (no pagination / metadata)
    return res.json(all);
  } catch (err) {
    console.error("Error in GET /api/denial-rules:", err);
    return res.status(500).json({ message: "Failed to load denial rules" });
  }
});

// Create a new denial rule
app.post("/api/denial-rules", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const body = req.body ?? {};
  const carcCode = (body.carcCode ?? "").trim().toUpperCase();

  if (!carcCode) {
    return res
      .status(400)
      .json({ message: "carcCode is required to create a denial rule" });
  }

  try {
    const created = await prisma.denialRule.create({
      data: {
        CarcCode: carcCode,
        RarcCode:
          typeof body.rarcCode === "string" && body.rarcCode.trim() !== ""
            ? body.rarcCode.trim().toUpperCase()
            : null,
        GroupCode:
          typeof body.groupCode === "string" && body.groupCode.trim() !== ""
            ? body.groupCode.trim().toUpperCase()
            : null,
        IsDenial: body.isDenial !== false,
        Category:
          typeof body.category === "string" && body.category.trim() !== ""
            ? body.category.trim()
            : null,
        Priority:
          typeof body.priority === "number" && Number.isFinite(body.priority)
            ? body.priority
            : 0,
        Notes:
          typeof body.notes === "string" && body.notes.trim() !== ""
            ? body.notes.trim()
            : null,
        IsActive: body.isActive !== false,
      },
    });

    return res.status(201).json(mapDenialRuleRow(created));
  } catch (err) {
    console.error("Error in POST /api/denial-rules:", err);
    return res.status(500).json({ message: "Failed to create denial rule" });
  }
});

// Update an existing denial rule
app.patch("/api/denial-rules/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid denial rule id" });
  }

  const body = req.body ?? {};

  try {
    const current = await prisma.denialRule.findUnique({
      where: { Id: id },
    });

    if (!current) {
      return res.status(404).json({ message: "Denial rule not found" });
    }

    const updated = await prisma.denialRule.update({
      where: { Id: id },
      data: {
        CarcCode:
          typeof body.carcCode === "string" && body.carcCode.trim() !== ""
            ? body.carcCode.trim().toUpperCase()
            : current.CarcCode,
        RarcCode:
          typeof body.rarcCode === "string"
            ? body.rarcCode.trim() === ""
              ? null
              : body.rarcCode.trim().toUpperCase()
            : current.RarcCode,
        GroupCode:
          typeof body.groupCode === "string"
            ? body.groupCode.trim() === ""
              ? null
              : body.groupCode.trim().toUpperCase()
            : current.GroupCode,
        IsDenial:
          typeof body.isDenial === "boolean"
            ? body.isDenial
            : current.IsDenial,
        Category:
          typeof body.category === "string"
            ? body.category.trim() === ""
              ? null
              : body.category.trim()
            : current.Category,
        Priority:
          typeof body.priority === "number" && Number.isFinite(body.priority)
            ? body.priority
            : current.Priority,
        Notes:
          typeof body.notes === "string"
            ? body.notes.trim() === ""
              ? null
              : body.notes.trim()
            : current.Notes,
        IsActive:
          typeof body.isActive === "boolean"
            ? body.isActive
            : current.IsActive,
      },
    });

    return res.json(mapDenialRuleRow(updated));
  } catch (err) {
    console.error("Error in PATCH /api/denial-rules/:id:", err);
    return res.status(500).json({ message: "Failed to update denial rule" });
  }
});

// Delete a denial rule
app.delete("/api/denial-rules/:id", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: "Invalid denial rule id" });
  }

  try {
    const existing = await prisma.denialRule.findUnique({
      where: { Id: id },
    });

    if (!existing) {
      return res.status(404).json({ message: "Denial rule not found" });
    }

    await prisma.denialRule.delete({
      where: { Id: id },
    });
    return res.status(204).end();
  } catch (err) {
    console.error("Error in DELETE /api/denial-rules/:id:", err);
    return res.status(500).json({ message: "Failed to delete denial rule" });
  }
});

// Summary metrics for Denials Workbench
app.get("/api/denials/summary", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const baseWhere = buildDenialsBaseWhere(req.query);
    

    // Actual denials (non-patient-responsibility) - Denial = Yes, exclude PR group
    const actualWhere: Prisma.ChargesReportDataWhereInput = {
      ...baseWhere,
      Denial: "Yes",
      Deleted:"NO",
      DueBy: {
        not: null,
        notIn: ["", "Patient", "patient", "PATIENT"]
      }
      //OR: [{ ReasonCode1: null }, { NOT: { ReasonCode1: { startsWith: "PR" } } }],
    };

    const patientRespWhere: Prisma.ChargesReportDataWhereInput = {
      ...baseWhere,
      Denial: "Yes",
      Deleted:"NO",
      ReasonCode1: { startsWith: "PR" },
      DueBy: {
        not: null,
        notIn: ["", "Patient", "patient", "PATIENT"]
      },
    };
    

     // console.log("[actualWhere]", JSON.stringify(actualWhere, null, 2));
      //console.log("[patientRespWhere]", JSON.stringify(patientRespWhere, null, 2));

    const [actualAgg, patientAgg, totalChargesAgg, pendingReviewAgg, resolutionSample] =
      await prisma.$transaction([
        prisma.chargesReportData.aggregate({
          where: actualWhere,
          _sum: { DueAmount: true },
          _count: { _all: true },
        }),
        prisma.chargesReportData.aggregate({
          where: patientRespWhere,
          _sum: { DueAmount: true },
          _count: { _all: true },
        }),
        prisma.chargesReportData.aggregate({
          where:{ ...baseWhere, Deleted:"NO" },
          _sum: { ChargeAmount: true },
        }),
        prisma.chargesReportData.aggregate({
          where: { ...baseWhere, Denial: "Yes", ReviewNeeded: true, Deleted:"NO" },
          _count: { _all: true },
        }),
        prisma.chargesReportData.findMany({
          where: { ...baseWhere, Denial: "Yes", Deleted:"NO" },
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
    const totalDenials = (actualAgg._sum.DueAmount ?? 0) + (patientAgg._sum.DueAmount ?? 0);

    // Approximate denial rate by revenue
    const denialRate =
      totalCharges > 0 ? Number(((totalDenials / totalCharges) * 100).toFixed(1)) : 0;

    // Approximate average resolution days from DOS/CreatedDate to RemitDate/now
    let avgResolutionDays = 0;
    const reasonCounts: Record<string, { count: number; description: string }> = {};

    const toDateValue = (value: unknown): Date | null => {
      if (value == null || value === "") return null;
      if (value instanceof Date) return value;
      if (typeof value === "string" || typeof value === "number") {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? null : d;
      }
      return null;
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
        amount: actualAgg._sum.DueAmount ?? 0,
      },
      patientResponsibility: {
        count: patientAgg._count._all ?? 0,
        amount: patientAgg._sum.DueAmount ?? 0,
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
app.get("/api/nopayments/search", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { page, pageSize } = req.query;

  // Base filters + only denied claims (DueBy not blank and not Patient)
  const where: Prisma.ChargesReportDataWhereInput = {
    ...buildDenialsBaseWhere(req.query),    
    Denial: "Yes",    
    DueBy: {
      not: null,
      notIn: ["", "Patient", "patient", "PATIENT"]
    }
  };

  try {
    const tStart = Date.now();

    const findStart = Date.now();
    const rows = await prisma.chargesReportData.findMany({
      where,      
      orderBy: { DosDate: "desc" },
      // Only select columns actually used by the Denials table + AI dialog
      select: {
        Id: true,
        ClaimId: true,
        PatientName: true,
        InsuranceCompanyName: true,
        PaymentReceived:true,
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
        DueAmount: true,
      },
    });
    const findDuration = Date.now() - findStart;

    const countStart = Date.now();
    const total = await prisma.chargesReportData.count({ where });
    const countDuration = Date.now() - countStart;

    const totalDuration = Date.now() - tStart;

    log(
      `GET /api/nppayments/search: findMany=${findDuration}ms, count=${countDuration}ms, total=${totalDuration}ms`,
      "denials",
    );

    return res.json({
      data: rows,
      total      
    });
  } catch (err) {
    console.error("Error in /api/nppayments/search:", err);
    return res.status(500).json({ message: "Failed to load denials" });
  }
});

// Paginated denials search for the workbench table
app.get("/api/nopaymentsposted/search", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { page, pageSize } = req.query;

  // Base filters + only denied claims
  const where: Prisma.ChargesReportDataWhereInput = {
    ...buildBaseWhere(req.query),        
    DueBy: {
      not: null,
      notIn: ["", "Patient", "patient", "PATIENT"]
    },
    PaymentReceived:"No",
    Deleted:"NO",
    DueAmount: { gt: 0 }  
  };

  try {
    const tStart = Date.now();

    const findStart = Date.now();
    const rows = await prisma.chargesReportData.findMany({
      where,      
      orderBy: { DosDate: "desc" },
      // Only select columns actually used by the Denials table + AI dialog
      select: {
        Id: true,
        ClaimId: true,
        PatientName: true,
        InsuranceCompanyName: true,
        PrimaryInsuranceCompanyName: true,
        PaymentReceived:true,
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
        DueAmount: true,
      },
    });
    const findDuration = Date.now() - findStart;

    const countStart = Date.now();
    const total = await prisma.chargesReportData.count({ where });
    const countDuration = Date.now() - countStart;

    const totalDuration = Date.now() - tStart;

    log(
      `GET /api/nopaymentsposted/search: findMany=${findDuration}ms, count=${countDuration}ms, total=${totalDuration}ms`,
      "denials",
    );

    return res.json({
      data: rows,
      total      
    });
  } catch (err) {
    console.error("Error in /api/nppayments/search:", err);
    return res.status(500).json({ message: "Failed to load denials" });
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
  const where: Prisma.ChargesReportDataWhereInput = {
    ...buildDenialsBaseWhere(req.query),
    Denial: "Yes",
  };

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
        PrimaryInsuranceCompanyName: true,
        SecondaryInsuranceCompanyName: true,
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
        PaymentPostDate:true,
        ClaimSentDate:true,
        ChargeNoteDate:true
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

// --- AI Denial Assistant API ---

// --- LLM Settings API (stored in SQL Server dbo.LlmSettings) ---

type LlmSettings = {
  provider: string;
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string | null;
};

/** Single-row SELECT aliases from `dbo.LlmSettings` in `getActiveLlmSettings` (SQL Server runtime types vary). */
type LlmSettingsDbRow = {
  provider: unknown;
  model: unknown;
  temperature: unknown;
  maxTokens: unknown;
  systemPrompt: unknown;
};

async function ensureLlmSettingsTableExists(): Promise<void> {
  // Idempotent: local dev shouldn't require manual SQL.
  // SQL Server doesn't support CREATE TABLE IF NOT EXISTS.
  await prisma.$executeRawUnsafe(`
-- Prefer PascalCase table name (no underscores): dbo.LlmSettings
-- Backward compatibility: if an older dbo.llm_settings exists, rename it.
IF OBJECT_ID(N'[dbo].[LlmSettings]', N'U') IS NULL AND OBJECT_ID(N'[dbo].[llm_settings]', N'U') IS NOT NULL
BEGIN
  BEGIN TRY
    EXEC sp_rename N'dbo.llm_settings', N'LlmSettings';
  END TRY BEGIN CATCH END CATCH;
END

IF OBJECT_ID(N'[dbo].[LlmSettings]', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[LlmSettings] (
    [Id] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_LlmSettings] PRIMARY KEY,
    [Provider] VARCHAR(50) NOT NULL CONSTRAINT [DF_llm_settings_Provider] DEFAULT ('openai'),
    [Model] VARCHAR(100) NOT NULL CONSTRAINT [DF_llm_settings_Model] DEFAULT ('gpt-4o-mini'),
    [Temperature] DECIMAL(3,2) NULL CONSTRAINT [DF_llm_settings_Temperature] DEFAULT (0.70),
    [MaxTokens] INT NULL CONSTRAINT [DF_llm_settings_MaxTokens] DEFAULT (1000),
    [SystemPrompt] NVARCHAR(MAX) NULL,
    [IsActive] BIT NOT NULL CONSTRAINT [DF_llm_settings_IsActive] DEFAULT (1),
    [UpdatedAt] DATETIME2 NULL CONSTRAINT [DF_llm_settings_UpdatedAt] DEFAULT (SYSUTCDATETIME()),
    [UpdatedBy] VARCHAR(100) NULL
  );
END
ELSE
BEGIN
  -- Backward-compat migration: earlier versions used snake_case column names.
  -- Keep this block safe (ignore errors) so environments without rename permissions don't break.
  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'id') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'Id') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.id', N'Id', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'provider') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'Provider') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.provider', N'Provider', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'model') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'Model') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.model', N'Model', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'temperature') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'Temperature') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.temperature', N'Temperature', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'max_tokens') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'MaxTokens') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.max_tokens', N'MaxTokens', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'system_prompt') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'SystemPrompt') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.system_prompt', N'SystemPrompt', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'is_active') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'IsActive') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.is_active', N'IsActive', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'updated_at') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'UpdatedAt') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.updated_at', N'UpdatedAt', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.LlmSettings', N'updated_by') IS NOT NULL AND COL_LENGTH(N'dbo.LlmSettings', N'UpdatedBy') IS NULL
      EXEC sp_rename N'dbo.LlmSettings.updated_by', N'UpdatedBy', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;
END
`);
}

async function ensureCarcRarcLlmCacheTableExists(): Promise<void> {
  // Idempotent: local dev shouldn't require manual SQL.
  // SQL Server doesn't support CREATE TABLE IF NOT EXISTS.
  await prisma.$executeRawUnsafe(`
-- Prefer PascalCase table + column names (no underscores): dbo.CarcRarcLlmCache
-- Backward compatibility: if an older dbo.carc_rarc_llm_cache exists, rename it.
IF OBJECT_ID(N'[dbo].[CarcRarcLlmCache]', N'U') IS NULL AND OBJECT_ID(N'[dbo].[carc_rarc_llm_cache]', N'U') IS NOT NULL
BEGIN
  BEGIN TRY
    EXEC sp_rename N'dbo.carc_rarc_llm_cache', N'CarcRarcLlmCache';
  END TRY BEGIN CATCH END CATCH;
END

IF OBJECT_ID(N'[dbo].[CarcRarcLlmCache]', N'U') IS NULL
BEGIN
  CREATE TABLE [dbo].[CarcRarcLlmCache] (
    [Id] INT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_CarcRarcLlmCache] PRIMARY KEY,
    [CarcCode] VARCHAR(10) NOT NULL,
    [RarcCode] VARCHAR(20) NOT NULL,
    [LlmModel] VARCHAR(100) NOT NULL,
    [LlmResponse] NVARCHAR(MAX) NOT NULL,
    [ResponseHash] VARCHAR(64) NULL,
    [TokenUsage] INT NULL,
    [ResponseTimeMs] INT NULL,
    [IsPreferred] BIT NOT NULL CONSTRAINT [DF_CarcRarcLlmCache_IsPreferred] DEFAULT (0),
    [CachedDate] DATETIME2 NOT NULL CONSTRAINT [DF_CarcRarcLlmCache_CachedDate] DEFAULT (SYSUTCDATETIME()),
    [LastUsedDate] DATETIME2 NULL,
    [UsageCount] INT NOT NULL CONSTRAINT [DF_CarcRarcLlmCache_UsageCount] DEFAULT (0)
  );
END
ELSE
BEGIN
  -- Backward-compat migration: earlier versions used snake_case column names.
  -- Keep this block safe (ignore errors) so environments without rename permissions don't break.
  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'carc_code') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'CarcCode') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.carc_code', N'CarcCode', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'rarc_code') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'RarcCode') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.rarc_code', N'RarcCode', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'llm_model') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'LlmModel') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.llm_model', N'LlmModel', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'llm_response') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'LlmResponse') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.llm_response', N'LlmResponse', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'response_hash') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'ResponseHash') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.response_hash', N'ResponseHash', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'token_usage') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'TokenUsage') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.token_usage', N'TokenUsage', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'response_time_ms') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'ResponseTimeMs') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.response_time_ms', N'ResponseTimeMs', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'is_preferred') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'IsPreferred') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.is_preferred', N'IsPreferred', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'cached_date') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'CachedDate') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.cached_date', N'CachedDate', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'last_used_date') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'LastUsedDate') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.last_used_date', N'LastUsedDate', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;

  BEGIN TRY
    IF COL_LENGTH(N'dbo.CarcRarcLlmCache', N'usage_count') IS NOT NULL AND COL_LENGTH(N'dbo.CarcRarcLlmCache', N'UsageCount') IS NULL
      EXEC sp_rename N'dbo.CarcRarcLlmCache.usage_count', N'UsageCount', N'COLUMN';
  END TRY BEGIN CATCH END CATCH;
END

-- Index: (CarcCode, RarcCode)
IF OBJECT_ID(N'[dbo].[CarcRarcLlmCache]', N'U') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_CarcRarcLlmCache_Codes'
      AND object_id = OBJECT_ID(N'[dbo].[CarcRarcLlmCache]')
  )
BEGIN
  CREATE INDEX [IX_CarcRarcLlmCache_Codes] ON [dbo].[CarcRarcLlmCache] ([CarcCode], [RarcCode]);
END

-- Index: (LastUsedDate DESC, UsageCount DESC)
IF OBJECT_ID(N'[dbo].[CarcRarcLlmCache]', N'U') IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_CarcRarcLlmCache_Usage'
      AND object_id = OBJECT_ID(N'[dbo].[CarcRarcLlmCache]')
  )
BEGIN
  CREATE INDEX [IX_CarcRarcLlmCache_Usage] ON [dbo].[CarcRarcLlmCache] ([LastUsedDate] DESC, [UsageCount] DESC);
END
`);
}

function toFiniteNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeGoogleModelName(model: unknown, fallback: string): string {
  const raw = typeof model === "string" ? model.trim() : "";
  if (!raw) return fallback;
  // Google model list responses often return "models/<name>".
  // Our URL already includes ".../models/${name}" so strip to avoid "models/models/...".
  const stripped = raw.startsWith("models/") ? raw.slice("models/".length) : raw;
  return stripped.trim() || fallback;
}

function assertGoogleSupportsGenerateContent(modelName: string): void {
  const m = modelName.toLowerCase();
  // Embedding models do not support generateContent (they support embedContent/embedText).
  if (m.includes("embedding") || m.includes("embed")) {
    throw new Error(
      `Google model "${modelName}" does not support generateContent. Choose a generative model like "gemini-1.5-flash" or "gemini-2.5-pro".`,
    );
  }
  // AQA uses generateAnswer, not generateContent.
  if (m === "aqa") {
    throw new Error(
      `Google model "${modelName}" does not support generateContent. Choose a generative model like "gemini-1.5-flash" or "gemini-2.5-pro".`,
    );
  }
}

function parseRetryAfterSecondsFromMessage(message: string): number | null {
  if (!message) return null;
  // Example: "Please retry in 17.078064305s."
  const m = message.match(/retry in\s+([0-9]+(?:\.[0-9]+)?)s/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 ? Math.ceil(n) : null;
}

function maskApiKeyForLogs(key: string): string {
  const k = (key ?? "").trim();
  if (k.length <= 8) return "***";
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

const DEFAULT_LLM_UPSTREAM_FETCH_TIMEOUT_MS = 120_000;
const MIN_LLM_UPSTREAM_FETCH_TIMEOUT_MS = 5_000;
const MAX_LLM_UPSTREAM_FETCH_TIMEOUT_MS = 600_000;

/** AbortSignal for OpenAI / Anthropic / Google API `fetch` (avoids indefinitely hung upstream calls). */
function llmUpstreamFetchSignal(): AbortSignal {
  const raw = envPositiveInt("LLM_UPSTREAM_FETCH_TIMEOUT_MS", DEFAULT_LLM_UPSTREAM_FETCH_TIMEOUT_MS);
  const ms = Math.min(
    Math.max(raw, MIN_LLM_UPSTREAM_FETCH_TIMEOUT_MS),
    MAX_LLM_UPSTREAM_FETCH_TIMEOUT_MS,
  );
  return AbortSignal.timeout(ms);
}

/** Read `{ error: { message?: string } | string }` from vendor JSON error bodies. */
function vendorApiErrorMessage(errBody: unknown): string | undefined {
  if (errBody === null || typeof errBody !== "object") return undefined;
  const e = (errBody as Record<string, unknown>).error;
  if (typeof e === "string") return e;
  if (e !== null && typeof e === "object" && "message" in e) {
    const m = (e as Record<string, unknown>).message;
    return typeof m === "string" ? m : undefined;
  }
  return undefined;
}

function openaiChatCompletionText(d: unknown): string {
  if (d === null || typeof d !== "object") return "";
  const choices = (d as Record<string, unknown>).choices;
  if (!Array.isArray(choices) || choices.length === 0) return "";
  const c0 = choices[0];
  if (c0 === null || typeof c0 !== "object") return "";
  const message = (c0 as Record<string, unknown>).message;
  if (message === null || typeof message !== "object") return "";
  const content = (message as Record<string, unknown>).content;
  return typeof content === "string" ? content.trim() : "";
}

function openaiChatCompletionTotalTokens(d: unknown): number {
  if (d === null || typeof d !== "object") return 0;
  const usage = (d as Record<string, unknown>).usage;
  if (usage === null || typeof usage !== "object") return 0;
  const t = (usage as Record<string, unknown>).total_tokens;
  return typeof t === "number" && Number.isFinite(t) ? t : 0;
}

function anthropicMessagesText(d: unknown): string {
  if (d === null || typeof d !== "object") return "";
  const content = (d as Record<string, unknown>).content;
  if (!Array.isArray(content) || content.length === 0) return "";
  const block = content[0];
  if (block === null || typeof block !== "object") return "";
  const text = (block as Record<string, unknown>).text;
  return typeof text === "string" ? text.trim() : "";
}

function googleGenerateContentText(d: unknown): string {
  if (d === null || typeof d !== "object") return "";
  const candidates = (d as Record<string, unknown>).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return "";
  const c0 = candidates[0];
  if (c0 === null || typeof c0 !== "object") return "";
  const content = (c0 as Record<string, unknown>).content;
  if (content === null || typeof content !== "object") return "";
  const parts = (content as Record<string, unknown>).parts;
  if (!Array.isArray(parts) || parts.length === 0) return "";
  const p0 = parts[0];
  if (p0 === null || typeof p0 !== "object") return "";
  const text = (p0 as Record<string, unknown>).text;
  return typeof text === "string" ? text.trim() : "";
}

/**
 * Calls the active LLM provider with a system + user prompt and returns the text response.
 * Reuses the same provider/key/model resolution as the rest of the LLM routes.
 */
async function callLlmText(systemPrompt: string, userPrompt: string): Promise<string> {
  const settings = await getActiveLlmSettings();

  const openaiKey = (process.env.LLM_API_KEY ?? "").trim();
  const anthropicKey = (process.env.ANTHROPIC_API_KEY ?? "").trim();
  const googleKey = (process.env.GOOGLE_API_KEY ?? "").trim();

  if (settings.provider === "openai") {
    if (!openaiKey) throw new Error("LLM_API_KEY is not configured.");
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: llmUpstreamFetchSignal(),
      headers: { Authorization: `Bearer ${openaiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: settings.model || "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: Number.isFinite(settings.temperature) ? settings.temperature : 0.7,
        max_tokens: settings.maxTokens || 500,
      }),
    });
    if (!r.ok) {
      const err = (await r.json().catch(() => ({}))) as unknown;
      throw new Error(`OpenAI error: ${vendorApiErrorMessage(err) || r.statusText}`);
    }
    const d = (await r.json()) as unknown;
    return openaiChatCompletionText(d);
  }

  if (settings.provider === "anthropic") {
    if (!anthropicKey) throw new Error("ANTHROPIC_API_KEY is not configured.");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: llmUpstreamFetchSignal(),
      headers: { "x-api-key": anthropicKey, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: settings.model || "claude-3-haiku-20240307",
        max_tokens: settings.maxTokens || 500,
        temperature: Number.isFinite(settings.temperature) ? settings.temperature : 0.7,
        system: systemPrompt,
        messages: [{ role: "user", content: [{ type: "text", text: userPrompt }] }],
      }),
    });
    if (!r.ok) {
      const err = (await r.json().catch(() => ({}))) as unknown;
      throw new Error(`Anthropic error: ${vendorApiErrorMessage(err) || r.statusText}`);
    }
    const d = (await r.json()) as unknown;
    return anthropicMessagesText(d);
  }

  if (settings.provider === "google") {
    if (!googleKey) throw new Error("GOOGLE_API_KEY is not configured.");
    const model = settings.model || "gemini-1.5-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${googleKey}`;
    const r = await fetch(url, {
      method: "POST",
      signal: llmUpstreamFetchSignal(),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
        generationConfig: { temperature: settings.temperature, maxOutputTokens: settings.maxTokens || 500 },
      }),
    });
    if (!r.ok) {
      const err = (await r.json().catch(() => ({}))) as unknown;
      throw new Error(`Google AI error: ${vendorApiErrorMessage(err) || r.statusText}`);
    }
    const d = (await r.json()) as unknown;
    return googleGenerateContentText(d);
  }

  throw new Error(`Unsupported LLM provider: ${settings.provider}`);
}

async function getActiveLlmSettings(): Promise<LlmSettings> {
  await ensureLlmSettingsTableExists();

  const rows = await prisma.$queryRaw<LlmSettingsDbRow[]>`
    SELECT TOP 1
      [Provider] as provider,
      [Model] as model,
      [Temperature] as temperature,
      [MaxTokens] as maxTokens,
      [SystemPrompt] as systemPrompt
    FROM [dbo].[LlmSettings]
    WHERE [IsActive] = 1
    ORDER BY [Id] DESC
  `;

  const row = rows?.[0];
  return {
    provider: typeof row?.provider === "string" && row.provider.trim() ? row.provider.trim() : "openai",
    model: typeof row?.model === "string" && row.model.trim() ? row.model.trim() : "gpt-4o-mini",
    temperature: toFiniteNumber(row?.temperature, 0.7),
    maxTokens: Math.max(100, Math.min(4000, Math.trunc(toFiniteNumber(row?.maxTokens, 1000)))),
    systemPrompt: typeof row?.systemPrompt === "string" ? row.systemPrompt : null,
  };
}

type CreateLlmCacheInput = {
  carcCode: string;
  rarcCode: string;
  llmModel: string;
  llmResponse: string;
  responseHash?: string | null;
  tokenUsage?: number | null;
  responseTimeMs?: number | null;
  isPreferred?: boolean;
};

async function getLlmCache(carcCode: string, rarcCode: string, llmModel: string) {
  await ensureCarcRarcLlmCacheTableExists();
  return prisma.carcRarcLlmCache.findFirst({
    where: { CarcCode: carcCode, RarcCode: rarcCode, LlmModel: llmModel },
    orderBy: [{ IsPreferred: "desc" }, { UsageCount: "desc" }, { CachedDate: "desc" }],
  });
}

async function createLlmCache(input: CreateLlmCacheInput) {
  await ensureCarcRarcLlmCacheTableExists();
  return prisma.carcRarcLlmCache.create({
    data: {
      CarcCode: input.carcCode,
      RarcCode: input.rarcCode,
      LlmModel: input.llmModel,
      LlmResponse: input.llmResponse,
      ResponseHash: input.responseHash ?? null,
      TokenUsage: input.tokenUsage ?? null,
      ResponseTimeMs: input.responseTimeMs ?? null,
      IsPreferred: input.isPreferred ?? false,
      UsageCount: 1,
      LastUsedDate: new Date(),
      // CachedDate default handled by DB
    },
  });
}

async function updateLlmCacheUsage(id: number) {
  await ensureCarcRarcLlmCacheTableExists();
  return prisma.carcRarcLlmCache.update({
    where: { Id: id },
    data: {
      UsageCount: { increment: 1 },
      LastUsedDate: new Date(),
    },
  });
}

function normalizeLlmSettingsInput(body: unknown): LlmSettings {
  const b = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const provider = typeof b.provider === "string" ? b.provider.trim().toLowerCase() : "openai";
  const model = typeof b.model === "string" ? b.model.trim() : "gpt-4o-mini";
  const temperature = toFiniteNumber(b.temperature, 0.7);
  const maxTokens = Math.max(100, Math.min(4000, Math.trunc(toFiniteNumber(b.maxTokens, 1000))));
  const systemPrompt =
    typeof b.systemPrompt === "string" && b.systemPrompt.trim() !== ""
      ? b.systemPrompt
      : null;

  if (!["openai", "anthropic", "google"].includes(provider)) {
    throw new Error("Unsupported provider");
  }
  if (!model) {
    throw new Error("Model is required");
  }
  if (temperature < 0 || temperature > 1) {
    throw new Error("Temperature must be between 0 and 1");
  }

  return { provider, model, temperature, maxTokens, systemPrompt };
}

app.get("/api/settings/llm", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const settings = await getActiveLlmSettings();

    const apiKeys = {
      openai: Boolean(process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim() !== ""),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim() !== ""),
      google: Boolean(process.env.GOOGLE_API_KEY && process.env.GOOGLE_API_KEY.trim() !== ""),
    };

    const apiKeyConfigured =
      settings.provider === "openai"
        ? apiKeys.openai
        : settings.provider === "anthropic"
          ? apiKeys.anthropic
          : settings.provider === "google"
            ? apiKeys.google
            : false;

    return res.json({
      apiKeyConfigured,
      apiKeys,
      settings,
    });
  } catch (err: unknown) {
    console.error("Error in GET /api/settings/llm:", err);
    return res.status(500).json({
      message: "Failed to load LLM settings",
      error: publicApiErrorDetail(err),
    });
  }
});

// Dynamically list Google Gemini models available for generateContent in the configured project.
// This calls Google's ListModels endpoint and filters to models that support generateContent.
app.get("/api/settings/llm/google-models", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey || apiKey.trim() === "") {
      return res.status(400).json({
        message: "GOOGLE_API_KEY is not configured on the server.",
      });
    }

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`,
      { method: "GET", signal: llmUpstreamFetchSignal() },
    );

    if (!resp.ok) {
      let details = "";
      try {
        const errorData = (await resp.json()) as unknown;
        const fromVendor = vendorApiErrorMessage(errorData);
        const msg =
          errorData !== null && typeof errorData === "object"
            ? (errorData as Record<string, unknown>).message
            : undefined;
        const fromTop = typeof msg === "string" ? msg : "";
        details = (fromVendor ?? fromTop) || "";
        if (!details) {
          try {
            details = JSON.stringify(errorData);
          } catch {
            details = "";
          }
        }
      } catch {
        // ignore parse errors
      }
      return res.status(502).json({
        message: "Google AI ListModels request failed.",
        error: publicApiErrorDetail(details || resp.statusText, 500),
      });
    }

    const data = (await resp.json()) as unknown;
    const rawModels: unknown[] =
      data !== null &&
      typeof data === "object" &&
      "models" in data &&
      Array.isArray((data as Record<string, unknown>).models)
        ? ((data as Record<string, unknown>).models as unknown[])
        : [];
    const generateModels = rawModels
      .filter((m): m is Record<string, unknown> => m !== null && typeof m === "object")
      .filter(
        (m: Record<string, unknown>) =>
          Array.isArray(m.supportedGenerationMethods) &&
          (m.supportedGenerationMethods as unknown[]).includes("generateContent"),
      )
      .map((m: Record<string, unknown>) => normalizeGoogleModelName(m.name, ""))
      .filter((name: string): name is string => name.length > 0);

    // De-dupe + stable sort
    const unique = Array.from(new Set(generateModels)).sort((a: string, b: string) =>
      a.localeCompare(b),
    );
    return res.json({ models: unique });
  } catch (err: unknown) {
    console.error("Error in GET /api/settings/llm/google-models:", err);
    return res.status(500).json({
      message: "Failed to load Google models",
      error: publicApiErrorDetail(err),
    });
  }
});

app.post("/api/settings/llm", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const input = normalizeLlmSettingsInput(req.body);

    const updatedBy = user.email ?? user.id;

    await ensureLlmSettingsTableExists();

    await prisma.$transaction([
      prisma.$executeRaw`
        UPDATE [dbo].[LlmSettings]
        SET [IsActive] = 0, [UpdatedAt] = SYSUTCDATETIME(), [UpdatedBy] = ${updatedBy}
        WHERE [IsActive] = 1
      `,
      prisma.$executeRaw`
        INSERT INTO [dbo].[LlmSettings]
          ([Provider], [Model], [Temperature], [MaxTokens], [SystemPrompt], [IsActive], [UpdatedAt], [UpdatedBy])
        VALUES
          (${input.provider}, ${input.model}, ${input.temperature}, ${input.maxTokens}, ${input.systemPrompt}, 1, SYSUTCDATETIME(), ${updatedBy})
      `,
    ]);

    return res.json({ success: true });
  } catch (err: unknown) {
    console.error("Error in POST /api/settings/llm:", err);
    return res.status(400).json({
      message: "Failed to save LLM settings",
      error: publicApiErrorDetail(err),
    });
  }
});

app.post("/api/settings/llm/test", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const settings = await getActiveLlmSettings();
    const prompt = settings.systemPrompt || "You are a helpful assistant.";
    let fetchResponse: Awaited<ReturnType<typeof fetch>>;
    let errorPrefix = "";

    if (settings.provider === "openai") {
      const apiKey = process.env.LLM_API_KEY;
      if (!apiKey || apiKey.trim() === "") {
        return res.json({
          success: false,
          message: "LLM_API_KEY is not configured on the server.",
        });
      }

      fetchResponse = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        signal: llmUpstreamFetchSignal(),
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: settings.model,
          messages: [
            { role: "system", content: prompt },
            { role: "user", content: "Reply with: OK" },
          ],
          temperature: settings.temperature,
          max_tokens: Math.min(32, settings.maxTokens),
        }),
      });
      errorPrefix = "OpenAI";
    } else if (settings.provider === "anthropic") {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      if (!apiKey || apiKey.trim() === "") {
        return res.json({
          success: false,
          message: "ANTHROPIC_API_KEY is not configured on the server.",
        });
      }

      fetchResponse = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: llmUpstreamFetchSignal(),
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: settings.model || "claude-3-haiku-20240307",
          max_tokens: Math.min(32, settings.maxTokens),
          temperature: settings.temperature,
          system: prompt,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: "Reply with: OK" }],
            },
          ],
        }),
      });
      errorPrefix = "Anthropic";
    } else if (settings.provider === "google") {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey || apiKey.trim() === "") {
        return res.json({
          success: false,
          message: "GOOGLE_API_KEY is not configured on the server.",
        });
      }

      const googleModel = normalizeGoogleModelName(settings.model, "gemini-1.5-flash");
      try {
        assertGoogleSupportsGenerateContent(googleModel);
      } catch (e: unknown) {
        return res.json({
          success: false,
          message: "Invalid Google model",
          error: publicApiErrorDetail(e),
        });
      }

      console.log("[llm-test] provider=google", {
        model: googleModel,
        apiKey: maskApiKeyForLogs(apiKey),
      });

      fetchResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${googleModel}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          signal: llmUpstreamFetchSignal(),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: `${prompt}\n\nReply with: OK` }],
              },
            ],
            generationConfig: {
              temperature: settings.temperature,
              maxOutputTokens: Math.min(32, settings.maxTokens),
            },
          }),
        },
      );
      errorPrefix = "Google AI";
    } else {
      return res.json({
        success: false,
        message: `Unsupported provider: ${settings.provider}`,
      });
    }

    if (!fetchResponse.ok) {
      let details = "";
      try {
        const errorData = await fetchResponse.json();
        details =
          errorData?.error?.message ||
          errorData?.message ||
          JSON.stringify(errorData);
      } catch {
        // ignore parse errors
      }
      return res.json({
        success: false,
        message: `${errorPrefix} test failed.`,
        error: publicApiErrorDetail(details || fetchResponse.statusText, 500),
      });
    }

    return res.json({ success: true, message: "Connection successful." });
  } catch (err: unknown) {
    console.error("Error in POST /api/settings/llm/test:", err);
    return res.json({
      success: false,
      message: "Connection test failed.",
      error: publicApiErrorDetail(err),
    });
  }
});

// Generate AI recommendations for a denial using configured LLM (OpenAI, Anthropic, or Google)
app.post("/api/llm/generate-actions", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const {
      carcCode: carcCodeRaw,
      rarcCode: rarcCodeRaw,
      carcDescription,
      rarcDescription,
      // Additional clinical context (no PHI)
      cptCode,
      cptDescription,
      icdCodes,
      modifiers,
      placeOfService,
      chargeAmount,
      denialAmount,
      payerName,
      skipCache,
    } = req.body ?? {};

    const carcCode = (typeof carcCodeRaw === "string" ? carcCodeRaw : String(carcCodeRaw ?? "")).trim();
    if (!carcCode) {
      return res.status(400).json({ message: "CARC code is required" });
    }

    const rarcCode =
      typeof rarcCodeRaw === "string" && rarcCodeRaw.trim() !== ""
        ? rarcCodeRaw.trim()
        : "none";

    const shouldSkipCache = skipCache === true;

    const openaiApiKey = process.env.LLM_API_KEY;
    const googleApiKey = process.env.GOOGLE_API_KEY;
    const anthropicApiKey = process.env.ANTHROPIC_API_KEY;

    const settings = await getActiveLlmSettings();

    let providerApiKey: string;
    if (settings.provider === "openai") {
      if (!openaiApiKey || openaiApiKey.trim() === "") {
        return res.status(400).json({
          message: "LLM API key not configured. Please add LLM_API_KEY to environment secrets.",
        });
      }
      providerApiKey = openaiApiKey;
    } else if (settings.provider === "google") {
      if (!googleApiKey || googleApiKey.trim() === "") {
        return res.status(400).json({
          message: "Google AI API key not configured. Please add GOOGLE_API_KEY to environment secrets.",
        });
      }
      providerApiKey = googleApiKey;
    } else if (settings.provider === "anthropic") {
      if (!anthropicApiKey || anthropicApiKey.trim() === "") {
        return res.status(400).json({
          message: "Anthropic API key not configured. Please add ANTHROPIC_API_KEY to environment secrets.",
        });
      }
      providerApiKey = anthropicApiKey;
    } else {
      return res.status(400).json({ message: `Unsupported provider: ${settings.provider}` });
    }

    const requestedModelLabel =
      settings.provider === "openai"
        ? `openai/${settings.model || "gpt-4o-mini"}`
        : settings.provider === "anthropic"
          ? `anthropic/${settings.model || "claude-3-haiku-20240307"}`
          : settings.provider === "google"
            ? `google/${normalizeGoogleModelName(settings.model, "gemini-1.5-flash")}`
            : `unknown/${settings.model || "unknown"}`;

    // Check for existing cached response for this provider/model (unless skipCache is true)
    if (!shouldSkipCache) {
      const existingCache = await getLlmCache(carcCode, rarcCode, requestedModelLabel);
      if (existingCache) {
        await updateLlmCacheUsage(existingCache.Id);
        return res.json({
          response: existingCache.LlmResponse,
          cached: true,
          model: existingCache.LlmModel,
          responseTimeMs: existingCache.ResponseTimeMs ?? undefined,
        });
      }
    }

    // Build the prompt with enhanced clinical context (no PHI - only codes and billing info)
    const systemPrompt =
      settings.systemPrompt ||
      "You are a medical billing specialist assistant helping healthcare organizations resolve claim denials. When given denial codes and clinical context, provide clear, actionable steps to resolve the denial. Focus on billing and coding strategies, documentation requirements, and appeal processes.";

    let clinicalContext = "";
    const icdList = Array.isArray(icdCodes) ? icdCodes.filter(Boolean) : [];
    const modifierList = Array.isArray(modifiers) ? modifiers.filter(Boolean) : [];

    if (cptCode || icdList.length > 0 || modifierList.length > 0 || placeOfService) {
      clinicalContext = `\n\nCLINICAL CONTEXT (for billing analysis only):`;
      if (cptCode) {
        clinicalContext += `\nCPT Code: ${cptCode}${cptDescription ? ` - ${cptDescription}` : ""}`;
      }
      if (icdList.length > 0) {
        clinicalContext += `\nDiagnosis Codes (ICD-10): ${icdList.join(", ")}`;
      }
      if (modifierList.length > 0) {
        clinicalContext += `\nModifiers: ${modifierList.join(", ")}`;
      }
      if (placeOfService) {
        clinicalContext += `\nPlace of Service: ${placeOfService}`;
      }
    }

    let financialContext = "";
    if (chargeAmount || denialAmount || payerName) {
      financialContext = `\n\nFINANCIAL CONTEXT:`;
      if (payerName) financialContext += `\nPayer: ${payerName}`;
      if (chargeAmount) financialContext += `\nCharge Amount: $${chargeAmount}`;
      if (denialAmount) financialContext += `\nDenial Amount: $${denialAmount}`;
    }

    const userPrompt = `Please provide step-by-step action recommendations to resolve a claim denial with the following information:

DENIAL REASON CODES:
CARC Code: ${carcCode}${carcDescription ? ` - ${carcDescription}` : ""}
${rarcCode && rarcCode !== "none" ? `RARC Code: ${rarcCode}${rarcDescription ? ` - ${rarcDescription}` : ""}` : "No RARC code provided"}${clinicalContext}${financialContext}

Please provide:
1. A brief explanation of what this denial means
2. Root cause analysis based on the codes and clinical context
3. 3-5 specific, actionable steps to resolve this denial
4. Required documentation for appeal (if applicable)
5. Coding corrections or modifier recommendations (if applicable)
6. Typical timeline for resolution

Format your response as clear, organized sections.`;

    const startTime = Date.now();
    let llmResponse: string;
    let tokenUsage: number | undefined;
    let modelLabel: string = requestedModelLabel;

    // Call the appropriate LLM API based on provider
    if (settings.provider === "openai") {
      const fetchResponse = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        signal: llmUpstreamFetchSignal(),
        headers: {
          Authorization: `Bearer ${providerApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: settings.model || "gpt-4o-mini",
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: Number.isFinite(Number(settings.temperature)) ? settings.temperature : 0.7,
          max_tokens: settings.maxTokens || 1000,
        }),
      });
      console.log("openai fetchResponse", fetchResponse);
      if (!fetchResponse.ok) {
        let details = "";
        try {
          const errorData = await fetchResponse.json();
          details =
            errorData?.error?.message ||
            errorData?.message ||
            JSON.stringify(errorData);
        } catch {
          // ignore parse errors
        }
        throw new Error(`OpenAI API error: ${details || fetchResponse.statusText}`);
      }

      const data = await fetchResponse.json();
      llmResponse = data?.choices?.[0]?.message?.content ?? "";
      tokenUsage = data?.usage?.total_tokens;
      modelLabel = `openai/${settings.model || "gpt-4o-mini"}`;
    } else if (settings.provider === "anthropic") {
      const fetchResponse = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: llmUpstreamFetchSignal(),
        headers: {
          "x-api-key": providerApiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: settings.model || "claude-3-haiku-20240307",
          max_tokens: settings.maxTokens || 1000,
          temperature: Number.isFinite(Number(settings.temperature)) ? settings.temperature : 0.7,
          system: systemPrompt,
          messages: [
            {
              role: "user",
              content: [{ type: "text", text: userPrompt }],
            },
          ],
        }),
      });
      console.log("anthropic fetchResponse", fetchResponse);
      if (!fetchResponse.ok) {
        let details = "";
        try {
          const errorData = await fetchResponse.json();
          details =
            errorData?.error?.message ||
            errorData?.message ||
            JSON.stringify(errorData);
        } catch {
          // ignore parse errors
        }
        throw new Error(`Anthropic API error: ${details || fetchResponse.statusText}`);
      }

      const data = await fetchResponse.json();
      llmResponse = data?.content?.[0]?.text ?? "";
      tokenUsage = data?.usage
        ? (data.usage.input_tokens || 0) + (data.usage.output_tokens || 0)
        : undefined;
      modelLabel = `anthropic/${settings.model || "claude-3-haiku-20240307"}`;
    } else if (settings.provider === "google") {
      const googleModel = normalizeGoogleModelName(settings.model, "gemini-1.5-flash");
      assertGoogleSupportsGenerateContent(googleModel);
      console.log("[generate-actions] provider=google", {
        model: googleModel,
        apiKey: maskApiKeyForLogs(providerApiKey),
      });
      const fetchResponse = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${googleModel}:generateContent?key=${providerApiKey}`,
        {
          method: "POST",
          signal: llmUpstreamFetchSignal(),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
              },
            ],
            generationConfig: {
              temperature: Number.isFinite(Number(settings.temperature)) ? settings.temperature : 0.7,
              maxOutputTokens: settings.maxTokens || 1000,
            },
          }),
        },
      );
      console.log("google fetchResponse", fetchResponse);
      if (!fetchResponse.ok) {
        let details = "";
        let statusCode = fetchResponse.status;
        try {
          const errorData = await fetchResponse.json();
          details =
            errorData?.error?.message ||
            errorData?.message ||
            JSON.stringify(errorData);
        } catch {
          // ignore parse errors
        }
        // If we're rate-limited / quota-limited, return a 429 with Retry-After so the client can react.
        const maybeRetryAfter = parseRetryAfterSecondsFromMessage(details);
        if (statusCode === 429 || /quota exceeded|rate limit|too many requests/i.test(details)) {
          if (maybeRetryAfter !== null) res.setHeader("Retry-After", String(maybeRetryAfter));
          const detailTail = IS_PRODUCTION ? "" : ` ${details || fetchResponse.statusText}`;
          return res.status(429).json({
            message:
              `Google AI API rate limit/quota exceeded. ` +
              `Check billing/quota in Google AI Studio / GCP.` +
              detailTail,
            error: publicApiErrorDetail(details || fetchResponse.statusText, 500),
            retryAfterSeconds: maybeRetryAfter ?? undefined,
            provider: "google",
            model: `google/${googleModel}`,
          });
        }

        // Other non-OK Google errors: bubble up as 502 to distinguish upstream failures from our server errors.
        return res.status(502).json({
          message: "Google AI API request failed.",
          error: publicApiErrorDetail(details || fetchResponse.statusText, 500),
          provider: "google",
          model: `google/${googleModel}`,
          statusCode,
        });
      }

      const data = await fetchResponse.json();
      llmResponse = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      // Google doesn't always return token usage in the same format
      tokenUsage = data?.usageMetadata?.totalTokenCount;
      modelLabel = `google/${googleModel}`;
    } else {
      throw new Error(`Unknown LLM provider: ${settings.provider}`);
    }

    const responseTimeMs = Date.now() - startTime;

    const responseHash = crypto
      .createHash("sha256")
      .update(`${settings.model}\n${systemPrompt}\n${userPrompt}\n${llmResponse}`, "utf8")
      .digest("hex");

    await createLlmCache({
      carcCode,
      rarcCode,
      llmModel: modelLabel,
      llmResponse,
      responseHash,
      tokenUsage: typeof tokenUsage === "number" ? tokenUsage : null,
      responseTimeMs,
      isPreferred: false,
    });

    return res.json({
      response: llmResponse,
      cached: false,
      model: modelLabel,
      responseTimeMs,
    });
  } catch (error: unknown) {
    console.error("Error generating LLM actions:", error);
    return res.status(500).json({
      message: "Failed to generate AI recommendations",
      error: publicApiErrorDetail(error),
    });
  }
});

app.get("/api/ai/denial-insights", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const [topReasons, recoveryPotential] = await Promise.all([
      getTopDenialReasons(5),
      getRecoveryPotential(),
    ]);

    return res.json({
      topReasons,
      ...recoveryPotential,
    });
  } catch (error) {
    console.error("Error fetching denial insights:", error);
    return res.status(500).json({ message: "Failed to fetch denial insights" });
  }
});

app.post("/api/ai/denial-chat", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const { question, messages = [] } = req.body ?? {};

    if (!question || typeof question !== "string" || question.trim() === "") {
      return res.status(400).json({ message: "Question is required" });
    }

    const apiKey = process.env.LLM_API_KEY;

    if (!apiKey || apiKey.trim() === "") {
      return res.status(400).json({
        message:
          "LLM is not configured. Please set LLM_API_KEY in the server environment.",
      });
    }

    const startTime = Date.now();

    // Gather comprehensive denial analytics (no PHI)
    const [analytics, samples] = await Promise.all([
      getComprehensiveAnalytics(),
      getDenialSamples(15),
    ]);

    // Build comprehensive context summary for LLM
    const contextSummary = `
DENIAL DATA SUMMARY:
- Total Active Denials: ${analytics.summary.totalDenials}
- Total Denial Amount: $${Number(analytics.summary.totalAmount).toFixed(2)}
- Average Denial Amount: $${Number(analytics.summary.avgDenialAmount).toFixed(2)}
- High Priority Amount (aging 61+ days or review needed): $${Number(analytics.summary.highPriorityAmount).toFixed(2)}
- Appealable Amount (denials with reason codes): $${Number(analytics.summary.appealableAmount).toFixed(2)}

TOP 10 PROVIDERS WITH MOST DENIALS:
${analytics.byProvider.length > 0
        ? analytics.byProvider
          .map(
            (p, i) =>
              `${i + 1}. ${p.providerName}: ${p.denialCount} denials, $${Number(p.totalAmount).toFixed(2)} total`,
          )
          .join("\n")
        : "No provider denial data available."
      }

TOP 10 MOST DENIED CPT CODES (by amount):
${analytics.byCptCode.length > 0
        ? analytics.byCptCode
          .map(
            (c, i) =>
              `${i + 1}. ${c.cptCode}${c.description ? ` - ${c.description}` : ""}: ${c.denialCount} denials, $${Number(c.totalAmount).toFixed(2)}`,
          )
          .join("\n")
        : "No CPT denial data available."
      }

TOP 10 PAYERS BY DENIAL COUNT:
${analytics.byPayer.length > 0
        ? analytics.byPayer
          .map(
            (p, i) =>
              `${i + 1}. ${p.payerName}: ${p.denialCount} denials (${p.denialRate}% rate), $${Number(p.totalAmount).toFixed(2)} total, ${p.claimCount} total claims`,
          )
          .join("\n")
        : "No payer denial data available."
      }

TOP 10 FACILITIES WITH MOST DENIALS:
${analytics.byFacility.length > 0
        ? analytics.byFacility
          .map(
            (f, i) =>
              `${i + 1}. ${f.facilityName}: ${f.denialCount} denials, $${Number(f.totalAmount).toFixed(2)} total`,
          )
          .join("\n")
        : "No facility denial data available."
      }

DENIALS BY AGING BUCKET:
${analytics.byAgingBucket.length > 0
        ? analytics.byAgingBucket
          .map(
            (a) =>
              `- ${a.agingBucket}: ${a.denialCount} denials, $${Number(a.totalAmount).toFixed(2)}`,
          )
          .join("\n")
        : "No aging-bucket denial data available."
      }

TOP 10 DENIAL REASONS (CARC CODES):
${analytics.byCarcCode.length > 0
        ? analytics.byCarcCode
          .map(
            (r, i) =>
              `${i + 1}. ${r.carcCode}: ${r.description} (${r.count} denials)`,
          )
          .join("\n")
        : "No CARC denial data available."
      }

TOP 10 REMARK CODES (RARC CODES):
${analytics.byRarcCode.length > 0
        ? analytics.byRarcCode
          .map(
            (r, i) =>
              `${i + 1}. ${r.rarcCode}: ${r.description} (${r.denialCount} denials, $${Number(r.totalAmount).toFixed(2)})`,
          )
          .join("\n")
        : "No RARC denial data available."
      }

MONTHLY DENIAL TRENDS (last 6 months):
${analytics.trends.length > 0
        ? analytics.trends
          .map(
            (t) =>
              `- ${t.month}: ${t.denialCount} denials ($${Number(t.totalAmount).toFixed(2)}), ${t.claimCount} total claims, ${t.claimCount > 0 ? ((t.denialCount / t.claimCount) * 100).toFixed(1) : 0}% rate`,
          )
          .join("\n")
        : "No denial trend data available."
      }

RECENT DENIAL SAMPLES (NO PHI):
${samples.length > 0
        ? samples
          .map(
            (s) =>
              `- CPT: ${s.cptCode}, CARC: ${s.carcCode}, RARC: ${s.rarcCode}, Payer: ${s.payer}, Amount: $${s.amount}, Aging: ${s.aging}`,
          )
          .join("\n")
        : "No denial samples available."
      }
`;

    const systemPrompt = `You are an AI Denial Management Assistant for a healthcare revenue cycle team. You have access to comprehensive denial analytics data and can answer specific questions about:

CAPABILITIES:
1. Provider Analysis - Which providers have the most denials, highest denial amounts
2. CPT Code Analysis - Which procedures are most frequently denied, highest denied amounts by CPT
3. Payer Analysis - Which payers have the highest denial rates, denial counts, and amounts
4. Facility Analysis - Which facilities have the most denials
5. Aging Analysis - Denial distribution by aging buckets (0-30, 31-60, 61-90, 91-120, 120+ days)
6. CARC/RARC Analysis - Top denial reason codes and remark codes with descriptions
7. Trend Analysis - Monthly denial trends, denial rates over time
8. Recovery Opportunities - High priority denials, appealable amounts
9. General Questions - Explain CARC/RARC codes, appeal strategies, denial management best practices

GUIDELINES:
- You have real denial data - use it to give specific, accurate answers
- Never mention or ask for patient personal information (names, DOB, SSN, addresses)
- Focus on providers, facilities, billing codes, payers, amounts, and procedures
- When asked "who" or "which", reference the specific data provided
- Provide actionable recommendations based on the data
- Be concise but thorough in explanations
- If asked about something not in the data, acknowledge the limitation

${contextSummary}`;

    const conversationHistory = Array.isArray(messages)
      ? (messages as unknown[])
          .filter((m): m is Record<string, unknown> => m !== null && typeof m === "object")
          .map((m) => ({
            role: m.role,
            content: m.content,
          }))
          .filter(
            (m): m is { role: "user" | "assistant"; content: string } =>
              (m.role === "user" || m.role === "assistant") &&
              typeof m.content === "string" &&
              m.content.trim() !== "",
          )
          .slice(-10)
      : [];

    const llm = await getActiveLlmSettings();
    const OPENAI_MODEL = llm.provider === "openai" ? llm.model : "gpt-4o-mini";
    const OPENAI_TEMPERATURE = llm.provider === "openai" ? llm.temperature : 0.7;
    const OPENAI_MAX_TOKENS = llm.provider === "openai" ? llm.maxTokens : 1000;

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      signal: llmUpstreamFetchSignal(),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        messages: [
          { role: "system", content: systemPrompt },
          ...conversationHistory,
          { role: "user", content: question.trim() },
        ],
        temperature: OPENAI_TEMPERATURE,
        max_tokens: OPENAI_MAX_TOKENS,
      }),
    });

    if (!response.ok) {
      let details = "";
      try {
        const errorData = (await response.json()) as unknown;
        const fromVendor = vendorApiErrorMessage(errorData);
        const msg =
          errorData !== null && typeof errorData === "object"
            ? (errorData as Record<string, unknown>).message
            : undefined;
        const fromTop = typeof msg === "string" ? msg : "";
        let d = (fromVendor ?? fromTop) || "";
        if (!d) {
          try {
            d = JSON.stringify(errorData);
          } catch {
            d = "";
          }
        }
        details = d;
      } catch {
        // ignore parse errors
      }
      throw new Error(`OpenAI API error: ${details || response.statusText}`);
    }

    const data = (await response.json()) as unknown;
    const answer = openaiChatCompletionText(data);
    const tokenUsage = openaiChatCompletionTotalTokens(data);

    const responseTimeMs = Date.now() - startTime;

    return res.json({
      answer,
      model: OPENAI_MODEL,
      provider: "openai",
      responseTimeMs,
      tokenUsage,
      context: {
        totalDenials: analytics.summary.totalDenials,
        totalAmount: analytics.summary.totalAmount,
      },
    });
  } catch (error: unknown) {
    console.error("Error in AI denial chat:", error);
    return res.status(500).json({
      message: "Failed to process chat request",
      error: publicApiErrorDetail(error),
    });
  }
});

app.use(healthRouter);

(async () => {
  const httpServer = http.createServer(app);

  // Try to connect to SQL Server on startup (logs success or error)
  try {
    await connectDB();
  } catch (err) {
    console.error("Failed to connect to SQL Server on startup:", err);
  }

  // Generic error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err as { status?: number; statusCode?: number; message?: string };
    const status = e?.status || e?.statusCode || 500;
    let message = e?.message || "Internal Server Error";
    if (IS_PRODUCTION && status >= 500) {
      message = "Internal Server Error";
    }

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
      const formattedTime = new Date().toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      });
      console.log(`${formattedTime} [express] serving on port ${port}`);
      startTemporalTicketSyncLoop();
      startManagerIdleEscalationLoop();
    },
  );
})();
