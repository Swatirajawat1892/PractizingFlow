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

function mapUserRecord(user: PZ_User & { PZ_UserRole?: { PZ_Role?: { RoleName: string } | null }[] }): AuthUser {
  // Prefer role from PZ_UserRole/PZ_Role if present, otherwise fall back to IsAdmin flag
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
    // Frontend treats this as "email", but in our system it's really the username
    email: user.UserName,
    firstName: user.FirstName,
    lastName: user.LastName,
    role,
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

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  // console.log(`${formattedTime} [${source}] ${message}`);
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
  if (user.role !== "Admin") {
    res.status(403).json({ message: "Admin access required" });
    return null;
  }
  return user;
}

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
    email: user.UserName,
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
      } as any,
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
    } as any,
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

  const where: any = {};

  // Text search across name, username, and department/position
  if (typeof search === "string" && search.trim() !== "") {
    const q = search.trim();
    where.OR = [
      { FirstName: { contains: q } },
      { LastName: { contains: q } },
      { UserName: { contains: q } },
      {
        ConfigPosition: {
          PositionName: { contains: q },
        },
      },
    ];
  }

  // Role filter (Admin / Analyst / Viewer)
  if (typeof role === "string" && role !== "" && role !== "all") {
    if (role === "Admin") {
      where.IsAdmin = true;
    } else {
      where.OR = [
        ...(where.OR ?? []),
        {
          PZ_UserRole: {
            some: {
              PZ_Role: {
                RoleName: role,
              },
            },
          },
        },
      ];
    }
  }

  // Status filter
  if (typeof status === "string" && status !== "" && status !== "all") {
    const statusFilters: any[] = [];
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
      where.AND = [...(where.AND ?? []), { OR: statusFilters }];
    }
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
        orderBy: { Id: "asc" },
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

// Create a new user from AddUserDialog
app.post("/api/users", async (req, res) => {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const { email, firstName, lastName, role, department } = req.body ?? {};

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

    const normalizedEmail = email.trim();

    const created = await prisma.pZ_User.create({
      data: {
        PracticeId: practiceId,
        UserName: normalizedEmail,
        FirstName: firstName.trim(),
        LastName: lastName.trim(),
        PositionId: positionId,
        Active: true,
        IsHide: false,
        IsAdmin: role === "Admin",
        CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
        CreatedDate: new Date(),
      } as any,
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
          } as any,
        });
      }

      await prisma.pZ_UserRole.create({
        data: {
          UserId: created.Id,
          RoleId: dbRole.Id,
          CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
          CreatedDate: new Date(),
        } as any,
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

    return res.status(201).json(mapFullUser(refreshed!));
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

  const { firstName, lastName, role, department, phone, notes } = req.body ?? {};

  if (!firstName || typeof firstName !== "string") {
    return res.status(400).json({ message: "First name is required" });
  }
  if (!lastName || typeof lastName !== "string") {
    return res.status(400).json({ message: "Last name is required" });
  }

  try {
    const positionId = await getOrCreatePositionId(department);

    const data: any = {
      FirstName: firstName.trim(),
      LastName: lastName.trim(),
      PositionId: positionId,
      ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
      ModifiedDate: new Date(),
    };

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
          } as any,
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
        } as any,
        update: {
          RoleId: dbRole.Id,
          ModifiedBy: admin.email?.substring(0, 15) || "SYSTEM",
          ModifiedDate: new Date(),
        } as any,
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
            } as any,
          });
        } else {
          await prisma.pZ_UserRole.create({
            data: {
              UserId: updated.Id,
              RoleId: dbRole.Id,
              CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
              CreatedDate: new Date(),
            } as any,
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
    const updated = await prisma.pZ_User.update({
      where: { Id: id },
      data: {
        UserPassword: null,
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
        } as any,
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
        } as any,
      });
    } else {
      await prisma.pZ_UserRole.create({
        data: {
          UserId: user.Id,
          RoleId: dbRole.Id,
          CreatedBy: admin.email?.substring(0, 15) || "SYSTEM",
          CreatedDate: new Date(),
        } as any,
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

// Change password for the currently authenticated user
app.post("/api/auth/change-password", async (req, res) => {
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
        UserPassword: Buffer.from(newPassword, "utf8"),
        ModifiedBy: dbUser.UserName?.substring(0, 15) || "SELF",
        ModifiedDate: new Date(),
      } as any,
    });

    // Clear auth cookie so user must log in again with the new password
    res.clearCookie(AUTH_COOKIE_NAME);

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

function mapDenialRuleRow(row: any): DenialRuleRecord {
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

// Export all charges matching current filters (no pagination) for CSV export
app.get("/api/charges/export", async (req, res) => {
  const user = await requireAuth(req, res);
  if (!user) return;

  const { search, status } = req.query;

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
    const notes = await (prisma as any).chargeNote.findMany({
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

    const created = await (prisma as any).chargeNote.create({
      data: {
        ChargeReportDataId: charge.Id,
        Note: note.trim(),
        NoteCategoryName:
          typeof noteCategoryName === "string" && noteCategoryName.trim() !== ""
            ? noteCategoryName.trim()
            : null,
        CreatedBy: (user.email ?? "SYSTEM").substring(0, 15),
        CreatedDate: new Date(),
      } as any,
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

  const data: any = {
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
    const updated = await (prisma as any).chargeNote.update({
      where: { Id: id },
      data,
    });

    return res.json(updated);
  } catch (err: any) {
    console.error("Error in PATCH /api/charge-notes/:id:", err);
    if (err?.code === "P2025") {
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
    await (prisma as any).chargeNote.delete({
      where: { Id: id },
    });

    return res.status(204).end();
  } catch (err: any) {
    console.error("Error in DELETE /api/charge-notes/:id:", err);
    if (err?.code === "P2025") {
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

  const { page, pageSize, search } = req.query;

  // When pagination or search is requested, return a paginated response
  if (page || pageSize || search) {
    const pageNum = Number(page) > 0 ? Number(page) : 1;
    const limit = Number(pageSize) > 0 ? Number(pageSize) : 50;
    const skip = (pageNum - 1) * limit;

    const where: any = {};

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
          ${
            typeof sourceVersion === "string" && sourceVersion.trim() !== ""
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
  } catch (err: any) {
    console.error("Error in POST /api/carc:", err);

    // Handle duplicate key (CARC already exists) with a clear, user-friendly error
    const isPrismaKnown = err?.code === "P2010" || err?.code === "P2002";
    const sqlCode: string | undefined = err?.meta?.code;
    if (isPrismaKnown && sqlCode === "2627") {
      // 2627 = SQL Server unique key violation
      return res.status(409).json({
        message: "A CARC code with this code already exists. Please use a different CARC code.",
        code: "CARC_ALREADY_EXISTS",
      });
    }

    const message =
      err instanceof Error && err.message
        ? `Failed to save CARC code: ${err.message}`
        : "Failed to save CARC code due to an unexpected error.";
    return res.status(500).json({ message });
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

    const where: any = {};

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

  const where: any = {};

  if (q) {
    where.OR = [
      { CarcCode: { contains: q, mode: "insensitive" } },
      { RarcCode: { contains: q, mode: "insensitive" } },
      { Category: { contains: q, mode: "insensitive" } },
      { Notes: { contains: q, mode: "insensitive" } },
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
    const allRows = await (prisma as any).denialRule.findMany({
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
    const created = await (prisma as any).denialRule.create({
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
    const current = await (prisma as any).denialRule.findUnique({
      where: { Id: id },
    });

    if (!current) {
      return res.status(404).json({ message: "Denial rule not found" });
    }

    const updated = await (prisma as any).denialRule.update({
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
    const existing = await (prisma as any).denialRule.findUnique({
      where: { Id: id },
    });

    if (!existing) {
      return res.status(404).json({ message: "Denial rule not found" });
    }

    await (prisma as any).denialRule.delete({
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


