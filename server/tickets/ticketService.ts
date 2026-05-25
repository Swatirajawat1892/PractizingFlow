import { Prisma, type PrismaClient, type SystemTicket } from "@prisma/client";
import {
  SYSTEM_TICKET_PROCESS_DENIAL_MANAGEMENT,
  SYSTEM_TICKET_PROCESS_OHID_BILLING_REPORT,
  SYSTEM_TICKET_SOURCE,
  SYSTEM_TICKET_SOURCE_BILLING_SUMMARY,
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

/** OHID automation summary tickets are assigned only to users with these `PZ_User.PositionId` values (billing = 4). */
const OHID_SUMMARY_TICKET_POSITION_IDS: Readonly<number[]> = [4];

/** Substrings match Temporal activity type names (any casing). Order = specificity first. Shown to billing readers. */
const OHID_ACTIVITY_LABEL_ENTRIES: ReadonlyArray<readonly [string, string]> = [
  ["ohidAddPatientStickyNote", "add a billing chart note"],
  ["ohidAddInsurancePolicy", "add insurance information to the chart"],
  ["ohidAddNonEncounterTask", "create an internal billing task"],
  ["ohidFetchLookupData", "look up billing categories in the system"],
  ["ohidFetchBillingAuth", "connect to the billing system"],
  ["ohidParseEligibility", "confirm eligibility details from the Ohio Medicaid screen"],
  ["ohidPlaywrightEligibility", "check Ohio Medicaid eligibility online"],
  ["runOhidLogin", "sign in to Ohio Medicaid (legacy step)"],
  ["ohidPlaywrightLogin", "sign in to Ohio Medicaid"],
];

export function friendlyOhidActivityLabel(activityType: string | null | undefined): string {
  const raw = String(activityType ?? "").trim();
  if (!raw) return "a system step";
  const norm = raw.toLowerCase();
  for (const [needle, label] of OHID_ACTIVITY_LABEL_ENTRIES) {
    if (norm.includes(needle.toLowerCase())) return label;
  }
  /** Strip technical suffixes; last resort for unknown activity types. */
  return raw.replace(/(?:Playwright|Temporal|Activity)/gi, "").replace(/[_-]+/g, " ").trim() || "a system step";
}

function normalizeAutomationStepStatus(status: string): string {
  const u = status.toUpperCase();
  if (u === "COMPLETED") return "COMPLETED";
  if (u === "FAILED" || u === "TIMED_OUT" || u === "CANCELED") return u === "FAILED" ? "FAILED" : u;
  if (u === "STARTED") return "STARTED";
  if (u === "SCHEDULED") return "SCHEDULED";
  return status || "UNKNOWN";
}

function humanizeWorkflowCloseEvent(closeEventType: string | null | undefined): string {
  const t = String(closeEventType ?? "").trim();
  if (t === "WORKFLOW_EXECUTION_COMPLETED") return "completed";
  if (t === "WORKFLOW_EXECUTION_FAILED") return "stopped because of an error";
  if (t === "WORKFLOW_EXECUTION_TIMED_OUT") return "timed out";
  if (t === "WORKFLOW_EXECUTION_CANCELED" || t === "WORKFLOW_EXECUTION_TERMINATED") return "was cancelled before finishing";
  if (!t) return "finished (outcome not recorded)";
  return `ended (${t.replace(/^WORKFLOW_EXECUTION_/i, "").replace(/_/g, " ").toLowerCase()})`;
}

function formatStepListForSummary(labels: string[]): string {
  const uniq = Array.from(new Set(labels.map((s) => s.trim()).filter(Boolean)));
  if (uniq.length === 0) return "";
  if (uniq.length === 1) return uniq[0]!;
  if (uniq.length === 2) return `${uniq[0]} and ${uniq[1]}`;
  return `${uniq.slice(0, -1).join(", ")}, and ${uniq[uniq.length - 1]}`;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

function truncWords(s: string, maxChars: number): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t.length <= maxChars) return t;
  return `${t.slice(0, Math.max(0, maxChars - 1)).trim()}…`;
}

/** Strip common leading symbols from upstream eligibility messages. */
function stripLeadingUiSymbols(s: string): string {
  let t = s.replace(/^\s+/, "").trim();
  for (const sym of ["❌", "✅"]) {
    if (t.startsWith(sym)) t = t.slice(sym.length).trim();
  }
  return t;
}

/** Turn worker skip/error reasons into language suitable for billing staff (no APIs, product codes, or workflow jargon). */
function humanizeOhidSkipReason(reason: string): string {
  const r = reason.replace(/\s+/g, " ").trim();
  const exact: Record<string, string> = {
    "PatientStickyNote/Add API call removed from workflow — no billing sticky note is posted.":
      "A short billing note was not added to the chart (this optional step is turned off).",
    "PatientStickyNote posting was removed from the OHID workflow.":
      "A short billing note was not added to the chart (this optional step is turned off).",
    "PatientStickyNote/Add disabled — workflow no longer generates or posts billing sticky notes.":
      "A short billing note was not added to the chart (this optional step is turned off).",
    "PatientStickyNote integration disabled.":
      "A short billing note was not added to the chart (this optional step is turned off).",
  };
  if (r in exact) return exact[r]!;

  let out = r;
  out = out.replace(/^Skipped:\s*/i, "");
  if (/PatientStickyNote/i.test(out) && /removed|disabled|no .*posted/i.test(out)) {
    return "A short billing note was not added to the chart (this optional step is turned off).";
  }
  if (/second eligibility search completed.*InsurancePolicy.*LookupData.*NonEncounterTask/i.test(out)) {
    return "The follow-up path used insurance and billing steps instead of the usual billing lookup task (because an extra eligibility check had already been run).";
  }
  if (
    /Company match not evaluated/i.test(out) ||
    /provide medicateSearch\.companyName/i.test(out)
  ) {
    return "No managed-care name was provided for comparison, so some billing steps were not run.";
  }
  if (/Company name did not match/i.test(out) && /BillingAuth.*not called/i.test(out)) {
    return "The managed-care name on the screen did not match what was requested, so some billing steps were not run.";
  }

  out = out
    .replace(/\bLookupData\b/gi, "billing lookup")
    .replace(/\bNonEncounterTask\b/gi, "billing task")
    .replace(/\bInsurancePolicy\b/gi, "insurance update")
    .replace(/\bPatientStickyNote\b/gi, "chart note")
    .replace(/\bBillingAuth\b/gi, "billing sign-in")
    .replace(/\bATC\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return truncWords(out, 480);
}

/** Map HTTP-style errors to plain language; avoid exposing status codes to readers. */
function humanizeHttpOrSystemError(raw: string): string {
  const s = raw.replace(/\s+/g, " ").trim();
  const http = s.match(/\bHTTP\s+(\d{3})\b/i);
  if (http) {
    const code = http[1];
    if (code === "401" || code === "403") return "access was denied — use the linked ticket if you need follow-up.";
    if (code === "404") return "the item was not found in the billing system.";
    if (code === "500" || code === "502" || code === "503")
      return "the billing system reported an error when saving — use the linked ticket if you need follow-up.";
    return "the system returned an error — see the linked ticket for more detail.";
  }
  return truncWords(s, 380);
}

/** Plain-text bullet line from workflow payload fields (no secrets; non-technical wording). */
function summarizeServiceOutcome(label: string, v: unknown): string | null {
  if (v == null) return null;
  if (!isRecord(v)) return `${label}: Not available.`;

  if (label.includes("Billing categories and priorities")) {
    const tc = v.taskCategories;
    const pr = v.priorities;
    const tcBad = isRecord(tc) && tc.ok === false;
    const prBad = isRecord(pr) && pr.ok === false;
    if (tcBad || prBad) {
      const e1 = isRecord(tc) && typeof tc.error === "string" ? tc.error.trim() : "";
      const e2 = isRecord(pr) && typeof pr.error === "string" ? pr.error.trim() : "";
      const err = e1 || e2 || "unknown error";
      return `${label}: Could not load — ${humanizeHttpOrSystemError(err)}`;
    }
    if ((isRecord(tc) && tc.ok === true) || (isRecord(pr) && pr.ok === true)) {
      return `${label}: Loaded successfully.`;
    }
    return `${label}: Partial result — see the parent ticket if needed.`;
  }

  if (v.skipped === true) {
    const reason = typeof v.reason === "string" && v.reason.trim() ? v.reason.trim() : "not needed on this path.";
    return `${label}: Not run — ${humanizeOhidSkipReason(reason)}`;
  }
  if (v.ok === true) {
    if (label.includes("Billing sign-in")) return `${label}: Connected successfully.`;
    if (label.includes("Insurance update")) {
      return `${label}: Saved successfully.`;
    }
    if (label.includes("Billing note on the chart")) {
      const src = typeof v.noteSource === "string" ? ` (${v.noteSource} wording)` : "";
      const note = typeof v.note === "string" && v.note.trim() ? truncWords(v.note.trim(), 500) : "";
      return `${label}: Added.${src}${note ? ` Preview: ${note}` : ""}`;
    }
    if (label.includes("Internal billing task")) return `${label}: Completed.`;
    return `${label}: Completed.`;
  }
  if (v.ok === false) {
    const err =
      typeof v.error === "string" && v.error.trim()
        ? v.error.trim()
        : typeof v.step === "string"
          ? `stopped at ${v.step}`
          : "unknown error";
    return `${label}: Did not complete — ${humanizeHttpOrSystemError(err)}`;
  }
  return null;
}

function patientDetailBulletLines(recipient: Record<string, unknown> | null): string[] {
  if (!recipient) return [];
  const parts: string[] = [];
  const fn = recipient.firstNameMi ?? recipient.firstName;
  const ln = recipient.lastName;
  const dob = recipient.dateOfBirth ?? recipient.DateOfBirth;
  const mb = recipient.medicaidBillingNumber ?? recipient.medicaidId;
  const name =
    [typeof fn === "string" ? fn : "", typeof ln === "string" ? ln : ""].filter(Boolean).join(" ").trim();
  if (name) parts.push(`Name shown: ${name}`);
  if (typeof dob === "string" && dob.trim()) parts.push(`Date of birth on file: ${dob.trim()}`);
  if (typeof mb === "string" && mb.trim()) parts.push(`Medicaid ID on the screen: ${mb.trim()}`);
  if (parts.length === 0) return [];
  return parts.map((p) => `• ${p}`);
}

function managedCareComparisonBulletLines(em: Record<string, unknown> | null): string[] {
  if (!em) return [];
  const lines: string[] = [];
  const inc = em.inputCompanyName;
  const ui = em.uiCompanyName ?? em.planName;
  const match = em.match;
  const msg = em.message ?? em.Message;
  if (typeof inc === "string" && inc.trim()) lines.push(`Name you asked us to compare: “${inc.trim()}”`);
  if (typeof ui === "string" && ui.trim()) lines.push(`Plan name shown on the eligibility screen: “${ui.trim()}”`);
  if (typeof match === "boolean")
    lines.push(
      match
        ? "Does it match what you entered? Yes — the names align."
        : "Does it match what you entered? No — they do not align.",
    );
  if (typeof msg === "string" && msg.trim()) {
    const detail = truncWords(stripLeadingUiSymbols(msg.trim()), 600);
    lines.push(`Additional detail: ${detail}`);
  }
  if (lines.length === 0) return [];
  return lines.map((l) => `• ${l}`);
}

function benefitPlanBriefBulletLines(rows: unknown[] | null | undefined): string[] {
  if (!rows?.length) return [];
  const brief = rows
    .slice(0, 8)
    .map((p) => {
      if (!isRecord(p)) return null;
      const nm = p.benefitAssignmentPlan ?? p.planName ?? p.name;
      const ef = p.effectiveDate ?? p.effective;
      const en = p.endDate ?? p.end;
      if (typeof nm !== "string") return null;
      const bits: string[] = [nm.trim()];
      if (typeof ef === "string" && ef.trim()) bits.push(`effective ${ef.trim()}`);
      if (typeof en === "string" && en.trim()) bits.push(`through ${en.trim()}`);
      return bits.length > 1 ? `${bits[0]} (${bits.slice(1).join(", ")})` : bits[0]!;
    })
    .filter((x): x is string => typeof x === "string" && x.length > 0);
  return brief.map((b) => `• ${b}`);
}

function managedCarePlanTableBulletLines(rows: unknown[] | null | undefined): string[] {
  if (!rows?.length) return [];
  const brief = rows
    .slice(0, 12)
    .map((row) => {
      if (!isRecord(row)) return null;
      const planName = row.planName;
      const payerId = row.payerId;
      const desc = row.planDescription;
      const ef = row.effectiveDate ?? row.effective;
      const en = row.endDate ?? row.end;
      const benefits = row.managedCareBenefits;
      if (typeof planName !== "string" && typeof payerId !== "string") return null;
      const bits: string[] = [];
      if (typeof planName === "string" && planName.trim()) bits.push(planName.trim());
      if (typeof payerId === "string" && payerId.trim()) bits.push(`Payer ${payerId.trim()}`);
      if (typeof desc === "string" && desc.trim()) bits.push(desc.trim());
      if (typeof ef === "string" && ef.trim()) bits.push(`effective ${ef.trim()}`);
      if (typeof en === "string" && en.trim()) bits.push(`through ${en.trim()}`);
      if (typeof benefits === "string" && benefits.trim()) bits.push(`Benefits: ${truncWords(benefits.trim(), 120)}`);
      return bits.length > 0 ? bits.join(" — ") : null;
    })
    .filter((x): x is string => typeof x === "string" && x.length > 0);
  return brief.map((b) => `• ${b}`);
}

/**
 * Rich billing-facing narrative from decoded Temporal workflow input + completion payload (OHID workflow).
 * When prior-month DOS research runs, the billing narrative uses **1st** and **2nd** headings with scraped tables for each pass.
 * For a single search, copy uses the first vs latest screen layout without those dual headings.
 */
export function buildOhidWorkflowDetailedNarrative(workflowStartInput: unknown | null, workflowResult: unknown | null): string {
  const sections: string[] = [];

  const appendPatientRowFromRecipient = (recipient: Record<string, unknown> | null, heading: string): void => {
    const lines = patientDetailBulletLines(recipient);
    if (lines.length > 0) sections.push(`${heading}\n${lines.join("\n")}`);
  };

  const appendManagedCareSection = (em: Record<string, unknown> | null, heading: string): void => {
    const lines = managedCareComparisonBulletLines(em);
    if (lines.length > 0) sections.push(`${heading}\n${lines.join("\n")}`);
  };

  const appendBenefitPlanBriefs = (
    heading: string,
    rows: unknown[] | null | undefined,
  ): void => {
    const brief = benefitPlanBriefBulletLines(rows);
    if (brief.length > 0) sections.push(`${heading}\n${brief.join("\n")}`);
  };

  const ms =
    workflowStartInput != null && isRecord(workflowStartInput) && isRecord(workflowStartInput.medicateSearch)
      ? (workflowStartInput.medicateSearch as Record<string, unknown>)
      : null;
  if (ms) {
    const lines: string[] = [];
    const mid = ms.medicaidBillingNumber;
    const dob = ms.dateOfBirth;
    const fromDos = ms.fromDos;
    const toDos = ms.toDos;
    const company = ms.companyName;
    if (typeof mid === "string" && mid.trim()) lines.push(`Medicaid member ID used: ${mid.trim()}`);
    if (typeof dob === "string" && dob.trim()) lines.push(`Date of birth entered: ${dob.trim()}`);
    if (typeof fromDos === "string" && fromDos.trim() && typeof toDos === "string" && toDos.trim()) {
      lines.push(`Service date range checked: ${fromDos.trim()} through ${toDos.trim()}`);
    }
    if (typeof company === "string" && company.trim()) {
      lines.push(`Managed-care plan name to compare: “${company.trim()}”`);
    }
    if (lines.length > 0) sections.push(`What we looked up\n${lines.map((l) => `• ${l}`).join("\n")}`);
  }

  const r = workflowResult != null && isRecord(workflowResult) ? workflowResult : null;
  if (!r) {
    return sections.length > 0 ? sections.join("\n\n") : "";
  }

  const magiFirst =
    r.magiFirstSearch != null && isRecord(r.magiFirstSearch) ? (r.magiFirstSearch as Record<string, unknown>) : null;
  const firstSnap =
    magiFirst != null &&
    magiFirst.firstSearchSnapshot != null &&
    isRecord(magiFirst.firstSearchSnapshot)
      ? (magiFirst.firstSearchSnapshot as Record<string, unknown>)
      : null;
  const useFirstScreenshot = Boolean(firstSnap);

  const dualSearch =
    magiFirst != null &&
    "researchRan" in magiFirst &&
    magiFirst.researchRan === true &&
    firstSnap != null;

  if (dualSearch) {
    const fs = firstSnap as Record<string, unknown>;
    const se =
      r.searchEligibility != null && isRecord(r.searchEligibility)
        ? (r.searchEligibility as Record<string, unknown>)
        : null;

    const pushEligibilityRound = (
      label: string,
      rec: Record<string, unknown> | null,
      cm: Record<string, unknown> | null,
      benefits: unknown[] | undefined,
      managed: unknown[] | undefined,
      scrapeWarnings: unknown[] | undefined,
    ): void => {
      const chunks: string[] = [label];
      const p = patientDetailBulletLines(rec);
      if (p.length) chunks.push(`Member on screen\n${p.join("\n")}`);
      const mcc = managedCareComparisonBulletLines(cm);
      if (mcc.length) chunks.push(`Managed-care plan comparison\n${mcc.join("\n")}`);
      const bp = benefitPlanBriefBulletLines(benefits);
      if (bp.length) chunks.push(`Benefit / Assignment plan lines\n${bp.join("\n")}`);
      const mp = managedCarePlanTableBulletLines(managed);
      if (mp.length) chunks.push(`Managed care plans\n${mp.join("\n")}`);
      if (scrapeWarnings?.length) {
        const wl = scrapeWarnings.map((w) => `• ${truncWords(String(w), 220)}`);
        chunks.push(`Scrape notes\n${wl.join("\n")}`);
      }
      sections.push(chunks.join("\n\n"));
    };

    const rec1 =
      fs.recipientInformation != null && isRecord(fs.recipientInformation)
        ? (fs.recipientInformation as Record<string, unknown>)
        : null;
    const cm1 =
      fs.companyMatch != null && isRecord(fs.companyMatch) ? (fs.companyMatch as Record<string, unknown>) : null;
    const ben1 = Array.isArray(fs.benefitAssignmentPlans) ? fs.benefitAssignmentPlans : [];
    const man1 = Array.isArray(fs.managedCarePlans) ? fs.managedCarePlans : [];
    const warn1 = Array.isArray(fs.extractionWarnings) ? fs.extractionWarnings : undefined;

    pushEligibilityRound("1st", rec1, cm1, ben1, man1, warn1);

    const linesWhy: string[] = [];
    const nChecked =
      typeof magiFirst.benefitAssignmentPlansChecked === "number" &&
      Number.isFinite(magiFirst.benefitAssignmentPlansChecked)
        ? magiFirst.benefitAssignmentPlansChecked
        : null;
    if (typeof magiFirst.hadMagiMentalHealthUnderBenefitAssignment === "boolean") {
      linesWhy.push(
        magiFirst.hadMagiMentalHealthUnderBenefitAssignment
          ? `On the first eligibility screen, the specialized mental-health plan line we check for was present (plan lines reviewed: ${nChecked ?? "several"}).`
          : `On the first eligibility screen, the specialized mental-health plan line we check for was not present (plan lines reviewed: ${nChecked ?? "several"}).`,
      );
    }
    const companyMatchedFirst =
      cm1 != null && typeof cm1.match === "boolean" ? (cm1.match as boolean) : null;
    const hadStrictRow = magiFirst.hadMagiMentalHealthUnderBenefitAssignment === true;
    const reasons: string[] = [];
    if (companyMatchedFirst === false) {
      reasons.push("the managed-care name did not match on the first screen");
    }
    if (!hadStrictRow && typeof magiFirst.hadMagiMentalHealthUnderBenefitAssignment === "boolean") {
      reasons.push("that specialized mental-health plan line was missing from the first plan list");
    }
    linesWhy.push(
      reasons.length > 0
        ? `Because ${reasons.join(" and ")}, eligibility was checked a second time using the previous month for the service dates (same steps, earlier dates).`
        : "Eligibility was checked a second time using the previous month for the service dates. If that seems inconsistent with the sections above, open the linked denial ticket for screenshots.",
    );
    sections.push(`Why a second pass ran\n${linesWhy.map((l) => `• ${l}`).join("\n")}`);

    const rec2 =
      se?.recipientInformation != null && isRecord(se.recipientInformation)
        ? (se.recipientInformation as Record<string, unknown>)
        : r.recipientInformation != null && isRecord(r.recipientInformation)
          ? (r.recipientInformation as Record<string, unknown>)
          : null;
    const cm2 =
      se?.companyMatch != null && isRecord(se.companyMatch)
        ? (se.companyMatch as Record<string, unknown>)
        : r.eligibilityCompanyMatch != null && isRecord(r.eligibilityCompanyMatch)
          ? (r.eligibilityCompanyMatch as Record<string, unknown>)
          : null;
    const ben2 = se && Array.isArray(se.benefitAssignmentPlans) ? se.benefitAssignmentPlans : [];
    const man2 = se && Array.isArray(se.managedCarePlans) ? se.managedCarePlans : [];
    const warn2 = se && Array.isArray(se.extractionWarnings) ? se.extractionWarnings : undefined;

    pushEligibilityRound("2nd", rec2, cm2, ben2, man2, warn2);

    const magiDual =
      r.magiMentalHealthCheck != null && isRecord(r.magiMentalHealthCheck)
        ? (r.magiMentalHealthCheck as Record<string, unknown>)
        : null;
    if (magiDual) {
      const lines: string[] = [];
      if ("found" in magiDual && typeof magiDual.found === "boolean") {
        lines.push(
          magiDual.found
            ? "The specialized mental-health managed-care line was found on the latest (second) eligibility review."
            : "The specialized mental-health managed-care line was not found on the latest (second) eligibility review.",
        );
      }
      const msg = magiDual.message;
      if (typeof msg === "string" && msg.trim()) lines.push(truncWords(msg.trim(), 500));
      if (lines.length > 0) {
        sections.push(`Mental-health managed-care line (after 2nd search)\n${lines.map((l) => `• ${l}`).join("\n")}`);
      }
    }

    const downstreamLinesDual: string[] = [];
    const bAuthD = summarizeServiceOutcome("Billing sign-in", r.billingAuth);
    if (bAuthD) downstreamLinesDual.push(`• ${bAuthD}`);
    const lkD = summarizeServiceOutcome("Billing categories and priorities", r.lookupData);
    if (lkD) downstreamLinesDual.push(`• ${lkD}`);
    const netD = summarizeServiceOutcome("Internal billing task", r.nonEncounterTaskAdd);
    if (netD) downstreamLinesDual.push(`• ${netD}`);
    const insD = summarizeServiceOutcome("Insurance update in the chart", r.insurancePolicy);
    if (insD) downstreamLinesDual.push(`• ${insD}`);
    const stickyD = summarizeServiceOutcome("Billing note on the chart", r.stickyNote);
    if (stickyD) downstreamLinesDual.push(`• ${stickyD}`);
    if (downstreamLinesDual.length > 0) {
      sections.push(`What happened next in billing\n${downstreamLinesDual.join("\n")}`);
    }

    return sections.filter(Boolean).join("\n\n");
  }

  const recipientFromFirst =
    useFirstScreenshot && firstSnap!.recipientInformation != null && isRecord(firstSnap!.recipientInformation)
      ? (firstSnap!.recipientInformation as Record<string, unknown>)
      : null;
  const recipientFallback =
    r.recipientInformation != null && isRecord(r.recipientInformation)
      ? (r.recipientInformation as Record<string, unknown>)
      : null;
  appendPatientRowFromRecipient(
    recipientFromFirst ?? recipientFallback,
    useFirstScreenshot ? "Member on the first eligibility screen" : "Member on the eligibility screen",
  );

  const cmFromFirst =
    useFirstScreenshot &&
    firstSnap!.companyMatch != null &&
    isRecord(firstSnap!.companyMatch)
      ? (firstSnap!.companyMatch as Record<string, unknown>)
      : null;
  const cmFallback =
    r.eligibilityCompanyMatch != null && isRecord(r.eligibilityCompanyMatch)
      ? (r.eligibilityCompanyMatch as Record<string, unknown>)
      : null;
  appendManagedCareSection(
    cmFromFirst ?? cmFallback,
    useFirstScreenshot ? "Managed-care plan comparison (first screen)" : "Managed-care plan comparison",
  );

  /** Parser-only check uses the **final** scrape when company match is false — omit here if we anchored copy on the first screen. */
  const magi =
    r.magiMentalHealthCheck != null && isRecord(r.magiMentalHealthCheck)
      ? (r.magiMentalHealthCheck as Record<string, unknown>)
      : null;
  if (!useFirstScreenshot && magi) {
    const lines: string[] = [];
    if ("found" in magi && typeof magi.found === "boolean") {
      lines.push(
        magi.found
          ? "The specialized mental-health managed-care line was found on the latest eligibility review."
          : "The specialized mental-health managed-care line was not found on the latest eligibility review.",
      );
    }
    const msg = magi.message;
    if (typeof msg === "string" && msg.trim()) lines.push(truncWords(msg.trim(), 500));
    if (lines.length > 0) sections.push(`Mental-health managed-care line (latest screen)\n${lines.map((l) => `• ${l}`).join("\n")}`);
  }

  if (magiFirst && useFirstScreenshot) {
    const lines: string[] = [];
    const nChecked =
      typeof magiFirst.benefitAssignmentPlansChecked === "number" &&
      Number.isFinite(magiFirst.benefitAssignmentPlansChecked)
        ? magiFirst.benefitAssignmentPlansChecked
        : null;
    if (typeof magiFirst.hadMagiMentalHealthUnderBenefitAssignment === "boolean") {
      lines.push(
        magiFirst.hadMagiMentalHealthUnderBenefitAssignment
          ? `On the first eligibility screen, the specialized mental-health plan line we check for was present (plan lines reviewed: ${nChecked ?? "several"}).`
          : `On the first eligibility screen, the specialized mental-health plan line we check for was not present (plan lines reviewed: ${nChecked ?? "several"}).`,
      );
    }
    if (magiFirst.researchRan === true) {
      const cm0 = cmFromFirst ?? cmFallback;
      const companyMatchedFirst =
        cm0 != null && typeof cm0.match === "boolean" ? (cm0.match as boolean) : null;
      const hadStrictRow = magiFirst.hadMagiMentalHealthUnderBenefitAssignment === true;
      const reasons: string[] = [];
      if (companyMatchedFirst === false) {
        reasons.push("the managed-care name did not match on the first screen");
      }
      if (!hadStrictRow && typeof magiFirst.hadMagiMentalHealthUnderBenefitAssignment === "boolean") {
        reasons.push("that specialized mental-health plan line was missing from the first plan list");
      }
      lines.push(
        reasons.length > 0
          ? `Because ${reasons.join(" and ")}, eligibility was checked a second time using the previous month for the service dates (same steps, earlier dates).`
          : "Eligibility was checked a second time using the previous month for the service dates. If that seems inconsistent with the lines above, open the linked denial ticket for screenshots.",
      );
      lines.push(
        "Everything above (plan lines and managed-care comparison) refers to the first eligibility screen only — not that second check.",
      );
    }
    if (lines.length > 0) {
      sections.push(`First screen summary and follow-up review\n${lines.map((l) => `• ${l}`).join("\n")}`);
    }
  } else if (magiFirst) {
    const lines: string[] = [];
    if (magiFirst.researchRan === true) {
      lines.push("A second eligibility check using earlier service dates was run.");
      if (typeof magiFirst.hadMagiMentalHealthUnderBenefitAssignment === "boolean") {
        lines.push(
          magiFirst.hadMagiMentalHealthUnderBenefitAssignment
            ? "On the first screen, the specialized mental-health plan line we look for was present."
            : "On the first screen, the specialized mental-health plan line we look for was not present.",
        );
      }
    } else {
      lines.push("No extra eligibility pass with earlier dates was needed.");
    }
    if (typeof magiFirst.message === "string" && magiFirst.message.trim()) {
      lines.push(truncWords(magiFirst.message.trim(), 400));
    }
    if (lines.length > 0) {
      sections.push(`First eligibility pass (summary)\n${lines.map((l) => `• ${l}`).join("\n")}`);
    }
  }

  if (!useFirstScreenshot && typeof r.magiFirstSearchMessage === "string" && r.magiFirstSearchMessage.trim()) {
    sections.push(`Details from the first review\n• ${truncWords(r.magiFirstSearchMessage.trim(), 500)}`);
  }

  const downstreamLines: string[] = [];
  const bAuth = summarizeServiceOutcome("Billing sign-in", r.billingAuth);
  if (bAuth) downstreamLines.push(`• ${bAuth}`);
  const lk = summarizeServiceOutcome("Billing categories and priorities", r.lookupData);
  if (lk) downstreamLines.push(`• ${lk}`);
  const net = summarizeServiceOutcome("Internal billing task", r.nonEncounterTaskAdd);
  if (net) downstreamLines.push(`• ${net}`);
  const ins = summarizeServiceOutcome("Insurance update in the chart", r.insurancePolicy);
  if (ins) downstreamLines.push(`• ${ins}`);
  const sticky = summarizeServiceOutcome("Billing note on the chart", r.stickyNote);
  if (sticky) downstreamLines.push(`• ${sticky}`);
  if (downstreamLines.length > 0)
    sections.push(`What happened next in billing\n${downstreamLines.join("\n")}`);

  const planRowsFirst =
    useFirstScreenshot && Array.isArray(firstSnap!.benefitAssignmentPlans)
      ? (firstSnap!.benefitAssignmentPlans as unknown[])
      : null;
  const planRowsDefault =
    r.searchEligibility != null &&
    isRecord(r.searchEligibility) &&
    Array.isArray(r.searchEligibility.benefitAssignmentPlans)
      ? r.searchEligibility.benefitAssignmentPlans
      : null;
  appendBenefitPlanBriefs(
    useFirstScreenshot
      ? "Plan lines on the first eligibility screen (top rows)"
      : "Plan lines on the eligibility screen (top rows)",
    planRowsFirst ?? planRowsDefault,
  );

  return sections.filter(Boolean).join("\n\n");
}

/**
 * Plain-language billing summary from Temporal OHID activity rows (deterministic; no LLM).
 * Optional parent / workflow context is included when the billing spin-off ticket is created.
 */
export function formatOhidWorkflowReportDescription(opts: {
  patientId: number | null | undefined;
  claimId: number | null | undefined;
  activities: Array<{ activityType: string | null; status: string }>;
  closeEventType: string | null;
  /** When set (e.g. billing summary ticket), add a short link line at the top */
  parentTicketNumber?: string | null;
  parentTicketId?: number | null;
  temporalWorkflowId?: string | null;
  workflowResult?: unknown | null;
  workflowStartInput?: unknown | null;
}): string {
  const pid =
    opts.patientId != null && Number.isFinite(Number(opts.patientId)) ? String(opts.patientId) : null;
  const cid =
    opts.claimId != null && Number.isFinite(Number(opts.claimId)) ? String(opts.claimId) : null;
  const patientClaim =
    pid && cid
      ? `patient ${pid} (claim ${cid})`
      : pid
        ? `patient ${pid}`
        : cid
          ? `claim ${cid}`
          : "this case (patient/claim not linked on the ticket)";

  const outcome = humanizeWorkflowCloseEvent(opts.closeEventType);

  const byStatus = (st: string) =>
    opts.activities.filter((a) => normalizeAutomationStepStatus(a.status) === st);
  const completed = byStatus("COMPLETED");
  const failedLike = opts.activities.filter((a) => {
    const s = normalizeAutomationStepStatus(a.status);
    return s === "FAILED" || s === "TIMED_OUT" || s === "CANCELED";
  });

  const completedLabels = completed.map((a) => friendlyOhidActivityLabel(a.activityType));
  const stepsSentence =
    completedLabels.length > 0
      ? `Completed steps included: ${formatStepListForSummary(completedLabels)}.`
      : opts.activities.length === 0
        ? "A step-by-step checklist was not available for this run."
        : "The run record did not show which individual steps finished.";

  let secondParagraph = `Ohio Medicaid eligibility for ${patientClaim} ${outcome}. ${stepsSentence}`;

  if (failedLike.length > 0) {
    secondParagraph += ` Something on the run may still need follow-up — see the linked denial ticket for details.`;
  }

  const blocks: string[] = [];

  if (opts.parentTicketNumber && opts.parentTicketId != null && Number.isFinite(opts.parentTicketId)) {
    blocks.push(
      `This billing summary goes with denial ticket ${opts.parentTicketNumber} (#${opts.parentTicketId}).`,
    );
  } else if (opts.parentTicketNumber) {
    blocks.push(`This billing summary goes with denial ticket ${opts.parentTicketNumber}.`);
  }

  const detailNarrative = buildOhidWorkflowDetailedNarrative(
    opts.workflowStartInput ?? null,
    opts.workflowResult ?? null,
  );
  if (detailNarrative.trim()) {
    blocks.push(detailNarrative);
  }

  blocks.push(secondParagraph);

  blocks.push(
    "For attachments, full notes, and back-and-forth messages, use the linked denial ticket. This entry is a short billing summary only.",
  );

  return blocks.join("\n\n");
}

function mergeTicketMetadataJson(prev: string | null | undefined, patch: Record<string, unknown>): string {
  let obj: Record<string, unknown> = {};
  try {
    if (prev) obj = JSON.parse(prev) as Record<string, unknown>;
  } catch {
    obj = {};
  }
  return JSON.stringify({ ...obj, ...patch });
}

/**
 * Comma-separated `PZ_User.PositionId` values for manager handoff on the **denial workflow** ticket
 * (not the billing summary ticket). Default `[5]`.
 */
export function ticketManagerPositionIdsFromEnv(): number[] {
  const raw = process.env.TICKET_MANAGER_POSITION_IDS?.trim();
  if (!raw) return [5];
  const ids = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  return ids.length > 0 ? ids : [5];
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

export type AssignToUsersOptions = {
  /** When false, `ManagerIdsCsv` on the ticket is ignored when building the assignee list (default true). */
  mergeManagerIdsCsv?: boolean;
  /** When true, existing assignee rows are removed so the ticket is assigned exactly to `userIds` (after merges). Default false (additive). */
  replaceAssignees?: boolean;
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

  async assignToUsers(
    prisma: PrismaClient,
    ticketId: number,
    userIds: number[],
    opts?: AssignToUsersOptions,
  ): Promise<void> {
    const mergeManagerIdsCsv = opts?.mergeManagerIdsCsv !== false;
    const replaceAssignees = opts?.replaceAssignees === true;

    const fromCaller = Array.from(new Set(userIds.filter((n) => Number.isFinite(n) && n > 0)));

    const ticketRow = await prisma.$queryRaw<{ ManagerIdsCsv: string | null }[]>`
      SELECT ManagerIdsCsv FROM dbo.SystemTicket WHERE Id = ${ticketId}
    `;
    const csvIds = parseManagerIdsCsv(ticketRow?.[0]?.ManagerIdsCsv ?? null);
    // Merge role-based / workflow assignees with anyone already listed on the ticket (ManagerIdsCsv)
    // so dedicated managers (e.g. only in CSV) get assignee rows + in-app notifications.
    const unionIds = Array.from(new Set(mergeManagerIdsCsv ? [...fromCaller, ...csvIds] : fromCaller)).filter(
      (n) => Number.isFinite(n) && n > 0,
    );
    if (unionIds.length === 0) return;

    const priorAssignees = await prisma.$queryRaw<{ UserId: number }[]>`
      SELECT UserId FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId}
    `;
    const priorSet = new Set(
      (priorAssignees ?? []).map((r) => Number((r as { UserId: number }).UserId)).filter((n) => Number.isFinite(n)),
    );
    const newlyAssigned = unionIds.filter((u) => !priorSet.has(u));

    if (replaceAssignees) {
      await prisma.$executeRaw`
        DELETE FROM dbo.SystemTicketAssignee WHERE TicketId = ${ticketId}
      `;
      for (const u of unionIds) {
        await prisma.$executeRaw`
          INSERT INTO dbo.SystemTicketAssignee (TicketId, UserId)
          VALUES (${ticketId}, ${u})
        `;
      }
    } else {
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
    }

    // Also store a comma-separated list on the ticket row.
    // This is a denormalized convenience field; assignments remain the source of truth.
    let mergedCsv: string;
    if (replaceAssignees && !mergeManagerIdsCsv) {
      mergedCsv = [...unionIds].sort((a, b) => a - b).join(",");
    } else {
      const existingCsv = ticketRow?.[0]?.ManagerIdsCsv ?? null;
      const existingIds = parseManagerIdsCsv(existingCsv);
      const merged = Array.from(new Set([...existingIds, ...unionIds])).sort((a, b) => a - b);
      mergedCsv = merged.join(",");
    }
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
   * Does not add the ticket creator to assignees — creators remain visible as reporter only.
   * Idempotent via assignToUsers.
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

    await TicketService.assignToUsers(prisma, ticketId, coreIds);
  },

  /**
   * Assign **only** active billing users (`PZ_User.PositionId` **4**) to a ticket.
   * Replaces assignees (does not merge `ManagerIdsCsv`). Used for OHID billing-summary tickets.
   */
  async ensureDenialManagersAfterOhidHandoff(prisma: PrismaClient, ticketId: number): Promise<void> {
    const positions = [...OHID_SUMMARY_TICKET_POSITION_IDS];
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

    await TicketService.assignToUsers(prisma, ticketId, coreIds, {
      mergeManagerIdsCsv: false,
      replaceAssignees: true,
    });

    await prisma.$executeRaw`
      UPDATE dbo.SystemTicket
      SET Priority = COALESCE(Priority, 'Medium'), UpdatedAt = SYSUTCDATETIME()
      WHERE Id = ${ticketId}
    `;
  },

  /**
   * Backfill `PatientId` / `ClaimId` on the denial workflow ticket from `Metadata.chargesReportDataId`
   * when those columns are null. Does **not** change Description or assignees.
   */
  async backfillSystemTicketPatientClaimFromChargesMetadata(prisma: PrismaClient, ticketId: number): Promise<void> {
    if (!Number.isFinite(ticketId) || ticketId < 1) return;

    const rows = await prisma.$queryRaw<{ PatientId: number | null; ClaimId: number | null; Metadata: string | null }[]>`
      SELECT PatientId, ClaimId, Metadata FROM dbo.SystemTicket WHERE Id = ${ticketId}
    `;
    const row = rows?.[0];
    if (!row) return;

    let metaObj: Record<string, unknown> = {};
    try {
      if (row.Metadata) metaObj = JSON.parse(row.Metadata) as Record<string, unknown>;
    } catch {
      metaObj = {};
    }

    const crdRaw = metaObj.chargesReportDataId;
    const crdId = crdRaw !== undefined && crdRaw !== null && String(crdRaw).trim() !== "" ? Number(crdRaw) : NaN;

    let patientId: number | null = row.PatientId;
    let claimId: number | null = row.ClaimId;

    if (!(Number.isFinite(crdId) && crdId > 0 && (patientId == null || claimId == null))) return;

      try {
        const charge = await prisma.chargesReportData.findUnique({
          where: { Id: BigInt(crdId) },
          select: { PatientId: true, ClaimId: true },
        });
        const pid = charge?.PatientId != null ? Number(charge.PatientId) : null;
        const cid = charge?.ClaimId != null ? Number(charge.ClaimId) : null;
        const data: { PatientId?: number | null; ClaimId?: number | null } = {};
        if (patientId == null && pid != null && Number.isFinite(pid)) data.PatientId = pid;
        if (claimId == null && cid != null && Number.isFinite(cid)) data.ClaimId = cid;
        if (Object.keys(data).length > 0) {
          await prisma.systemTicket.update({
            where: { Id: ticketId },
            data,
          });
        }
      } catch (e) {
        console.warn(
        "[TicketService] backfillSystemTicketPatientClaimFromChargesMetadata:",
          e instanceof Error ? e.message : String(e),
        );
      }
  },

  /**
   * Creates a **separate** billing-team ticket (assignees = PositionId 4) with a Playwright/Temporal step report.
   * The parent denial workflow ticket is unchanged (no description overwrite, no billing-only assignee replace).
   * Idempotent via `Metadata.ohidBillingSummaryTicketId` on the parent row.
   */
  async ensureOhidBillingSummaryTicket(
    prisma: PrismaClient,
    workflowTicketId: number,
    ctx: {
      activities: Array<{ activityType: string | null; status: string }>;
      closeEventType: string | null;
      workflowResult?: unknown | null;
      workflowStartInput?: unknown | null;
    },
  ): Promise<number | null> {
    if (!Number.isFinite(workflowTicketId) || workflowTicketId < 1) return null;

    await TicketService.backfillSystemTicketPatientClaimFromChargesMetadata(prisma, workflowTicketId);

    const headerRow = await prisma.systemTicket.findUnique({
      where: { Id: workflowTicketId },
      select: {
        Source: true,
        ProcessType: true,
        TemporalWorkflowId: true,
        TicketNumber: true,
        PatientId: true,
        ClaimId: true,
        Metadata: true,
        CreatedById: true,
      },
    });
    if (!headerRow) return null;
    if (headerRow.Source === SYSTEM_TICKET_SOURCE_BILLING_SUMMARY) return null;
    if (headerRow.ProcessType !== SYSTEM_TICKET_PROCESS_DENIAL_MANAGEMENT) return null;
    if (!headerRow.TemporalWorkflowId || !String(headerRow.TemporalWorkflowId).trim()) return null;

    let parentMeta: Record<string, unknown> = {};
    try {
      if (headerRow.Metadata) parentMeta = JSON.parse(headerRow.Metadata) as Record<string, unknown>;
    } catch {
      parentMeta = {};
    }
    const existingChild = parentMeta.ohidBillingSummaryTicketId;
    if (typeof existingChild === "number" && Number.isFinite(existingChild) && existingChild > 0) {
      const stillThere = await prisma.systemTicket.findUnique({ where: { Id: existingChild }, select: { Id: true } });
      if (stillThere) return existingChild;
    }

    const patientId = headerRow.PatientId;
    const claimId = headerRow.ClaimId;
    const parentNumber = headerRow.TicketNumber ?? String(workflowTicketId);

    const description = formatOhidWorkflowReportDescription({
      patientId,
      claimId,
      activities: ctx.activities,
      closeEventType: ctx.closeEventType,
      parentTicketNumber: parentNumber,
      parentTicketId: workflowTicketId,
      temporalWorkflowId: headerRow.TemporalWorkflowId,
      workflowResult: ctx.workflowResult ?? null,
      workflowStartInput: ctx.workflowStartInput ?? null,
    });

    const childMeta = mergeTicketMetadataJson(null, {
      parentSystemTicketId: workflowTicketId,
      parentTicketNumber: parentNumber,
      temporalWorkflowId: headerRow.TemporalWorkflowId,
      chargesReportDataId: parentMeta.chargesReportDataId,
      ohidBillingSummaryForWorkflowTicket: true,
    });

    let newChildId: number;
    try {
      newChildId = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          {
            Id: number;
            Metadata: string | null;
            PatientId: number | null;
            ClaimId: number | null;
            TicketNumber: string;
            CreatedById: number;
            TemporalWorkflowId: string | null;
            TemporalRunId: string | null;
          }[]
        >`
          SELECT Id, Metadata, PatientId, ClaimId, TicketNumber, CreatedById, TemporalWorkflowId, TemporalRunId
          FROM dbo.SystemTicket WITH (UPDLOCK, ROWLOCK)
          WHERE Id = ${workflowTicketId}
        `;
        const parent = locked?.[0];
        if (!parent) throw new Error("Parent ticket missing in transaction");

        let m: Record<string, unknown> = {};
        try {
          if (parent.Metadata) m = JSON.parse(parent.Metadata) as Record<string, unknown>;
        } catch {
          m = {};
        }
        const again = m.ohidBillingSummaryTicketId;
        if (typeof again === "number" && Number.isFinite(again) && again > 0) {
          const exists = await tx.systemTicket.findUnique({ where: { Id: again }, select: { Id: true } });
          if (exists) return again;
        }

        const row = await tx.systemTicket.create({
          data: {
            TicketNumber: makeTicketNumber(),
            Type: SYSTEM_TICKET_TYPE,
            Source: SYSTEM_TICKET_SOURCE_BILLING_SUMMARY,
            ProcessType: SYSTEM_TICKET_PROCESS_OHID_BILLING_REPORT,
            Status: "WAITING_FOR_USER",
            AutomationStatus: "COMPLETED",
            CreatedById: parent.CreatedById,
            PatientId: parent.PatientId,
            ClaimId: parent.ClaimId,
            Subject: `OHID Playwright run — billing (${parent.TicketNumber})`,
            Priority: "Medium",
            Description: description,
            Metadata: childMeta,
          },
        });

        await tx.systemTicketEvent.create({
          data: {
            TicketId: row.Id,
            EventType: "TICKET_CREATED",
            Payload: JSON.stringify({
              ticketNumber: row.TicketNumber,
              kind: "ohid_billing_summary",
              parentSystemTicketId: workflowTicketId,
            }),
          },
        });

        const mergedParent = mergeTicketMetadataJson(parent.Metadata, {
          ohidBillingSummaryTicketId: row.Id,
          ohidBillingSummaryCreatedAt: new Date().toISOString(),
        });
        await tx.systemTicket.update({
          where: { Id: workflowTicketId },
          data: { Metadata: mergedParent, UpdatedAt: new Date() },
        });

        return row.Id;
      });
    } catch (e) {
      console.warn(
        "[TicketService] ensureOhidBillingSummaryTicket:",
        e instanceof Error ? e.message : String(e),
      );
      return null;
    }

    try {
      await TicketService.ensureDenialManagersAfterOhidHandoff(prisma, newChildId);
    } catch (e) {
      console.warn(
        "[TicketService] ensureOhidBillingSummaryTicket billing assignees:",
        e instanceof Error ? e.message : String(e),
      );
    }

    return newChildId;
  },

  /** @deprecated Prefer {@link ensureOhidBillingSummaryTicket}; kept for compatibility — only backfills patient/claim on the workflow ticket. */
  async applyOhidWorkflowCompletionReport(
    prisma: PrismaClient,
    ticketId: number,
    _ctx: {
      activities: Array<{ activityType: string | null; status: string }>;
      closeEventType: string | null;
    },
  ): Promise<void> {
    await TicketService.backfillSystemTicketPatientClaimFromChargesMetadata(prisma, ticketId);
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
