// Referenced from blueprint:javascript_log_in_with_replit and blueprint:javascript_database
import { sql } from 'drizzle-orm';
import {
  index,
  jsonb,
  pgTable,
  timestamp,
  varchar,
  date,
  integer,
  decimal,
  boolean,
  uuid,
  text,
  smallint,
  primaryKey,
  bigint,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Session storage table - MANDATORY for Replit Auth
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

// User storage table - Local Authentication
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  passwordHash: varchar("password_hash", { length: 255 }),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  role: varchar("role").default("Viewer"),
  department: varchar("department"),
  phone: varchar("phone"),
  isActive: boolean("is_active").default(true),
  isApproved: boolean("is_approved").default(false),
  mustChangePassword: boolean("must_change_password").default(false),
  isLocked: boolean("is_locked").default(false),
  lockedAt: timestamp("locked_at"),
  lockedBy: varchar("locked_by"),
  loginAttempts: integer("login_attempts").default(0),
  lastLoginAt: timestamp("last_login_at"),
  passwordResetToken: varchar("password_reset_token", { length: 255 }),
  passwordResetExpires: timestamp("password_reset_expires"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lockedAt: true,
  loginAttempts: true,
  lastLoginAt: true,
  passwordResetToken: true,
  passwordResetExpires: true,
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email("Invalid email address"),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const registerUserSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
});

export type InsertUser = z.infer<typeof insertUserSchema>;

// Medical Charges/Denials Data Table - Comprehensive schema matching SQL Server table
export const chargesReportData = pgTable("charges_report_data", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  chargeId: integer("charge_id"),
  chargePostDate: date("charge_post_date"),
  dosDate: date("dos_date"),
  cptCode: varchar("cpt_code", { length: 10 }),
  description: varchar("description", { length: 200 }),
  chargeAmount: decimal("charge_amount", { precision: 19, scale: 4 }),
  payment: decimal("payment", { precision: 19, scale: 4 }),
  adjustment: decimal("adjustment", { precision: 19, scale: 4 }),
  dueAmount: decimal("due_amount", { precision: 19, scale: 4 }),
  aging: varchar("aging", { length: 35 }),
  agingText: varchar("aging_text", { length: 35 }),
  adjustmentCode: varchar("adjustment_code", { length: 100 }),
  denial: varchar("denial", { length: 50 }),
  insuranceCompanyId: integer("insurance_company_id"),
  insuranceCompanyName: varchar("insurance_company_name", { length: 200 }),
  companyType: varchar("company_type", { length: 200 }),
  performingProviderId: integer("perforing_provider_id"), // Matches SQL typo "Perforing"
  performingProviderName: varchar("perforing_provider_name", { length: 200 }), // Matches SQL typo "Perforing"
  paymentReceived: varchar("payment_received", { length: 50 }),
  claimId: integer("claim_id"),
  claimSentDate: date("claim_sent_date"),
  claimStatus: varchar("claim_status", { length: 50 }),
  performingFacilityId: integer("performing_facility_id"),
  performingFacilityName: varchar("performing_facility_name", { length: 100 }),
  createdDate: timestamp("created_date"),
  denialAmount: decimal("denial_amount", { precision: 19, scale: 4 }),
  dueBy: varchar("due_by", { length: 50 }),
  claimSent: varchar("claim_sent", { length: 10 }),
  paymentPostDate: varchar("payment_post_date", { length: 30 }),
  remitDate: varchar("remit_date", { length: 30 }),
  invoiceId: integer("invoice_id"),
  patientCaseId: integer("patient_case_id"),
  patientId: integer("patient_id"),
  billingId: varchar("billing_id", { length: 20 }),
  firstName: varchar("first_name", { length: 100 }),
  lastName: varchar("last_name", { length: 100 }),
  dob: date("dob"),
  patientUId: varchar("patient_uid", { length: 50 }),
  performingProviderUId: varchar("performing_provider_uid", { length: 50 }),
  patientCaseUId: varchar("patient_case_uid", { length: 50 }),
  invoiceUId: varchar("invoice_uid", { length: 50 }),
  patientName: varchar("patient_name", { length: 200 }),
  accessionNumber: varchar("accession_number", { length: 50 }),
  agingByPostDate: varchar("aging_by_post_date", { length: 50 }),
  agingByPostDateText: varchar("aging_by_post_date_text", { length: 50 }),
  feeAmount: decimal("fee_amount", { precision: 19, scale: 4 }),
  reasonCodeDescription: varchar("reason_code_description", { length: 2000 }),
  writeOffAmount: decimal("write_off_amount", { precision: 19, scale: 4 }),
  writeOffReasonCode: varchar("write_off_reason_code", { length: 2000 }),
  patientPayment: decimal("patient_payment", { precision: 19, scale: 4 }),
  cogs: decimal("cogs", { precision: 19, scale: 4 }),
  billProviderId: integer("bill_provider_id"),
  billProviderName: varchar("bill_provider_name", { length: 200 }),
  billFacilityId: integer("bill_facility_id"),
  billFacilityName: varchar("bill_facility_name", { length: 200 }),
  supervisingProviderId: integer("supervising_provider_id"),
  supervisingProviderName: varchar("supervising_provider_name", { length: 200 }),
  orderingProviderId: integer("orderring_provider_id"), // Matches SQL typo "Orderring"
  orderingProviderName: varchar("orderring_provider_name", { length: 200 }), // Matches SQL typo "Orderring"
  mod1: varchar("mod1", { length: 5 }),
  mod2: varchar("mod2", { length: 5 }),
  mod3: varchar("mod3", { length: 5 }),
  mod4: varchar("mod4", { length: 5 }),
  icd1: varchar("icd1", { length: 10 }),
  icd2: varchar("icd2", { length: 10 }),
  icd3: varchar("icd3", { length: 10 }),
  icd4: varchar("icd4", { length: 10 }),
  qty: integer("qty"),
  rollUpQty: integer("roll_up_qty"),
  rollUpAccessions: varchar("roll_up_accessions", { length: 200 }),
  isRollUp: varchar("is_roll_up", { length: 10 }),
  deleted: varchar("deleted", { length: 10 }),
  rollUpRefAccession: varchar("roll_up_ref_accession", { length: 20 }),
  reasonCode1: varchar("reason_code1", { length: 20 }),
  reasonCode2: varchar("reason_code2", { length: 20 }),
  reasonCode3: varchar("reason_code3", { length: 20 }),
  reasonCode4: varchar("reason_code4", { length: 20 }),
  remarkCode1: varchar("remark_code1", { length: 20 }),
  remarkCode2: varchar("remark_code2", { length: 20 }),
  remarkCode3: varchar("remark_code3", { length: 20 }),
  remarkCode4: varchar("remark_code4", { length: 20 }),
  remarkCodes: varchar("remark_codes", { length: 200 }),
  primaryInsuranceCompanyId: integer("primary_insurance_company_id"),
  primaryPolicyNo: varchar("primary_policy_no", { length: 20 }),
  primaryPolicyHolderName: varchar("primary_policy_holder_name", { length: 200 }),
  primaryPolicyHolderDob: varchar("primary_policy_holder_dob", { length: 20 }),
  primaryPolicyHolderRelation: varchar("primary_policy_holder_relation", { length: 20 }),
  primaryInsuranceCompanyName: varchar("primary_insurance_company_name", { length: 200 }),
  primaryCompanyType: varchar("primary_company_type", { length: 50 }),
  secondaryInsuranceCompanyId: integer("secondary_insurance_company_id"),
  secondaryPolicyNo: varchar("secondary_policy_no", { length: 20 }),
  secondaryPolicyHolderName: varchar("secondary_policy_holder_name", { length: 200 }),
  secondaryPolicyHolderDob: varchar("secondary_policy_holder_dob", { length: 20 }),
  secondaryPolicyHolderRelation: varchar("secondary_policy_holder_relation", { length: 20 }),
  secondaryInsuranceCompanyName: varchar("secondary_insurance_company_name", { length: 200 }),
  secondaryCompanyType: varchar("secondary_company_type", { length: 50 }),
  date30: date("date_30"),
  date60: date("date_60"),
  date90: date("date_90"),
  date120: date("date_120"),
  pos: varchar("pos", { length: 10 }),
  authorizationNumber: varchar("authorization_number", { length: 100 }),
  patientPhone: varchar("patient_phone", { length: 20 }),
  patientSsn: varchar("patient_ssn", { length: 20 }),
  performingQualification: varchar("performing_qualification", { length: 200 }),
  orderingQualification: varchar("orderring_qualification", { length: 200 }), // Matches SQL typo "Orderring"
  refDoctorId: integer("ref_dcotor_id"), // Matches SQL typo "RefDcotor"
  refDoctorName: varchar("ref_dcotor_name", { length: 100 }), // Matches SQL typo "RefDcotor"
  chargeUId: uuid("charge_uid"),
  noteCategoryName: varchar("note_category_name", { length: 200 }),
  chargeNote: varchar("charge_note", { length: 2000 }),
  chargeNoteDate: timestamp("charge_note_date"),
  isBillable: boolean("is_billable"),
  nonBillableComments: varchar("non_billable_comments", { length: 500 }),
  emrBillingId: varchar("emr_billing_id", { length: 20 }),
  patientAccountNumber: varchar("patient_account_number", { length: 100 }),
  icnNumber: varchar("icn_number", { length: 100 }),
  patientAccountNumberSecondary: varchar("patient_account_number_secondary", { length: 100 }),
  icnNumberSecondary: varchar("icn_number_secondary", { length: 100 }),
  assignedTo: varchar("assigned_to", { length: 100 }),
  assignedBy: varchar("assigned_by", { length: 100 }),
  assignedDate: date("assigned_date"),
  inWriteOffQueue: boolean("in_write_off_queue"),
  writeOffRequestReasonCode: varchar("write_off_request_reason_code", { length: 500 }),
  writeOffRequestReasonCodeDesc: varchar("write_off_request_reason_code_desc", { length: 2000 }),
  writeOffRequestComment: varchar("write_off_request_comment", { length: 500 }),
  writeOffRequestStatus: varchar("write_off_request_status", { length: 50 }),
  writeOffRequestDate: timestamp("write_off_request_date"),
  writeOffRequestBy: varchar("write_off_request_by", { length: 50 }),
  writeOffRequestModifiedDate: timestamp("write_off_request_modified_date"),
  primarySentDate: date("primary_sent_date"),
  secondarySentDate: date("secondary_sent_date"),
  isRejected: boolean("is_rejected"),
  rejectedPin: varchar("rejected_pin", { length: 200 }),
  performingProfessionalAbbreviation: varchar("performing_professional_abbreviation", { length: 100 }),
  patientStatementCount: integer("patient_statement_count"),
  primaryPriorAuthorizationNumber: varchar("primary_prior_authorization_number", { length: 50 }),
  secondaryPriorAuthorizationNumber: varchar("secondary_prior_authorization_number", { length: 50 }),
  chargePrimaryCompanyId: integer("charge_primary_company_id"),
  chargeSecondaryCompanyId: integer("charge_secondary_company_id"),
  chargeTertiaryCompanyId: integer("charge_tertiary_company_id"),
  chargePrimaryCompanyName: varchar("charge_primary_company_name", { length: 100 }),
  chargeSecondaryCompanyName: varchar("charge_secondary_company_name", { length: 100 }),
  chargeTertiaryCompanyName: varchar("charge_tertiary_company_name", { length: 100 }),
  chargePrimaryCompanyType: varchar("charge_primary_company_type", { length: 30 }),
  chargeSecondaryCompanyType: varchar("charge_secondary_company_type", { length: 30 }),
  chargeTertiaryCompanyType: varchar("charge_tertiary_company_type", { length: 30 }),
  isMedicaidCharge: boolean("is_medicaid_charge"),
  reviewNeeded: boolean("review_needed"),
  reviewComments: varchar("review_comments", { length: 1000 }),
  remark1Desc: varchar("remark1_desc", { length: 500 }),
  remark2Desc: varchar("remark2_desc", { length: 500 }),
  remark3Desc: varchar("remark3_desc", { length: 500 }),
  remark4Desc: varchar("remark4_desc", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow(),
});

export type ChargeReportData = typeof chargesReportData.$inferSelect;
export type InsertChargeReportData = typeof chargesReportData.$inferInsert;

// =============================================
// CARC / RARC Master Tables for Denial Management
// =============================================

// 1. CARC Master Table (Claim Adjustment Reason Codes)
export const carc = pgTable("carc", {
  carcCode: varchar("carc_code", { length: 10 }).primaryKey(),
  description: varchar("description", { length: 1000 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  addedDate: timestamp("added_date").defaultNow(),
  sourceVersion: varchar("source_version", { length: 50 }),
});

export type Carc = typeof carc.$inferSelect;
export type InsertCarc = typeof carc.$inferInsert;

// 2. RARC Master Table (Remittance Advice Remark Codes)
export const rarc = pgTable("rarc", {
  rarcCode: varchar("rarc_code", { length: 20 }).primaryKey(),
  description: varchar("description", { length: 1000 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  addedDate: timestamp("added_date").defaultNow(),
  sourceVersion: varchar("source_version", { length: 50 }),
});

export type Rarc = typeof rarc.$inferSelect;
export type InsertRarc = typeof rarc.$inferInsert;

// 3. Valid CARC + RARC combinations with denial classification
export const carcRarcLink = pgTable("carc_rarc_link", {
  carcCode: varchar("carc_code", { length: 10 }).notNull().references(() => carc.carcCode, { onDelete: 'cascade' }),
  rarcCode: varchar("rarc_code", { length: 20 }).notNull().references(() => rarc.rarcCode, { onDelete: 'cascade' }),
  isDenial: boolean("is_denial").notNull().default(false),
  requiresZeroPayment: boolean("requires_zero_payment").notNull().default(false),
  category: varchar("category", { length: 100 }),
  notes: text("notes"),
  addedDate: timestamp("added_date").defaultNow(),
  updatedDate: timestamp("updated_date"),
}, (table) => [
  primaryKey({ columns: [table.carcCode, table.rarcCode] }),
]);

export type CarcRarcLink = typeof carcRarcLink.$inferSelect;
export type InsertCarcRarcLink = typeof carcRarcLink.$inferInsert;

// 4. Static Suggested Actions (curated list tied to exact CARC+RARC)
export const carcRarcAction = pgTable("carc_rarc_action", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  carcCode: varchar("carc_code", { length: 10 }).notNull(),
  rarcCode: varchar("rarc_code", { length: 20 }).notNull(),
  actionOrder: smallint("action_order").notNull(),
  actionText: text("action_text").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  addedDate: timestamp("added_date").defaultNow(),
}, (table) => [
  index("idx_carc_rarc_action_pair").on(table.carcCode, table.rarcCode),
]);

export type CarcRarcAction = typeof carcRarcAction.$inferSelect;
export type InsertCarcRarcAction = typeof carcRarcAction.$inferInsert;

// 5. LLM-Generated Actions Cache (call LLM once, save forever)
export const carcRarcLlmCache = pgTable("carc_rarc_llm_cache", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  carcCode: varchar("carc_code", { length: 10 }).notNull(),
  rarcCode: varchar("rarc_code", { length: 20 }).notNull(),
  llmModel: varchar("llm_model", { length: 100 }).notNull(),
  llmResponse: text("llm_response").notNull(),
  responseHash: varchar("response_hash", { length: 64 }),
  tokenUsage: integer("token_usage"),
  responseTimeMs: integer("response_time_ms"),
  isPreferred: boolean("is_preferred").notNull().default(false),
  cachedDate: timestamp("cached_date").defaultNow(),
  lastUsedDate: timestamp("last_used_date"),
  usageCount: integer("usage_count").notNull().default(0),
}, (table) => [
  index("idx_llm_cache_codes").on(table.carcCode, table.rarcCode),
  index("idx_llm_cache_usage").on(table.lastUsedDate, table.usageCount),
]);

export type CarcRarcLlmCache = typeof carcRarcLlmCache.$inferSelect;
export type InsertCarcRarcLlmCache = typeof carcRarcLlmCache.$inferInsert;

// 6. Group Rules (CO/PR/PI/OA/CR) for denial classification
export const carcGroupRule = pgTable("carc_group_rule", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  groupCode: varchar("group_code", { length: 2 }).notNull(),
  carcCode: varchar("carc_code", { length: 10 }).notNull().references(() => carc.carcCode),
  status: varchar("status", { length: 30 }).notNull(),
  category: varchar("category", { length: 100 }),
  hint: varchar("hint", { length: 1000 }),
  sourceVersion: varchar("source_version", { length: 50 }),
  addedDate: timestamp("added_date").defaultNow(),
}, (table) => [
  index("idx_group_rule_codes").on(table.groupCode, table.carcCode),
]);

export type CarcGroupRule = typeof carcGroupRule.$inferSelect;
export type InsertCarcGroupRule = typeof carcGroupRule.$inferInsert;

// 7. Link LLM cache hits back to actual denials
export const denialLlmHistory = pgTable("denial_llm_history", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  chargeId: integer("charge_id").notNull().references(() => chargesReportData.id),
  carcCode: varchar("carc_code", { length: 10 }).notNull(),
  rarcCode: varchar("rarc_code", { length: 20 }).notNull(),
  llmModel: varchar("llm_model", { length: 100 }),
  usedStaticActions: boolean("used_static_actions").notNull().default(false),
  usedLlmActions: boolean("used_llm_actions").notNull().default(false),
  processedDate: timestamp("processed_date").defaultNow(),
}, (table) => [
  index("idx_denial_history_charge").on(table.chargeId),
]);

export type DenialLlmHistory = typeof denialLlmHistory.$inferSelect;
export type InsertDenialLlmHistory = typeof denialLlmHistory.$inferInsert;

// 8. LLM Settings (API keys stored as environment secrets, not in DB)
export const llmSettings = pgTable("llm_settings", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  provider: varchar("provider", { length: 50 }).notNull().default("openai"),
  model: varchar("model", { length: 100 }).notNull().default("gpt-4o-mini"),
  temperature: decimal("temperature", { precision: 3, scale: 2 }).default("0.7"),
  maxTokens: integer("max_tokens").default(1000),
  systemPrompt: text("system_prompt"),
  isActive: boolean("is_active").notNull().default(true),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: varchar("updated_by", { length: 100 }),
});

export type LlmSettings = typeof llmSettings.$inferSelect;
export type InsertLlmSettings = typeof llmSettings.$inferInsert;

// 9. Denial Rules - Define which CARC+RARC combinations are denials
export const denialRule = pgTable("denial_rule", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  carcCode: varchar("carc_code", { length: 10 }).notNull(),
  rarcCode: varchar("rarc_code", { length: 20 }),
  groupCode: varchar("group_code", { length: 2 }),
  isDenial: boolean("is_denial").notNull().default(true),
  category: varchar("category", { length: 100 }),
  priority: smallint("priority").default(0),
  notes: text("notes"),
  isActive: boolean("is_active").notNull().default(true),
  addedDate: timestamp("added_date").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: varchar("updated_by", { length: 100 }),
}, (table) => [
  index("idx_denial_rule_carc").on(table.carcCode),
  index("idx_denial_rule_rarc").on(table.rarcCode),
  index("idx_denial_rule_group").on(table.groupCode),
]);

export type DenialRule = typeof denialRule.$inferSelect;
export type InsertDenialRule = typeof denialRule.$inferInsert;

// =============================================
// API Keys for External Integrations
// =============================================

// API Key scopes for permission levels
export const apiKeyScopes = ['read_only', 'read_write', 'admin'] as const;
export type ApiKeyScope = typeof apiKeyScopes[number];

// API Key status
export const apiKeyStatuses = ['active', 'revoked', 'expired'] as const;
export type ApiKeyStatus = typeof apiKeyStatuses[number];

// 10. API Keys Table - Secure API keys with rotation support
export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 100 }).notNull(),
  description: text("description"),
  prefix: varchar("prefix", { length: 12 }).notNull().unique(),
  hashedKey: varchar("hashed_key", { length: 255 }).notNull(),
  scope: varchar("scope", { length: 20 }).notNull().default("read_only"),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  userId: varchar("user_id", { length: 255 }).notNull().references(() => users.id),
  createdBy: varchar("created_by", { length: 255 }).notNull(),
  expiresAt: timestamp("expires_at"),
  lastUsedAt: timestamp("last_used_at"),
  usageCount: integer("usage_count").notNull().default(0),
  rotatedFrom: uuid("rotated_from"),
  rotationGraceUntil: timestamp("rotation_grace_until"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_api_keys_prefix_status").on(table.prefix, table.status),
  index("idx_api_keys_user").on(table.userId),
  index("idx_api_keys_status").on(table.status),
]);

export type ApiKey = typeof apiKeys.$inferSelect;
export type InsertApiKey = typeof apiKeys.$inferInsert;

export const insertApiKeySchema = createInsertSchema(apiKeys).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastUsedAt: true,
  usageCount: true,
  hashedKey: true,
  prefix: true,
});

export type CreateApiKeyInput = z.infer<typeof insertApiKeySchema>;
