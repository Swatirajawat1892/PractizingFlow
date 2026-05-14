import { Prisma, type PrismaClient, type SystemTicket } from "@prisma/client";
import {
  SYSTEM_TICKET_PROCESS_DENIAL_MANAGEMENT,
  SYSTEM_TICKET_SOURCE,
  SYSTEM_TICKET_TYPE,
  type SystemTicketEventType,
  type SystemTicketPublic,
  toSystemTicketPublic,
} from "./ticketTypes";
import { sendTicketAssignmentEmails, sendTicketEscalationEmailsToAdmins } from "../ticketEmail";
import crypto from "crypto";

function parseManagerIdsCsv(csv: string | null | undefined): number[] {
  const s = String(csv ?? "").trim();
  if (!s) return [];
  return s
    .split(",")
    .map((p) => Number(p.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

function makeTicketNumber(): string {
  // Keep the existing prefix (SYS-) but shorten the generated suffix.
  // base36 timestamp keeps it compact; small random suffix avoids collisions across same-ms creates.
  const stamp = Date.now().toString(36).toUpperCase();
  const rnd = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `SYS-${stamp}-${rnd}`;
}

/** Idempotent DDL — matches `script/migrations/2026-05-04-system-ticket-attachment.sql`. */
let ensureAttachmentTablePromise: Promise<void> | null = null;

export async function ensureSystemTicketAttachmentTable(prisma: PrismaClient): Promise<void> {
  if (ensureAttachmentTablePromise) {
    await ensureAttachmentTablePromise;
    return;
  }
  ensureAttachmentTablePromise = prisma
    .$executeRawUnsafe(
      `
IF OBJECT_ID(N'dbo.SystemTicketAttachment', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SystemTicketAttachment (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    TicketId INT NOT NULL,
    FileName NVARCHAR(512) NOT NULL,
    FileUrl NVARCHAR(2048) NOT NULL,
    FileType NVARCHAR(200) NULL,
    SourceStep NVARCHAR(120) NULL,
    UploadedById INT NULL,
    MetadataJson NVARCHAR(MAX) NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicketAttachment_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_SystemTicketAttachment_SystemTicket FOREIGN KEY (TicketId) REFERENCES dbo.SystemTicket (Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_SystemTicketAttachment_TicketId ON dbo.SystemTicketAttachment (TicketId);
END
`,
    )
    .then(() => undefined)
    .catch((e) => {
      ensureAttachmentTablePromise = null;
      throw e;
    });
  await ensureAttachmentTablePromise;
}

/** Default idle window before per-assignee escalation (minutes). Override with TICKET_MANAGER_IDLE_ESCALATION_MINUTES. */
const DEFAULT_TICKET_MANAGER_IDLE_ESCALATION_MINUTES = 5;
/** Upper bound for TICKET_MANAGER_IDLE_ESCALATION_MINUTES (90 days). */
const MAX_TICKET_MANAGER_IDLE_ESCALATION_MINUTES = 90 * 24 * 60;

function formatEscalationIdleWindow(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) return `${minutes} minute(s)`;
  if (minutes % (24 * 60) === 0) {
    const d = minutes / (24 * 60);
    return `${d} day${d === 1 ? "" : "s"}`;
  }
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** Cached: whether `SystemTicketAssignee` has idle/escalation columns (see script/migrations/2026-05-01-assignee-activity-escalation.sql). */
let assigneeEscalationColumnsCache: boolean | null = null;

async function systemTicketAssigneeHasEscalationColumns(prisma: PrismaClient): Promise<boolean> {
  if (assigneeEscalationColumnsCache !== null) return assigneeEscalationColumnsCache;
  try {
    const rows = await prisma.$queryRaw<{ esc: number; lac: number }[]>`
      SELECT
        (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS c
         WHERE c.TABLE_SCHEMA = N'dbo' AND c.TABLE_NAME = N'SystemTicketAssignee' AND c.COLUMN_NAME = N'EscalatedAt') AS esc,
        (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS c
         WHERE c.TABLE_SCHEMA = N'dbo' AND c.TABLE_NAME = N'SystemTicketAssignee' AND c.COLUMN_NAME = N'LastActivityAt') AS lac
    `;
    const row = rows?.[0];
    const ok = Boolean(row && Number(row.esc) >= 1 && Number(row.lac) >= 1);
    assigneeEscalationColumnsCache = ok;
    return ok;
  } catch {
    assigneeEscalationColumnsCache = false;
    return false;
  }
}

/** Active, non-hidden users in the given position ids; optionally scoped to one practice. */
async function queryUserIdsByPosition(
  prisma: PrismaClient,
  positionIds: number[],
  practiceId: number | null,
  limit?: number,
): Promise<number[]> {
  const rows = await prisma.pZ_User.findMany({
    where: {
      PositionId: { in: positionIds },
      Active: true,
      AND: [{ OR: [{ IsHide: null }, { IsHide: false }] }],
      ...(practiceId != null ? { PracticeId: practiceId } : {}),
    },
    select: { Id: true },
    take: limit,
  });
  return rows.map((r) => Number(r.Id)).filter((n) => Number.isFinite(n) && n > 0);
}

/** Comma-separated `PZ_User.PositionId` values for denial OHID manager handoff. Default `5`. */
function denialManagerPositionIdsFromEnv(): number[] {
  const raw = process.env.TICKET_MANAGER_POSITION_IDS?.trim();
  if (!raw) return [5];
  const ids = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return ids.length > 0 ? Array.from(new Set(ids)) : [5];
}

/**
 * Load assignable user ids via raw SQL (avoids Prisma/SQL Server edge cases on bit/nullable fields).
 */
async function loadManagerUserIdsRawSql(
  prisma: PrismaClient,
  positionIds: number[],
  practiceId: number | null,
): Promise<number[]> {
  if (positionIds.length === 0) return [];
  const posIn = Prisma.join(positionIds);
  const rows =
    practiceId != null
      ? await prisma.$queryRaw<{ Id: number }[]>(Prisma.sql`
          SELECT u.Id
          FROM dbo.PZ_User u
          WHERE u.PositionId IN (${posIn})
            AND u.Active = 1
            AND (u.IsHide IS NULL OR u.IsHide = 0)
            AND u.PracticeId = ${practiceId}
        `)
      : await prisma.$queryRaw<{ Id: number }[]>(Prisma.sql`
          SELECT u.Id
          FROM dbo.PZ_User u
          WHERE u.PositionId IN (${posIn})
            AND u.Active = 1
            AND (u.IsHide IS NULL OR u.IsHide = 0)
        `);
  return (rows ?? []).map((r) => Number((r as { Id: number }).Id)).filter((n) => Number.isFinite(n) && n > 0);
}

async function recordEventDb(
  prisma: PrismaClient,
  ticketId: number,
  eventType: SystemTicketEventType,
  payload?: Record<string, unknown>,
): Promise<void> {
  await prisma.systemTicketEvent.create({
    data: {
      TicketId: ticketId,
      EventType: eventType,
      Payload: payload !== undefined ? JSON.stringify(payload) : null,
    },
  });
}

/** When ticket is ESCALATED but no assignee row still has EscalatedAt, restore WAITING_FOR_USER. */
async function reconcileSystemTicketStatusAfterEscalationCleared(prisma: PrismaClient, ticketId: number): Promise<void> {
  if (!Number.isFinite(ticketId) || ticketId < 1) return;
  try {
    const ticket = await prisma.systemTicket.findUnique({
      where: { Id: ticketId },
      select: { Status: true, AutomationStatus: true },
    });
    if (!ticket || ticket.Status !== "ESCALATED") return;

    const still = await prisma.$queryRaw<{ n: number }[]>`
      SELECT COUNT_BIG(*) AS n
      FROM dbo.SystemTicketAssignee
      WHERE TicketId = ${ticketId} AND EscalatedAt IS NOT NULL
    `;
    const cnt = Number(still?.[0]?.n) || 0;
    if (cnt > 0) return;

    const prev = { Status: ticket.Status, AutomationStatus: ticket.AutomationStatus };
    const next = { Status: "WAITING_FOR_USER", AutomationStatus: ticket.AutomationStatus };
    await prisma.systemTicket.update({
      where: { Id: ticketId },
      data: { Status: next.Status },
    });
    await recordEventDb(prisma, ticketId, "STATUS_CHANGED", {
      previousStatus: prev.Status,
      newStatus: next.Status,
      previousAutomationStatus: prev.AutomationStatus,
      newAutomationStatus: next.AutomationStatus,
      reason: "escalation_cleared",
      actorName: "System",
    });
  } catch (e) {
    console.warn(
      "[TicketService] reconcileSystemTicketStatusAfterEscalationCleared:",
      e instanceof Error ? e.message : String(e),
    );
  }
}

export type CreateSystemTicketInput = {
  createdById: number;
  patientId?: number | null;
  claimId?: number | null;
  metadata?: Record<string, unknown>;
};

export const TicketService = {
  toPublic: toSystemTicketPublic,

  async recordEvent(
    prisma: PrismaClient,
    ticketId: number,
    eventType: SystemTicketEventType,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    await recordEventDb(prisma, ticketId, eventType, payload);
  },

  /** Appends `STATUS_CHANGED` when ticket or automation state actually changed (for timelines). */
  async recordTimelineStatusChange(
    prisma: PrismaClient,
    ticketId: number,
    previous: { Status: string; AutomationStatus: string },
    next: { Status: string; AutomationStatus: string },
    meta: {
      reason: string;
      actorName?: string;
      closureNote?: string | null;
      writeOffApproverUserId?: number | null;
      writeOffApproverUserIds?: number[] | null;
      writeOffRequestNote?: string | null;
    },
  ): Promise<void> {
    if (!Number.isFinite(ticketId) || ticketId < 1) return;
    if (previous.Status === next.Status && previous.AutomationStatus === next.AutomationStatus) return;
    const note =
      typeof meta.closureNote === "string" && meta.closureNote.trim().length > 0
        ? meta.closureNote.trim().slice(0, 4000)
        : undefined;
    const woa =
      typeof meta.writeOffApproverUserId === "number" && Number.isFinite(meta.writeOffApproverUserId) && meta.writeOffApproverUserId > 0
        ? meta.writeOffApproverUserId
        : undefined;
    const woaList =
      Array.isArray(meta.writeOffApproverUserIds) && meta.writeOffApproverUserIds.length > 0
        ? Array.from(
            new Set(
              meta.writeOffApproverUserIds
                .map((x) => Number(x))
                .filter((n) => Number.isFinite(n) && n > 0),
            ),
          ).sort((a, b) => a - b)
        : undefined;
    const won =
      typeof meta.writeOffRequestNote === "string" && meta.writeOffRequestNote.trim().length > 0
        ? meta.writeOffRequestNote.trim().slice(0, 4000)
        : undefined;
    await recordEventDb(prisma, ticketId, "STATUS_CHANGED", {
      previousStatus: previous.Status,
      newStatus: next.Status,
      previousAutomationStatus: previous.AutomationStatus,
      newAutomationStatus: next.AutomationStatus,
      reason: meta.reason,
      actorName: meta.actorName ?? "System",
      ...(note !== undefined ? { closureNote: note } : {}),
      ...(woa !== undefined ? { writeOffApproverUserId: woa } : {}),
      ...(woaList !== undefined && woaList.length > 0 ? { writeOffApproverUserIds: woaList } : {}),
      ...(won !== undefined ? { writeOffRequestNote: won } : {}),
    });
  },

  async assignToUsers(prisma: PrismaClient, ticketId: number, userIds: number[]): Promise<void> {
    const fromCaller = Array.from(new Set(userIds.filter((n) => Number.isFinite(n) && n > 0)));

    const ticketRow = await prisma.$queryRaw<{ ManagerIdsCsv: string | null }[]>`
      SELECT ManagerIdsCsv FROM dbo.SystemTicket WHERE Id = ${ticketId}
    `;
    const csvIds = parseManagerIdsCsv(ticketRow?.[0]?.ManagerIdsCsv ?? null);
    // Merge role-based / workflow assignees with anyone already listed on the ticket (ManagerIdsCsv)
    // so dedicated managers (e.g. only in CSV) get assignee rows + in-app notifications.
    const unionIds = Array.from(new Set([...fromCaller, ...csvIds])).filter((n) => Number.isFinite(n) && n > 0);
    if (unionIds.length === 0) return;

    const priorAssignees = await prisma.$queryRaw<{ UserId: number }[]>`
      SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId}
    `;
    const priorSet = new Set(
      (priorAssignees ?? []).map((r) => Number((r as { UserId: number }).UserId)).filter((n) => Number.isFinite(n)),
    );
    const newlyAssigned = unionIds.filter((u) => !priorSet.has(u));

    // Use raw SQL to avoid requiring regenerated Prisma client delegates.
    for (const u of unionIds) {
      await prisma.$executeRaw(
        Prisma.sql`
          IF NOT EXISTS (
            SELECT 1 FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId} AND UserId = ${u}
          )
          BEGIN
            INSERT INTO dbo.SystemTicketAssignee (TicketId, UserId)
            VALUES (${ticketId}, ${u})
          END
        `,
      );
    }

    // Also store a comma-separated list on the ticket row.
    // This is a denormalized convenience field; assignments remain the source of truth.
    const existingCsv = ticketRow?.[0]?.ManagerIdsCsv ?? null;
    const existingIds = parseManagerIdsCsv(existingCsv);
    const merged = Array.from(new Set([...existingIds, ...unionIds])).sort((a, b) => a - b);
    const mergedCsv = merged.join(",");
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET ManagerIdsCsv = ${mergedCsv} WHERE Id = ${ticketId}
    `;

    if (newlyAssigned.length > 0) {
      const tnRows = await prisma.$queryRaw<{ TicketNumber: string }[]>`
        SELECT TicketNumber FROM dbo.SystemTicket WHERE Id = ${ticketId}
      `;
      const ticketNumber = tnRows?.[0]?.TicketNumber ?? `#${ticketId}`;
      const title = "Ticket assigned";
      const body = `You were assigned to system ticket ${ticketNumber}.`;
      try {
        for (const uid of newlyAssigned) {
          await prisma.$executeRaw`
            INSERT INTO dbo.AppNotification (UserId, NotificationType, Title, Body, TicketId)
            VALUES (${uid}, 'TICKET_ASSIGNED', ${title}, ${body}, ${ticketId})
          `;
        }
      } catch (e) {
        console.warn(
          "[TicketService] AppNotification insert skipped (table missing or DB error):",
          e instanceof Error ? e.message : String(e),
        );
      }
      try {
        await sendTicketAssignmentEmails(prisma, {
          userIds: newlyAssigned,
          ticketId,
          ticketNumber,
          title,
          body,
        });
      } catch (e) {
        console.warn(
          "[TicketService] assignment email skipped:",
          e instanceof Error ? e.message : String(e),
        );
      }

      await recordEventDb(prisma, ticketId, "ASSIGNED_TO_MANAGERS", {
        assignedUserIds: unionIds,
      });
    }
  },

  /**
   * Resolves active users for workflow handoff (manager positions, then admin PositionId 3 if none).
   * Merges ticket creator into assignees when present. Idempotent via assignToUsers.
   */
  async ensureManagerHandoffAssignees(
    prisma: PrismaClient,
    ticketId: number,
    managerPositionIds: number[],
  ): Promise<void> {
    const ticketMeta = await prisma.systemTicket.findUnique({
      where: { Id: ticketId },
      select: { CreatedById: true },
    });
    const creatorId = Number(ticketMeta?.CreatedById);

    let practiceId: number | null = null;
    if (Number.isFinite(creatorId) && creatorId > 0) {
      const creator = await prisma.pZ_User.findFirst({
        where: { Id: creatorId },
        select: { PracticeId: true },
      });
      const pid = Number(creator?.PracticeId);
      if (Number.isFinite(pid) && pid > 0) practiceId = pid;
    }

    let coreIds = await queryUserIdsByPosition(prisma, managerPositionIds, practiceId);
    if (coreIds.length === 0 && practiceId != null) {
      coreIds = await queryUserIdsByPosition(prisma, managerPositionIds, null);
    }
    if (coreIds.length === 0) {
      coreIds = await queryUserIdsByPosition(prisma, [3], practiceId, 100);
    }
    if (coreIds.length === 0 && practiceId != null) {
      coreIds = await queryUserIdsByPosition(prisma, [3], null, 100);
    }

    if (coreIds.length === 0) {
      console.warn(
        `[TicketService] ensureManagerHandoffAssignees: no eligible users for positions [${managerPositionIds.join(
          ",",
        )}] or admin fallback; ticket ${ticketId} not assigned`,
      );
      return;
    }

    const assigneeIds =
      Number.isFinite(creatorId) && creatorId > 0
        ? Array.from(new Set([...coreIds, creatorId]))
        : coreIds;

    await TicketService.assignToUsers(prisma, ticketId, assigneeIds);
  },

  /**
   * When the denial OHID workflow’s final activity has completed, assign all active users whose
   * `PZ_User.PositionId` is in `TICKET_MANAGER_POSITION_IDS` (default `5`). Resolves creator practice first,
   * then any practice. Does not add the ticket creator unless their position is in that set.
   */
  async ensureDenialManagersAfterOhidHandoff(prisma: PrismaClient, ticketId: number): Promise<void> {
    const positions = denialManagerPositionIdsFromEnv();
    const ticketMeta = await prisma.systemTicket.findUnique({
      where: { Id: ticketId },
      select: { CreatedById: true },
    });
    const creatorId = Number(ticketMeta?.CreatedById);

    let practiceId: number | null = null;
    if (Number.isFinite(creatorId) && creatorId > 0) {
      const creatorRows = await prisma.$queryRaw<{ PracticeId: number | null }[]>`
        SELECT PracticeId FROM dbo.PZ_User WHERE Id = ${creatorId}
      `;
      const pid = Number(creatorRows?.[0]?.PracticeId);
      if (Number.isFinite(pid) && pid > 0) practiceId = pid;
    }

    let coreIds = await loadManagerUserIdsRawSql(prisma, positions, practiceId);
    if (coreIds.length === 0 && practiceId != null) {
      coreIds = await loadManagerUserIdsRawSql(prisma, positions, null);
    }

    if (coreIds.length === 0) {
      console.warn(
        `[TicketService] ensureDenialManagersAfterOhidHandoff: no eligible PZ_User rows for PositionId IN (${positions.join(
          ",",
        )}) (practice ${practiceId ?? "any"}); ticket ${ticketId} not assigned`,
      );
      return;
    }

    await TicketService.assignToUsers(prisma, ticketId, coreIds);

    // Set default priority to Medium on auto-assignment if not already set.
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket
      SET Priority = COALESCE(Priority, 'Medium'), UpdatedAt = SYSUTCDATETIME()
      WHERE Id = ${ticketId}
    `;
  },

  /**
   * Replace all assignee rows and ManagerIdsCsv with the given users (used when a manager reassigns the ticket).
   * Sends TICKET_ASSIGNED notifications only to users who were not assignees before.
   */
  async replaceAssignees(
    prisma: PrismaClient,
    ticketId: number,
    assigneeUserIds: number[],
    meta: { reassignedById: number; reassignedByName: string },
  ): Promise<void> {
    const incomingIds = Array.from(new Set(assigneeUserIds.filter((n) => Number.isFinite(n) && n > 0)));
    if (incomingIds.length === 0) {
      throw new Error("At least one assignee is required");
    }

    // Load existing assignees so we can track who is being removed vs newly added.
    const priorAssignees = await prisma.$queryRaw<{ UserId: number }[]>`
      SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId}
    `;
    const priorSet = new Set(
      (priorAssignees ?? []).map((r) => Number((r as { UserId: number }).UserId)).filter((n) => Number.isFinite(n)),
    );

    // DELETE all existing assignees, then INSERT only the new selection (true replace).
    await prisma.$executeRaw`
      DELETE FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId}
    `;
    for (const u of incomingIds) {
      await prisma.$executeRaw`
        INSERT INTO dbo.SystemTicketAssignee (TicketId, UserId)
        VALUES (${ticketId}, ${u})
      `;
    }

    // ids = the new assignee list; newlyAssignedIds = those not previously assigned (for notifications).
    const ids = [...incomingIds].sort((a, b) => a - b);
    const newlyAssignedIds = incomingIds.filter((u) => !priorSet.has(u));
    const mergedCsv = ids.join(",");
    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket SET ManagerIdsCsv = ${mergedCsv}, UpdatedAt = SYSUTCDATETIME() WHERE Id = ${ticketId}
    `;

    if (newlyAssignedIds.length > 0) {
      const tnRows = await prisma.$queryRaw<{ TicketNumber: string }[]>`
        SELECT TicketNumber FROM dbo.SystemTicket WHERE Id = ${ticketId}
      `;
      const ticketNumber = tnRows?.[0]?.TicketNumber ?? `#${ticketId}`;
      const title = "Ticket assigned";
      const body = `You were assigned to system ticket ${ticketNumber}.`;
      try {
        for (const uid of newlyAssignedIds) {
          await prisma.$executeRaw`
            INSERT INTO dbo.AppNotification (UserId, NotificationType, Title, Body, TicketId)
            VALUES (${uid}, 'TICKET_ASSIGNED', ${title}, ${body}, ${ticketId})
          `;
        }
      } catch (e) {
        console.warn(
          "[TicketService] AppNotification insert skipped (table missing or DB error):",
          e instanceof Error ? e.message : String(e),
        );
      }
      try {
        await sendTicketAssignmentEmails(prisma, {
          userIds: newlyAssignedIds,
          ticketId,
          ticketNumber,
          title,
          body,
        });
      } catch (e) {
        console.warn(
          "[TicketService] assignment email skipped:",
          e instanceof Error ? e.message : String(e),
        );
      }
    }

    const nameRows = await prisma.$queryRaw<
      { Id: number; FirstName: string | null; LastName: string | null; UserName: string | null }[]
    >(Prisma.sql`
      SELECT Id, FirstName, LastName, UserName
      FROM dbo.PZ_User
      WHERE Id IN (${Prisma.join(ids)})
    `);
    const nameById = new Map<number, string>();
    for (const u of nameRows ?? []) {
      const label = [u.FirstName, u.LastName].filter(Boolean).join(" ").trim() || u.UserName || `User ${u.Id}`;
      nameById.set(u.Id, label);
    }
    const newlyAddedLabels = newlyAssignedIds.map((id) => nameById.get(id) ?? `User #${id}`);
    const allAssigneeLabels = ids.map((id) => nameById.get(id) ?? `User #${id}`);

    const eventText =
      newlyAssignedIds.length > 0
        ? `Assignees replaced. New assignees: ${allAssigneeLabels.join(", ")}.`
        : `Assignees replaced (same selection). Current assignees: ${allAssigneeLabels.join(", ")}.`;

    await recordEventDb(prisma, ticketId, "TICKET_REASSIGNED", {
      text: eventText,
      addedUserIds: newlyAssignedIds,
      assigneeUserIds: ids,
      priorUserIds: Array.from(priorSet).sort((a, b) => a - b),
      reassignedById: meta.reassignedById,
      reassignedByName: meta.reassignedByName,
    });
  },

  async createSystemTicket(prisma: PrismaClient, input: CreateSystemTicketInput): Promise<SystemTicket> {
    const meta =
      input.metadata !== undefined && Object.keys(input.metadata).length > 0
        ? JSON.stringify(input.metadata)
        : null;

    const row = await prisma.systemTicket.create({
      data: {
        TicketNumber: makeTicketNumber(),
        Type: SYSTEM_TICKET_TYPE,
        Source: SYSTEM_TICKET_SOURCE,
        ProcessType: SYSTEM_TICKET_PROCESS_DENIAL_MANAGEMENT,
        Status: "CREATED",
        AutomationStatus: "PENDING",
        CreatedById: input.createdById,
        PatientId: input.patientId ?? null,
        ClaimId: input.claimId ?? null,
        Metadata: meta,
      },
    });

    await recordEventDb(prisma, row.Id, "TICKET_CREATED", {
      ticketNumber: row.TicketNumber,
    });

    return row;
  },

  async attachWorkflow(
    prisma: PrismaClient,
    ticketId: number,
    temporalWorkflowId: string | null,
    temporalRunId: string | null,
  ): Promise<SystemTicket> {
    const prior = await prisma.systemTicket.findUnique({
      where: { Id: ticketId },
      select: { Status: true, AutomationStatus: true },
    });
    const row = await prisma.systemTicket.update({
      where: { Id: ticketId },
      data: {
        TemporalWorkflowId: temporalWorkflowId,
        TemporalRunId: temporalRunId,
        Status: "WAITING_FOR_SYSTEM",
        AutomationStatus: "STARTED",
        ErrorMessage: null,
      },
    });
    if (prior) {
      await TicketService.recordTimelineStatusChange(
        prisma,
        ticketId,
        { Status: prior.Status, AutomationStatus: prior.AutomationStatus },
        { Status: row.Status, AutomationStatus: row.AutomationStatus },
        { reason: "workflow_attached", actorName: "System" },
      );
    }

    await recordEventDb(prisma, ticketId, "WORKFLOW_STARTED", {
      temporalWorkflowId,
      temporalRunId,
    });

    return row;
  },

  async markFailed(prisma: PrismaClient, ticketId: number, errorMessage: string): Promise<SystemTicket> {
    const row = await prisma.systemTicket.update({
      where: { Id: ticketId },
      data: {
        Status: "FAILED",
        AutomationStatus: "FAILED",
        ErrorMessage: errorMessage,
      },
    });

    await recordEventDb(prisma, ticketId, "WORKFLOW_FAILED", {
      errorMessage,
    });

    return row;
  },

  async loadPublic(prisma: PrismaClient, ticketId: number): Promise<SystemTicketPublic | null> {
    const row = await prisma.systemTicket.findUnique({ where: { Id: ticketId } });
    return row ? toSystemTicketPublic(row) : null;
  },

  /** Throttled: marks the assignee row active and clears per-manager escalation when they engage. */
  async touchAssigneeActivity(prisma: PrismaClient, ticketId: number, userId: number): Promise<void> {
    if (!Number.isFinite(ticketId) || ticketId < 1 || !Number.isFinite(userId) || userId < 1) return;
    if (!(await systemTicketAssigneeHasEscalationColumns(prisma))) return;
    const throttleSec = Math.min(Math.max(Number(process.env.TICKET_MANAGER_ACTIVITY_TOUCH_THROTTLE_SEC ?? "45") || 45, 10), 600);
    try {
      await prisma.$executeRaw`
        UPDATE dbo.SystemTicketAssignee
        SET
          LastActivityAt = SYSUTCDATETIME(),
          EscalatedAt = NULL
        WHERE TicketId = ${ticketId} AND UserId = ${userId}
          AND (
            LastActivityAt IS NULL
            OR LastActivityAt < DATEADD(SECOND, ${-throttleSec}, SYSUTCDATETIME())
          )
      `;
      await reconcileSystemTicketStatusAfterEscalationCleared(prisma, ticketId);
    } catch (e) {
      console.warn(
        "[TicketService] touchAssigneeActivity skipped:",
        e instanceof Error ? e.message : String(e),
      );
    }
  },

  /**
   * For tickets awaiting manager review: if an assignee has had no activity for N minutes
   * (default 5 minutes; override with TICKET_MANAGER_IDLE_ESCALATION_MINUTES),
   * set EscalatedAt on that row only and notify admins (once per assignee until activity resumes).
   */
  async runIdleManagerEscalationPass(prisma: PrismaClient): Promise<void> {
    if (process.env.TICKET_MANAGER_IDLE_ESCALATION_ENABLED === "0" || process.env.TICKET_MANAGER_IDLE_ESCALATION_ENABLED === "false") {
      return;
    }
    if (!(await systemTicketAssigneeHasEscalationColumns(prisma))) return;
    const raw = Number(process.env.TICKET_MANAGER_IDLE_ESCALATION_MINUTES ?? String(DEFAULT_TICKET_MANAGER_IDLE_ESCALATION_MINUTES));
    const minutes = Math.min(
      Math.max(Number.isFinite(raw) ? raw : DEFAULT_TICKET_MANAGER_IDLE_ESCALATION_MINUTES, 1),
      MAX_TICKET_MANAGER_IDLE_ESCALATION_MINUTES,
    );

    let rows: { AssigneePk: number; TicketId: number; UserId: number; TicketNumber: string }[] = [];
    try {
      rows = await prisma.$queryRaw<
        { AssigneePk: number; TicketId: number; UserId: number; TicketNumber: string }[]
      >`
        SELECT
          a.Id AS AssigneePk,
          a.TicketId,
          a.UserId,
          t.TicketNumber
        FROM dbo.SystemTicketAssignee a
        INNER JOIN dbo.SystemTicket t ON t.Id = a.TicketId
        WHERE (t.Status = N'WAITING_FOR_USER' OR t.Status = N'NEEDS_REVIEW' OR t.Status = N'ESCALATED')
          AND (
            t.AutomationStatus = N'AWAITING_MANAGER_REVIEW'
            OR (t.AutomationStatus = N'COMPLETED' AND t.TemporalWorkflowId IS NOT NULL)
          )
          AND a.EscalatedAt IS NULL
          AND DATEADD(MINUTE, ${minutes}, COALESCE(a.LastActivityAt, a.CreatedAt)) < SYSUTCDATETIME()
      `;
    } catch (e) {
      console.warn(
        "[TicketService] runIdleManagerEscalationPass query skipped:",
        e instanceof Error ? e.message : String(e),
      );
      return;
    }
    if (!rows?.length) return;

    const adminIds = await loadAdminNotificationUserIds(prisma);
    if (adminIds.length === 0) return;

    for (const r of rows) {
      let updated = false;
      try {
        const prior = await prisma.$queryRaw<{ EscalatedAt: Date | null }[]>`
          SELECT EscalatedAt FROM dbo.SystemTicketAssignee WHERE Id = ${r.AssigneePk}
        `;
        if (prior?.[0]?.EscalatedAt != null) continue;

        await prisma.$executeRaw`
          UPDATE dbo.SystemTicketAssignee
          SET EscalatedAt = SYSUTCDATETIME()
          WHERE Id = ${r.AssigneePk} AND EscalatedAt IS NULL
        `;

        const post = await prisma.$queryRaw<{ EscalatedAt: Date | null }[]>`
          SELECT EscalatedAt FROM dbo.SystemTicketAssignee WHERE Id = ${r.AssigneePk}
        `;
        updated = Boolean(post?.[0]?.EscalatedAt);
      } catch (e) {
        console.warn("[TicketService] escalation update failed:", e instanceof Error ? e.message : String(e));
        continue;
      }
      if (!updated) continue;

      try {
        const ticketPrior = await prisma.systemTicket.findUnique({
          where: { Id: r.TicketId },
          select: { Status: true, AutomationStatus: true },
        });
        if (ticketPrior && ticketPrior.Status !== "ESCALATED") {
          await prisma.systemTicket.update({
            where: { Id: r.TicketId },
            data: { Status: "ESCALATED" },
          });
          await TicketService.recordTimelineStatusChange(
            prisma,
            r.TicketId,
            { Status: ticketPrior.Status, AutomationStatus: ticketPrior.AutomationStatus },
            { Status: "ESCALATED", AutomationStatus: ticketPrior.AutomationStatus },
            { reason: "manager_idle_escalation", actorName: "System" },
          );
        }
      } catch (e) {
        console.warn(
          "[TicketService] escalation ticket status update failed:",
          e instanceof Error ? e.message : String(e),
        );
      }

      let managerLabel = `User #${r.UserId}`;
      try {
        const nm = await prisma.$queryRaw<
          { FirstName: string | null; LastName: string | null; UserName: string | null }[]
        >`
          SELECT TOP 1 FirstName, LastName, UserName FROM dbo.PZ_User WHERE Id = ${r.UserId}
        `;
        const u = nm?.[0];
        if (u) {
          managerLabel =
            [u.FirstName, u.LastName].filter(Boolean).join(" ").trim() || u.UserName || managerLabel;
        }
      } catch {
        /* keep default */
      }

      const title = "Manager idle — ticket escalated";
      const windowLabel = formatEscalationIdleWindow(minutes);
      const body = `${managerLabel} has had no activity on ticket ${r.TicketNumber} for ${windowLabel} while awaiting review.`;

      for (const adminId of adminIds) {
        try {
          await prisma.$executeRaw`
            INSERT INTO dbo.AppNotification (UserId, NotificationType, Title, Body, TicketId)
            VALUES (${adminId}, N'TICKET_MANAGER_IDLE_ESCALATION', ${title}, ${body}, ${r.TicketId})
          `;
        } catch (e) {
          console.warn(
            "[TicketService] AppNotification (admin escalation) skipped:",
            e instanceof Error ? e.message : String(e),
          );
        }
      }

      try {
        await sendTicketEscalationEmailsToAdmins(prisma, {
          adminUserIds: adminIds,
          ticketId: r.TicketId,
          title,
          body,
        });
      } catch (e) {
        console.warn(
          "[TicketService] escalation email skipped:",
          e instanceof Error ? e.message : String(e),
        );
      }

      try {
        await recordEventDb(prisma, r.TicketId, "MANAGER_IDLE_ESCALATED", {
          text: `${managerLabel} marked escalated (no activity for ${minutes} min). Admins were notified.`,
          managerUserId: r.UserId,
          managerName: managerLabel,
          ticketNumber: r.TicketNumber,
          idleMinutes: minutes,
          assigneeRowId: r.AssigneePk,
        });
      } catch (e) {
        console.warn(
          "[TicketService] MANAGER_IDLE_ESCALATED event skipped:",
          e instanceof Error ? e.message : String(e),
        );
      }
    }
  },
};

async function loadAdminNotificationUserIds(prisma: PrismaClient): Promise<number[]> {
  const ids = new Set<number>();
  try {
    const byPos = await prisma.pZ_User.findMany({
      where: {
        Active: true,
        PositionId: 3,
        AND: [{ OR: [{ IsHide: null }, { IsHide: false }] }],
      },
      select: { Id: true },
    });
    for (const u of byPos) ids.add(u.Id);

    const byFlag = await prisma.pZ_User.findMany({
      where: {
        Active: true,
        IsAdmin: true,
        AND: [{ OR: [{ IsHide: null }, { IsHide: false }] }],
      },
      select: { Id: true },
    });
    for (const u of byFlag) ids.add(u.Id);

    const byRole = await prisma.pZ_User.findMany({
      where: {
        Active: true,
        AND: [
          { OR: [{ IsHide: null }, { IsHide: false }] },
          { PZ_UserRole: { some: { PZ_Role: { RoleName: "Admin" } } } },
        ],
      },
      select: { Id: true },
    });
    for (const u of byRole) ids.add(u.Id);
  } catch {
    return [];
  }
  return Array.from(ids);
}

/**
 * Active users with admin position (`PZ_User.PositionId = 3`) eligible as write-off approvers.
 * Uses raw SQL so the list does not depend on Prisma relation shapes; keep in sync with status validation.
 */
export async function loadAdminApproversForWriteOff(
  prisma: PrismaClient,
): Promise<{ id: number; name: string; userName: string | null }[]> {
  try {
    const rows = await prisma.$queryRaw<
      { Id: number; FirstName: string | null; LastName: string | null; UserName: string | null }[]
    >`
      SELECT Id, FirstName, LastName, UserName
      FROM dbo.PZ_User
      WHERE Active = 1
        AND PositionId = 3
        AND (IsHide IS NULL OR IsHide = 0)
      ORDER BY LastName, FirstName, UserName
    `;
    return (rows ?? []).map((r) => {
      const name = [r.FirstName, r.LastName].filter(Boolean).join(" ").trim();
      return {
        id: Number(r.Id),
        name: name || r.UserName || `User ${r.Id}`,
        userName: r.UserName ?? null,
      };
    });
  } catch (e) {
    console.warn(
      "[TicketService] loadAdminApproversForWriteOff:",
      e instanceof Error ? e.message : String(e),
    );
    return [];
  }
}
