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
} from "drizzle-orm/pg-core";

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

// User storage table - MANDATORY for Replit Auth
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  role: varchar("role").default("Viewer"), // Admin, Analyst, Viewer
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;

// Medical Charges/Denials Data Table
export const chargesReportData = pgTable("charges_report_data", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  chargeId: integer("charge_id"),
  chargePostDate: date("charge_post_date"),
  dosDate: date("dos_date"),
  cptCode: varchar("cpt_code", { length: 10 }),
  description: varchar("description", { length: 200 }),
  chargeAmount: decimal("charge_amount", { precision: 10, scale: 2 }),
  payment: decimal("payment", { precision: 10, scale: 2 }),
  adjustment: decimal("adjustment", { precision: 10, scale: 2 }),
  dueAmount: decimal("due_amount", { precision: 10, scale: 2 }),
  denial: varchar("denial", { length: 50 }),
  denialAmount: decimal("denial_amount", { precision: 10, scale: 2 }),
  insuranceCompanyName: varchar("insurance_company_name", { length: 200 }),
  reasonCode1: varchar("reason_code1", { length: 20 }),
  reasonCode2: varchar("reason_code2", { length: 20 }),
  reasonCode3: varchar("reason_code3", { length: 20 }),
  reasonCode4: varchar("reason_code4", { length: 20 }),
  reasonCodeDescription: varchar("reason_code_description", { length: 2000 }),
  remarkCode1: varchar("remark_code1", { length: 20 }),
  remarkCode2: varchar("remark_code2", { length: 20 }),
  remarkCode3: varchar("remark_code3", { length: 20 }),
  remarkCode4: varchar("remark_code4", { length: 20 }),
  remarkCodes: varchar("remark_codes", { length: 200 }),
  claimStatus: varchar("claim_status", { length: 50 }),
  patientName: varchar("patient_name", { length: 200 }),
  patientId: integer("patient_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type ChargeReportData = typeof chargesReportData.$inferSelect;
export type InsertChargeReportData = typeof chargesReportData.$inferInsert;
