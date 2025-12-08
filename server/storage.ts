// Referenced from blueprint:javascript_log_in_with_replit and blueprint:javascript_database
import {
  users,
  chargesReportData,
  carc,
  rarc,
  carcRarcLink,
  carcRarcAction,
  carcRarcLlmCache,
  carcGroupRule,
  denialLlmHistory,
  llmSettings,
  denialRule,
  apiKeys,
  type User,
  type UpsertUser,
  type ChargeReportData,
  type InsertChargeReportData,
  type Carc,
  type InsertCarc,
  type Rarc,
  type InsertRarc,
  type CarcRarcLink,
  type InsertCarcRarcLink,
  type CarcRarcAction,
  type InsertCarcRarcAction,
  type CarcRarcLlmCache,
  type InsertCarcRarcLlmCache,
  type CarcGroupRule,
  type InsertCarcGroupRule,
  type DenialLlmHistory,
  type InsertDenialLlmHistory,
  type LlmSettings,
  type InsertLlmSettings,
  type DenialRule,
  type InsertDenialRule,
  type ApiKey,
  type InsertApiKey,
  type ApiKeyScope,
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, or, like, sql, asc, notLike, isNull, gt, lt } from "drizzle-orm";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export interface IStorage {
  // User operations - Local Authentication
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  upsertUser(user: UpsertUser): Promise<User>;
  createUser(user: UpsertUser): Promise<User>;
  createUserWithPassword(email: string, password: string, firstName: string, lastName: string): Promise<User>;
  updateUser(id: string, data: Partial<UpsertUser>): Promise<User | undefined>;
  deleteUser(id: string): Promise<boolean>;
  getAllUsers(): Promise<User[]>;
  getActiveUsers(): Promise<User[]>;
  updateUserRole(id: string, role: string): Promise<User | undefined>;
  lockUser(id: string, lockedById: string): Promise<User | undefined>;
  unlockUser(id: string): Promise<User | undefined>;
  resetUser(id: string): Promise<User | undefined>;
  deactivateUser(id: string): Promise<User | undefined>;
  activateUser(id: string): Promise<User | undefined>;
  updateLastLogin(id: string): Promise<User | undefined>;
  incrementLoginAttempts(id: string): Promise<User | undefined>;

  // Password operations for local auth
  verifyPassword(email: string, password: string): Promise<User | null>;
  setPassword(userId: string, password: string): Promise<boolean>;
  createPasswordResetToken(email: string): Promise<{ token: string; expires: Date } | null>;
  validatePasswordResetToken(email: string, token: string): Promise<boolean>;
  resetPasswordWithToken(email: string, token: string, newPassword: string): Promise<boolean>;
  clearPasswordResetToken(userId: string): Promise<boolean>;
  changePassword(userId: string, current: string, newPass: string): Promise<boolean>;

  // Charges/Denials operations
  getAllCharges(): Promise<ChargeReportData[]>;
  getChargeById(id: number): Promise<ChargeReportData | undefined>;
  createCharge(charge: InsertChargeReportData): Promise<ChargeReportData>;
  updateCharge(id: number, data: Partial<InsertChargeReportData>): Promise<ChargeReportData | undefined>;
  getDenials(): Promise<ChargeReportData[]>;
  searchCharges(query: string): Promise<ChargeReportData[]>;

  // CARC operations
  getAllCarc(): Promise<Carc[]>;
  getCarcByCode(code: string): Promise<Carc | undefined>;
  createCarc(data: InsertCarc): Promise<Carc>;
  updateCarc(code: string, data: Partial<InsertCarc>): Promise<Carc | undefined>;
  deleteCarc(code: string): Promise<boolean>;

  // RARC operations
  getAllRarc(): Promise<Rarc[]>;
  getRarcByCode(code: string): Promise<Rarc | undefined>;
  createRarc(data: InsertRarc): Promise<Rarc>;
  updateRarc(code: string, data: Partial<InsertRarc>): Promise<Rarc | undefined>;
  deleteRarc(code: string): Promise<boolean>;

  // CARC-RARC Link operations
  getAllCarcRarcLinks(): Promise<CarcRarcLink[]>;
  getCarcRarcLink(carcCode: string, rarcCode: string): Promise<CarcRarcLink | undefined>;
  createCarcRarcLink(data: InsertCarcRarcLink): Promise<CarcRarcLink>;
  updateCarcRarcLink(carcCode: string, rarcCode: string, data: Partial<InsertCarcRarcLink>): Promise<CarcRarcLink | undefined>;
  deleteCarcRarcLink(carcCode: string, rarcCode: string): Promise<boolean>;
  getLinksByCarc(carcCode: string): Promise<CarcRarcLink[]>;
  getLinksByRarc(rarcCode: string): Promise<CarcRarcLink[]>;
  getCarcRarcLinksWithActions(): Promise<Array<CarcRarcLink & { actions: CarcRarcAction[]; carcDescription?: string; rarcDescription?: string }>>;

  // CARC-RARC Action operations
  getActionsByCarcRarc(carcCode: string, rarcCode: string): Promise<CarcRarcAction[]>;
  createAction(data: InsertCarcRarcAction): Promise<CarcRarcAction>;
  updateAction(id: number, data: Partial<InsertCarcRarcAction>): Promise<CarcRarcAction | undefined>;
  deleteAction(id: number): Promise<boolean>;

  // LLM Cache operations
  getLlmCache(carcCode: string, rarcCode: string): Promise<CarcRarcLlmCache[]>;
  createLlmCache(data: InsertCarcRarcLlmCache): Promise<CarcRarcLlmCache>;
  updateLlmCacheUsage(id: number): Promise<CarcRarcLlmCache | undefined>;
  setLlmCachePreferred(id: number, isPreferred: boolean): Promise<CarcRarcLlmCache | undefined>;

  // Group Rule operations
  getAllGroupRules(): Promise<CarcGroupRule[]>;
  getGroupRuleByCarc(carcCode: string): Promise<CarcGroupRule[]>;
  createGroupRule(data: InsertCarcGroupRule): Promise<CarcGroupRule>;
  updateGroupRule(id: number, data: Partial<InsertCarcGroupRule>): Promise<CarcGroupRule | undefined>;
  deleteGroupRule(id: number): Promise<boolean>;

  // Denial LLM History operations
  getDenialHistory(chargeId: number): Promise<DenialLlmHistory[]>;
  createDenialHistory(data: InsertDenialLlmHistory): Promise<DenialLlmHistory>;

  // Combined action lookup (static + LLM)
  getDenialActions(carcCode: string, rarcCode: string): Promise<{
    staticActions: CarcRarcAction[];
    llmCache: CarcRarcLlmCache | null;
    carcInfo: Carc | null;
    rarcInfo: Rarc | null;
    groupRule: CarcGroupRule | null;
  }>;

  // Denials summary and advanced search
  getDenialsSummary(filters?: DenialFilters): Promise<DenialsSummary>;
  searchDenials(filters: DenialFilters & { page?: number; pageSize?: number }): Promise<{
    data: ChargeReportData[];
    total: number;
    page: number;
    pageSize: number;
  }>;

  // LLM Settings operations
  getLlmSettings(): Promise<LlmSettings | undefined>;
  updateLlmSettings(data: Partial<InsertLlmSettings>): Promise<LlmSettings>;

  // Denial Rule operations
  getAllDenialRules(): Promise<DenialRule[]>;
  getDenialRuleById(id: number): Promise<DenialRule | undefined>;
  getDenialRuleByCarc(carcCode: string): Promise<DenialRule[]>;
  getDenialRuleByCarcRarc(carcCode: string, rarcCode: string): Promise<DenialRule | undefined>;
  createDenialRule(data: InsertDenialRule): Promise<DenialRule>;
  updateDenialRule(id: number, data: Partial<InsertDenialRule>): Promise<DenialRule | undefined>;
  deleteDenialRule(id: number): Promise<boolean>;
  checkIsDenial(carcCode: string, rarcCode?: string): Promise<boolean>;

  // AI Denial Assistant operations
  getTopDenialReasons(limit?: number): Promise<Array<{ carcCode: string; description: string; count: number }>>;
  getRecoveryPotential(): Promise<{ highPriorityAmount: number; appealableAmount: number; totalDenials: number; totalAmount: number }>;
  getDenialSamples(limit?: number): Promise<Array<{ cptCode: string; carcCode: string; rarcCode: string; payer: string; amount: string; aging: string }>>;

  // Enhanced AI Analytics - No PHI
  getDenialsByProvider(limit?: number): Promise<Array<{ providerName: string; providerId: number | null; denialCount: number; totalAmount: number }>>;
  getDenialsByCptCode(limit?: number): Promise<Array<{ cptCode: string; description: string | null; denialCount: number; totalAmount: number }>>;
  getDenialsByPayer(limit?: number): Promise<Array<{ payerName: string; denialCount: number; totalAmount: number; claimCount: number; denialRate: number }>>;
  getDenialsByFacility(limit?: number): Promise<Array<{ facilityName: string; facilityId: number | null; denialCount: number; totalAmount: number }>>;
  getDenialsByAgingBucket(): Promise<Array<{ agingBucket: string; denialCount: number; totalAmount: number }>>;
  getDenialTrends(months?: number): Promise<Array<{ month: string; denialCount: number; totalAmount: number; claimCount: number }>>;
  getDenialsByRarcCode(limit?: number): Promise<Array<{ rarcCode: string; description: string; denialCount: number; totalAmount: number }>>;
  getComprehensiveAnalytics(): Promise<DenialAnalytics>;

  // API Key operations
  createApiKey(data: { name: string; description?: string; scope: ApiKeyScope; userId: string; createdBy: string; expiresAt?: Date }): Promise<{ key: ApiKey; rawKey: string }>;
  getApiKeyByPrefix(prefix: string): Promise<ApiKey | undefined>;
  getApiKeyById(id: string): Promise<ApiKey | undefined>;
  getAllApiKeys(): Promise<ApiKey[]>;
  getApiKeysByUser(userId: string): Promise<ApiKey[]>;
  updateApiKeyUsage(id: string): Promise<ApiKey | undefined>;
  revokeApiKey(id: string): Promise<ApiKey | undefined>;
  rotateApiKey(id: string, gracePeriodDays?: number): Promise<{ newKey: ApiKey; rawKey: string; oldKey: ApiKey } | undefined>;
  deleteApiKey(id: string): Promise<boolean>;
  validateApiKey(rawKey: string): Promise<{ valid: boolean; key?: ApiKey; error?: string }>;
  expireOldRotatedKeys(): Promise<number>;
}

// Types for denial filtering
export interface DenialFilters {
  search?: string;
  fromDate?: string;
  toDate?: string;
  payer?: string;
  status?: string;
  severity?: string;
  carcCode?: string;
  rarcCode?: string;
  showContractualAdjustments?: boolean;
  showPatientResponsibility?: boolean;
}

export interface DenialsSummary {
  actualDenials: { count: number; amount: number };
  patientResponsibility: { count: number; amount: number };
  denialRate: number;
  avgResolutionDays: number;
  topDenialReason: { code: string; description: string; count: number } | null;
  pendingReview: number;
}

export interface DenialAnalytics {
  summary: {
    totalDenials: number;
    totalAmount: number;
    avgDenialAmount: number;
    highPriorityAmount: number;
    appealableAmount: number;
  };
  byProvider: Array<{ providerName: string; providerId: number | null; denialCount: number; totalAmount: number }>;
  byCptCode: Array<{ cptCode: string; description: string | null; denialCount: number; totalAmount: number }>;
  byPayer: Array<{ payerName: string; denialCount: number; totalAmount: number; claimCount: number; denialRate: number }>;
  byFacility: Array<{ facilityName: string; facilityId: number | null; denialCount: number; totalAmount: number }>;
  byAgingBucket: Array<{ agingBucket: string; denialCount: number; totalAmount: number }>;
  byRarcCode: Array<{ rarcCode: string; description: string; denialCount: number; totalAmount: number }>;
  byCarcCode: Array<{ carcCode: string; description: string; count: number }>;
  trends: Array<{ month: string; denialCount: number; totalAmount: number; claimCount: number }>;
}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async upsertUser(userData: UpsertUser): Promise<User> {
    // First check if a user with this email already exists
    if (userData.email) {
      const existingByEmail = await db.select().from(users).where(eq(users.email, userData.email));
      if (existingByEmail.length > 0) {
        // Update the existing user (including updating their id if needed for OIDC)
        const [user] = await db
          .update(users)
          .set({
            ...userData,
            updatedAt: new Date(),
          })
          .where(eq(users.email, userData.email))
          .returning();
        return user;
      }
    }

    // Check if a user with this ID already exists
    if (userData.id) {
      const existingById = await db.select().from(users).where(eq(users.id, userData.id));
      if (existingById.length > 0) {
        const [user] = await db
          .update(users)
          .set({
            ...userData,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userData.id))
          .returning();
        return user;
      }
    }

    // Insert new user
    const [user] = await db.insert(users).values(userData).returning();
    return user;
  }

  async getAllUsers(): Promise<User[]> {
    return await db.select().from(users).orderBy(desc(users.createdAt));
  }

  async updateUserRole(id: string, role: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ role, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async createUser(userData: UpsertUser): Promise<User> {
    const [user] = await db.insert(users).values(userData).returning();
    return user;
  }

  async updateUser(id: string, data: Partial<UpsertUser>): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async deleteUser(id: string): Promise<boolean> {
    const result = await db.delete(users).where(eq(users.id, id));
    return true;
  }

  async getActiveUsers(): Promise<User[]> {
    return await db
      .select()
      .from(users)
      .where(eq(users.isActive, true))
      .orderBy(desc(users.createdAt));
  }

  async lockUser(id: string, lockedById: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        isLocked: true,
        lockedAt: new Date(),
        lockedBy: lockedById,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async unlockUser(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        isLocked: false,
        lockedAt: null,
        lockedBy: null,
        loginAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async resetUser(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        isLocked: false,
        lockedAt: null,
        lockedBy: null,
        loginAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async deactivateUser(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        isActive: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async activateUser(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        isActive: true,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async updateLastLogin(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        lastLoginAt: new Date(),
        loginAttempts: 0,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async incrementLoginAttempts(id: string): Promise<User | undefined> {
    const [user] = await db
      .update(users)
      .set({
        loginAttempts: sql`COALESCE(${users.loginAttempts}, 0) + 1`,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async createUserWithPassword(email: string, password: string, firstName: string, lastName: string): Promise<User> {
    const passwordHash = await bcrypt.hash(password, 10);
    const [user] = await db
      .insert(users)
      .values({
        email,
        passwordHash,
        firstName,
        lastName,
        role: "Viewer",
        isActive: true,
        isApproved: false, // Default to false for new registrations
        mustChangePassword: false,
        isLocked: false,
      })
      .returning();
    return user;
  }

  async verifyPassword(email: string, password: string): Promise<User | null> {
    const user = await this.getUserByEmail(email);
    if (!user || !user.passwordHash) {
      return null;
    }
    const isValid = await bcrypt.compare(password, user.passwordHash);
    return isValid ? user : null;
  }

  async setPassword(userId: string, password: string): Promise<boolean> {
    const passwordHash = await bcrypt.hash(password, 10);
    const [user] = await db
      .update(users)
      .set({
        passwordHash,
        mustChangePassword: false, // Clear the requirement
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return !!user;
  }

  async changePassword(userId: string, current: string, newPass: string): Promise<boolean> {
    const user = await this.getUser(userId);
    if (!user || !user.passwordHash) {
      throw new Error("User not found or has no password set");
    }

    const isValid = await bcrypt.compare(current, user.passwordHash);
    if (!isValid) {
      throw new Error("Incorrect current password");
    }

    return this.setPassword(userId, newPass);
  }

  async createPasswordResetToken(email: string): Promise<{ token: string; expires: Date } | null> {
    const user = await this.getUserByEmail(email);
    if (!user) {
      return null;
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
    const expires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await db
      .update(users)
      .set({
        passwordResetToken: hashedToken,
        passwordResetExpires: expires,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    return { token: rawToken, expires };
  }

  async validatePasswordResetToken(email: string, token: string): Promise<boolean> {
    const user = await this.getUserByEmail(email);
    if (!user || !user.passwordResetToken || !user.passwordResetExpires) {
      return false;
    }

    const hashedToken = crypto.createHash("sha256").update(token).digest("hex");
    const isTokenValid = user.passwordResetToken === hashedToken;
    const isNotExpired = new Date() < user.passwordResetExpires;

    return isTokenValid && isNotExpired;
  }

  async resetPasswordWithToken(email: string, token: string, newPassword: string): Promise<boolean> {
    const isValid = await this.validatePasswordResetToken(email, token);
    if (!isValid) {
      return false;
    }

    const user = await this.getUserByEmail(email);
    if (!user) {
      return false;
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const [updated] = await db
      .update(users)
      .set({
        passwordHash,
        passwordResetToken: null,
        passwordResetExpires: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id))
      .returning();

    return !!updated;
  }

  async clearPasswordResetToken(userId: string): Promise<boolean> {
    const [user] = await db
      .update(users)
      .set({
        passwordResetToken: null,
        passwordResetExpires: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return !!user;
  }

  // Charges operations
  async getAllCharges(): Promise<ChargeReportData[]> {
    return await db.select().from(chargesReportData).orderBy(desc(chargesReportData.chargePostDate)).limit(100);
  }

  async getChargeById(id: number): Promise<ChargeReportData | undefined> {
    const [charge] = await db.select().from(chargesReportData).where(eq(chargesReportData.id, id));
    return charge;
  }

  async createCharge(chargeData: InsertChargeReportData): Promise<ChargeReportData> {
    const [charge] = await db.insert(chargesReportData).values(chargeData).returning();
    return charge;
  }

  async updateCharge(id: number, data: Partial<InsertChargeReportData>): Promise<ChargeReportData | undefined> {
    const [charge] = await db
      .update(chargesReportData)
      .set(data)
      .where(eq(chargesReportData.id, id))
      .returning();
    return charge;
  }

  async getDenials(): Promise<ChargeReportData[]> {
    return await db
      .select()
      .from(chargesReportData)
      .where(eq(chargesReportData.denial, "Yes"))
      .orderBy(desc(chargesReportData.denialAmount))
      .limit(100);
  }

  async searchCharges(query: string): Promise<ChargeReportData[]> {
    return await db
      .select()
      .from(chargesReportData)
      .where(
        or(
          like(chargesReportData.patientName, `%${query}%`),
          like(chargesReportData.insuranceCompanyName, `%${query}%`),
          like(chargesReportData.reasonCode1, `%${query}%`)
        )
      )
      .limit(50);
  }

  // CARC operations
  async getAllCarc(): Promise<Carc[]> {
    return await db.select().from(carc).orderBy(asc(carc.carcCode));
  }

  async getCarcByCode(code: string): Promise<Carc | undefined> {
    const [result] = await db.select().from(carc).where(eq(carc.carcCode, code));
    return result;
  }

  async createCarc(data: InsertCarc): Promise<Carc> {
    const [result] = await db.insert(carc).values(data).returning();
    return result;
  }

  async updateCarc(code: string, data: Partial<InsertCarc>): Promise<Carc | undefined> {
    const [result] = await db.update(carc).set(data).where(eq(carc.carcCode, code)).returning();
    return result;
  }

  async deleteCarc(code: string): Promise<boolean> {
    const result = await db.delete(carc).where(eq(carc.carcCode, code));
    return (result.rowCount ?? 0) > 0;
  }

  // RARC operations
  async getAllRarc(): Promise<Rarc[]> {
    return await db.select().from(rarc).orderBy(asc(rarc.rarcCode));
  }

  async getRarcByCode(code: string): Promise<Rarc | undefined> {
    const [result] = await db.select().from(rarc).where(eq(rarc.rarcCode, code));
    return result;
  }

  async createRarc(data: InsertRarc): Promise<Rarc> {
    const [result] = await db.insert(rarc).values(data).returning();
    return result;
  }

  async updateRarc(code: string, data: Partial<InsertRarc>): Promise<Rarc | undefined> {
    const [result] = await db.update(rarc).set(data).where(eq(rarc.rarcCode, code)).returning();
    return result;
  }

  async deleteRarc(code: string): Promise<boolean> {
    const result = await db.delete(rarc).where(eq(rarc.rarcCode, code));
    return (result.rowCount ?? 0) > 0;
  }

  // CARC-RARC Link operations
  async getAllCarcRarcLinks(): Promise<CarcRarcLink[]> {
    return await db.select().from(carcRarcLink).orderBy(asc(carcRarcLink.carcCode), asc(carcRarcLink.rarcCode));
  }

  async getCarcRarcLink(carcCode: string, rarcCode: string): Promise<CarcRarcLink | undefined> {
    const [result] = await db.select().from(carcRarcLink)
      .where(and(eq(carcRarcLink.carcCode, carcCode), eq(carcRarcLink.rarcCode, rarcCode)));
    return result;
  }

  async createCarcRarcLink(data: InsertCarcRarcLink): Promise<CarcRarcLink> {
    const [result] = await db.insert(carcRarcLink).values(data).returning();
    return result;
  }

  async deleteCarcRarcLink(carcCode: string, rarcCode: string): Promise<boolean> {
    const result = await db.delete(carcRarcLink)
      .where(and(eq(carcRarcLink.carcCode, carcCode), eq(carcRarcLink.rarcCode, rarcCode)));
    return (result.rowCount ?? 0) > 0;
  }

  async getLinksByCarc(carcCode: string): Promise<CarcRarcLink[]> {
    return await db.select().from(carcRarcLink).where(eq(carcRarcLink.carcCode, carcCode));
  }

  async getLinksByRarc(rarcCode: string): Promise<CarcRarcLink[]> {
    return await db.select().from(carcRarcLink).where(eq(carcRarcLink.rarcCode, rarcCode));
  }

  async updateCarcRarcLink(carcCode: string, rarcCode: string, data: Partial<InsertCarcRarcLink>): Promise<CarcRarcLink | undefined> {
    const [result] = await db.update(carcRarcLink)
      .set({ ...data, updatedDate: new Date() })
      .where(and(eq(carcRarcLink.carcCode, carcCode), eq(carcRarcLink.rarcCode, rarcCode)))
      .returning();
    return result;
  }

  async getCarcRarcLinksWithActions(): Promise<Array<CarcRarcLink & { actions: CarcRarcAction[]; carcDescription?: string; rarcDescription?: string }>> {
    const links = await db.select().from(carcRarcLink).orderBy(asc(carcRarcLink.carcCode), asc(carcRarcLink.rarcCode));
    const allActions = await db.select().from(carcRarcAction).where(eq(carcRarcAction.isActive, true)).orderBy(asc(carcRarcAction.actionOrder));
    const allCarcs = await db.select().from(carc);
    const allRarcs = await db.select().from(rarc);

    const carcMap = new Map(allCarcs.map(c => [c.carcCode, c.description]));
    const rarcMap = new Map(allRarcs.map(r => [r.rarcCode, r.description]));

    return links.map(link => ({
      ...link,
      actions: allActions.filter(a => a.carcCode === link.carcCode && a.rarcCode === link.rarcCode),
      carcDescription: carcMap.get(link.carcCode),
      rarcDescription: rarcMap.get(link.rarcCode),
    }));
  }

  // CARC-RARC Action operations
  async getActionsByCarcRarc(carcCode: string, rarcCode: string): Promise<CarcRarcAction[]> {
    return await db.select().from(carcRarcAction)
      .where(and(
        eq(carcRarcAction.carcCode, carcCode),
        eq(carcRarcAction.rarcCode, rarcCode),
        eq(carcRarcAction.isActive, true)
      ))
      .orderBy(asc(carcRarcAction.actionOrder));
  }

  async createAction(data: InsertCarcRarcAction): Promise<CarcRarcAction> {
    const [result] = await db.insert(carcRarcAction).values(data).returning();
    return result;
  }

  async updateAction(id: number, data: Partial<InsertCarcRarcAction>): Promise<CarcRarcAction | undefined> {
    const [result] = await db.update(carcRarcAction).set(data).where(eq(carcRarcAction.id, id)).returning();
    return result;
  }

  async deleteAction(id: number): Promise<boolean> {
    const result = await db.delete(carcRarcAction).where(eq(carcRarcAction.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  // LLM Cache operations
  async getLlmCache(carcCode: string, rarcCode: string): Promise<CarcRarcLlmCache[]> {
    return await db.select().from(carcRarcLlmCache)
      .where(and(eq(carcRarcLlmCache.carcCode, carcCode), eq(carcRarcLlmCache.rarcCode, rarcCode)))
      .orderBy(desc(carcRarcLlmCache.isPreferred), desc(carcRarcLlmCache.usageCount));
  }

  async createLlmCache(data: InsertCarcRarcLlmCache): Promise<CarcRarcLlmCache> {
    const [result] = await db.insert(carcRarcLlmCache).values(data).returning();
    return result;
  }

  async updateLlmCacheUsage(id: number): Promise<CarcRarcLlmCache | undefined> {
    const [result] = await db.update(carcRarcLlmCache)
      .set({
        usageCount: sql`${carcRarcLlmCache.usageCount} + 1`,
        lastUsedDate: new Date()
      })
      .where(eq(carcRarcLlmCache.id, id))
      .returning();
    return result;
  }

  async setLlmCachePreferred(id: number, isPreferred: boolean): Promise<CarcRarcLlmCache | undefined> {
    const [result] = await db.update(carcRarcLlmCache)
      .set({ isPreferred })
      .where(eq(carcRarcLlmCache.id, id))
      .returning();
    return result;
  }

  // Group Rule operations
  async getAllGroupRules(): Promise<CarcGroupRule[]> {
    return await db.select().from(carcGroupRule).orderBy(asc(carcGroupRule.groupCode), asc(carcGroupRule.carcCode));
  }

  async getGroupRuleByCarc(carcCode: string): Promise<CarcGroupRule[]> {
    return await db.select().from(carcGroupRule).where(eq(carcGroupRule.carcCode, carcCode));
  }

  async createGroupRule(data: InsertCarcGroupRule): Promise<CarcGroupRule> {
    const [result] = await db.insert(carcGroupRule).values(data).returning();
    return result;
  }

  async updateGroupRule(id: number, data: Partial<InsertCarcGroupRule>): Promise<CarcGroupRule | undefined> {
    const [result] = await db.update(carcGroupRule).set(data).where(eq(carcGroupRule.id, id)).returning();
    return result;
  }

  async deleteGroupRule(id: number): Promise<boolean> {
    const result = await db.delete(carcGroupRule).where(eq(carcGroupRule.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  // Denial LLM History operations
  async getDenialHistory(chargeId: number): Promise<DenialLlmHistory[]> {
    return await db.select().from(denialLlmHistory)
      .where(eq(denialLlmHistory.chargeId, chargeId))
      .orderBy(desc(denialLlmHistory.processedDate));
  }

  async createDenialHistory(data: InsertDenialLlmHistory): Promise<DenialLlmHistory> {
    const [result] = await db.insert(denialLlmHistory).values(data).returning();
    return result;
  }

  // Combined action lookup (static + LLM)
  async getDenialActions(carcCode: string, rarcCode: string): Promise<{
    staticActions: CarcRarcAction[];
    llmCache: CarcRarcLlmCache | null;
    carcInfo: Carc | null;
    rarcInfo: Rarc | null;
    groupRule: CarcGroupRule | null;
  }> {
    const [staticActions, llmCacheResults, carcInfo, rarcInfo, groupRules] = await Promise.all([
      this.getActionsByCarcRarc(carcCode, rarcCode),
      this.getLlmCache(carcCode, rarcCode),
      this.getCarcByCode(carcCode),
      this.getRarcByCode(rarcCode),
      this.getGroupRuleByCarc(carcCode),
    ]);

    return {
      staticActions,
      llmCache: llmCacheResults[0] || null,
      carcInfo: carcInfo || null,
      rarcInfo: rarcInfo || null,
      groupRule: groupRules[0] || null,
    };
  }

  // Denials summary
  async getDenialsSummary(filters?: DenialFilters): Promise<DenialsSummary> {
    // Build base conditions for denials
    const conditions: any[] = [eq(chargesReportData.denial, "Yes")];

    if (filters?.fromDate) {
      conditions.push(sql`${chargesReportData.dosDate} >= ${filters.fromDate}`);
    }
    if (filters?.toDate) {
      conditions.push(sql`${chargesReportData.dosDate} <= ${filters.toDate}`);
    }
    if (filters?.payer) {
      conditions.push(eq(chargesReportData.insuranceCompanyName, filters.payer));
    }
    if (filters?.status) {
      conditions.push(eq(chargesReportData.claimStatus, filters.status));
    }
    if (filters?.carcCode) {
      conditions.push(or(
        like(chargesReportData.reasonCode1, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode2, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode3, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode4, `%${filters.carcCode}%`)
      ));
    }
    if (filters?.rarcCode) {
      conditions.push(or(
        like(chargesReportData.remarkCode1, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode2, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode3, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode4, `%${filters.rarcCode}%`)
      ));
    }

    // Get all denials with conditions
    const denials = await db.select().from(chargesReportData).where(and(...conditions));

    // Get all charges for denial rate calculation
    const allCharges = await db.select().from(chargesReportData);

    // Calculate summary stats
    const actualDenials = denials.filter(d => !d.reasonCode1?.startsWith('CO-45') || filters?.showContractualAdjustments);
    const patientResp = denials.filter(d => d.reasonCode1?.startsWith('PR') || d.dueBy === 'Patient');

    const actualDenialAmount = actualDenials.reduce((sum, d) => sum + parseFloat(d.denialAmount?.toString() || '0'), 0);
    const patientRespAmount = patientResp.reduce((sum, d) => sum + parseFloat(d.denialAmount?.toString() || '0'), 0);

    // Calculate denial rate
    const denialRate = allCharges.length > 0 ? (denials.length / allCharges.length) * 100 : 0;

    // Calculate average resolution days (using aging for now)
    const daysSum = denials.reduce((sum, d) => {
      const aging = d.aging || '0-30';
      const match = aging.match(/(\d+)/);
      return sum + (match ? parseInt(match[1]) : 0);
    }, 0);
    const avgResolutionDays = denials.length > 0 ? Math.round(daysSum / denials.length) : 0;

    // Find top denial reason
    const reasonCounts: Record<string, { code: string; description: string; count: number }> = {};
    denials.forEach(d => {
      if (d.reasonCode1) {
        const code = d.reasonCode1;
        if (!reasonCounts[code]) {
          reasonCounts[code] = { code, description: d.reasonCodeDescription || code, count: 0 };
        }
        reasonCounts[code].count++;
      }
    });
    const topReason = Object.values(reasonCounts).sort((a, b) => b.count - a.count)[0] || null;

    // Count pending review
    const pendingReview = denials.filter(d => d.reviewNeeded === true).length;

    return {
      actualDenials: { count: actualDenials.length, amount: actualDenialAmount },
      patientResponsibility: { count: patientResp.length, amount: patientRespAmount },
      denialRate: Math.round(denialRate * 100) / 100,
      avgResolutionDays,
      topDenialReason: topReason,
      pendingReview,
    };
  }

  // Search denials with pagination
  async searchDenials(filters: DenialFilters & { page?: number; pageSize?: number }): Promise<{
    data: ChargeReportData[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    const page = filters.page || 1;
    const pageSize = filters.pageSize || 20;
    const offset = (page - 1) * pageSize;

    // Build conditions
    const conditions: any[] = [eq(chargesReportData.denial, "Yes")];

    if (filters.search) {
      conditions.push(or(
        like(chargesReportData.patientName, `%${filters.search}%`),
        like(chargesReportData.insuranceCompanyName, `%${filters.search}%`),
        sql`CAST(${chargesReportData.claimId} AS TEXT) LIKE ${'%' + filters.search + '%'}`,
        like(chargesReportData.reasonCode1, `%${filters.search}%`),
        like(chargesReportData.remarkCode1, `%${filters.search}%`)
      ));
    }
    if (filters.fromDate) {
      conditions.push(sql`${chargesReportData.dosDate} >= ${filters.fromDate}`);
    }
    if (filters.toDate) {
      conditions.push(sql`${chargesReportData.dosDate} <= ${filters.toDate}`);
    }
    if (filters.payer) {
      conditions.push(eq(chargesReportData.insuranceCompanyName, filters.payer));
    }
    if (filters.status) {
      conditions.push(eq(chargesReportData.claimStatus, filters.status));
    }
    if (filters.carcCode) {
      conditions.push(or(
        like(chargesReportData.reasonCode1, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode2, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode3, `%${filters.carcCode}%`),
        like(chargesReportData.reasonCode4, `%${filters.carcCode}%`)
      ));
    }
    if (filters.rarcCode) {
      conditions.push(or(
        like(chargesReportData.remarkCode1, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode2, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode3, `%${filters.rarcCode}%`),
        like(chargesReportData.remarkCode4, `%${filters.rarcCode}%`)
      ));
    }

    // Filter out CO-45 if not showing contractual adjustments
    if (!filters.showContractualAdjustments) {
      conditions.push(
        or(
          isNull(chargesReportData.reasonCode1),
          notLike(chargesReportData.reasonCode1, 'CO-45%')
        )
      );
    }

    // Get total count
    const countResult = await db.select({ count: sql<number>`count(*)` })
      .from(chargesReportData)
      .where(and(...conditions));
    const total = Number(countResult[0]?.count || 0);

    // Get paginated data
    const data = await db.select()
      .from(chargesReportData)
      .where(and(...conditions))
      .orderBy(desc(chargesReportData.denialAmount))
      .limit(pageSize)
      .offset(offset);

    return { data, total, page, pageSize };
  }

  // LLM Settings operations
  async getLlmSettings(): Promise<LlmSettings | undefined> {
    const [settings] = await db.select().from(llmSettings).where(eq(llmSettings.isActive, true)).limit(1);
    return settings;
  }

  async updateLlmSettings(data: Partial<InsertLlmSettings>): Promise<LlmSettings> {
    const existing = await this.getLlmSettings();

    if (existing) {
      const [updated] = await db.update(llmSettings)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(llmSettings.id, existing.id))
        .returning();
      return updated;
    } else {
      const [created] = await db.insert(llmSettings)
        .values({ ...data, isActive: true })
        .returning();
      return created;
    }
  }

  // Denial Rule operations
  async getAllDenialRules(): Promise<DenialRule[]> {
    return await db.select().from(denialRule).orderBy(asc(denialRule.carcCode), asc(denialRule.rarcCode));
  }

  async getDenialRuleById(id: number): Promise<DenialRule | undefined> {
    const [result] = await db.select().from(denialRule).where(eq(denialRule.id, id));
    return result;
  }

  async getDenialRuleByCarc(carcCode: string): Promise<DenialRule[]> {
    return await db.select().from(denialRule).where(eq(denialRule.carcCode, carcCode));
  }

  async getDenialRuleByCarcRarc(carcCode: string, rarcCode: string): Promise<DenialRule | undefined> {
    const [result] = await db.select().from(denialRule)
      .where(and(
        eq(denialRule.carcCode, carcCode),
        eq(denialRule.rarcCode, rarcCode)
      ));
    return result;
  }

  async createDenialRule(data: InsertDenialRule): Promise<DenialRule> {
    const [result] = await db.insert(denialRule).values(data).returning();
    return result;
  }

  async updateDenialRule(id: number, data: Partial<InsertDenialRule>): Promise<DenialRule | undefined> {
    const [result] = await db.update(denialRule)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(denialRule.id, id))
      .returning();
    return result;
  }

  async deleteDenialRule(id: number): Promise<boolean> {
    const result = await db.delete(denialRule).where(eq(denialRule.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async checkIsDenial(carcCode: string, rarcCode?: string): Promise<boolean> {
    // Check for specific CARC+RARC combination first
    if (rarcCode) {
      const specificRule = await db.select().from(denialRule)
        .where(and(
          eq(denialRule.carcCode, carcCode),
          eq(denialRule.rarcCode, rarcCode),
          eq(denialRule.isActive, true)
        ))
        .limit(1);

      if (specificRule.length > 0) {
        return specificRule[0].isDenial;
      }
    }

    // Fall back to CARC-only rule (rarcCode is null)
    const carcOnlyRule = await db.select().from(denialRule)
      .where(and(
        eq(denialRule.carcCode, carcCode),
        isNull(denialRule.rarcCode),
        eq(denialRule.isActive, true)
      ))
      .limit(1);

    if (carcOnlyRule.length > 0) {
      return carcOnlyRule[0].isDenial;
    }

    // Default: assume it's a denial if no rule exists
    return true;
  }

  // AI Denial Assistant operations
  async getTopDenialReasons(limit: number = 5): Promise<Array<{ carcCode: string; description: string; count: number }>> {
    const results = await db
      .select({
        carcCode: chargesReportData.reasonCode1,
        count: sql<number>`count(*)::int`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.reasonCode1} IS NOT NULL`
      ))
      .groupBy(chargesReportData.reasonCode1)
      .orderBy(desc(sql`count(*)`))
      .limit(limit);

    // Get CARC descriptions
    const enrichedResults = await Promise.all(
      results.map(async (r) => {
        const carcInfo = r.carcCode ? await this.getCarcByCode(r.carcCode.replace(/^[A-Z]+-/, '')) : null;
        return {
          carcCode: r.carcCode || 'Unknown',
          description: carcInfo?.description || 'Unknown reason code',
          count: r.count
        };
      })
    );

    return enrichedResults;
  }

  async getRecoveryPotential(): Promise<{ highPriorityAmount: number; appealableAmount: number; totalDenials: number; totalAmount: number }> {
    const [result] = await db
      .select({
        totalDenials: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(eq(chargesReportData.denial, "Yes"));

    // High priority = aging >= 61 days or review needed
    const [highPriority] = await db
      .select({
        amount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        or(
          sql`${chargesReportData.aging} IN ('61-90', '91-120', '120+')`,
          eq(chargesReportData.reviewNeeded, true)
        )
      ));

    // Appealable = all denials that have reason codes (can potentially be appealed)
    const [appealable] = await db
      .select({
        amount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.reasonCode1} IS NOT NULL`
      ));

    return {
      highPriorityAmount: Number(highPriority?.amount || 0),
      appealableAmount: Number(appealable?.amount || 0),
      totalDenials: result?.totalDenials || 0,
      totalAmount: Number(result?.totalAmount || 0)
    };
  }

  async getDenialSamples(limit: number = 10): Promise<Array<{ cptCode: string; carcCode: string; rarcCode: string; payer: string; amount: string; aging: string }>> {
    const samples = await db
      .select({
        cptCode: chargesReportData.cptCode,
        carcCode: chargesReportData.reasonCode1,
        rarcCode: chargesReportData.remarkCode1,
        payer: chargesReportData.insuranceCompanyName,
        amount: chargesReportData.denialAmount,
        aging: chargesReportData.aging
      })
      .from(chargesReportData)
      .where(eq(chargesReportData.denial, "Yes"))
      .orderBy(desc(chargesReportData.chargePostDate))
      .limit(limit);

    return samples.map(s => ({
      cptCode: s.cptCode || 'Unknown',
      carcCode: s.carcCode || 'None',
      rarcCode: s.rarcCode || 'None',
      payer: s.payer || 'Unknown',
      amount: s.amount || '0',
      aging: s.aging || 'Unknown'
    }));
  }

  // =============================================
  // Enhanced AI Analytics Methods
  // =============================================
  // These methods provide aggregated denial analytics for the AI Denial Assistant.
  // IMPORTANT: All methods exclude Protected Health Information (PHI):
  // - No patient names, DOB, SSN, addresses, or phone numbers
  // - Only operational/financial metrics are included
  // =============================================

  /**
   * Get denials grouped by performing provider
   * Returns top providers by denial count with total amounts
   * @param limit Maximum number of results (default: 10)
   */
  async getDenialsByProvider(limit: number = 10): Promise<Array<{ providerName: string; providerId: number | null; denialCount: number; totalAmount: number }>> {
    const results = await db
      .select({
        providerName: chargesReportData.performingProviderName,
        providerId: chargesReportData.performingProviderId,
        denialCount: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.performingProviderName} IS NOT NULL`
      ))
      .groupBy(chargesReportData.performingProviderName, chargesReportData.performingProviderId)
      .orderBy(desc(sql`count(*)`))
      .limit(limit);

    return results.map(r => ({
      providerName: r.providerName || 'Unknown',
      providerId: r.providerId,
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0)
    }));
  }

  /**
   * Get denials grouped by CPT procedure code
   * Returns top denied procedures ordered by total denial amount
   * @param limit Maximum number of results (default: 10)
   */
  async getDenialsByCptCode(limit: number = 10): Promise<Array<{ cptCode: string; description: string | null; denialCount: number; totalAmount: number }>> {
    const results = await db
      .select({
        cptCode: chargesReportData.cptCode,
        description: chargesReportData.description,
        denialCount: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.cptCode} IS NOT NULL`
      ))
      .groupBy(chargesReportData.cptCode, chargesReportData.description)
      .orderBy(desc(sql`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)`))
      .limit(limit);

    return results.map(r => ({
      cptCode: r.cptCode || 'Unknown',
      description: r.description,
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0)
    }));
  }

  /**
   * Get denials grouped by insurance payer/company
   * Includes denial rate calculation (denials / total claims)
   * @param limit Maximum number of results (default: 10)
   */
  async getDenialsByPayer(limit: number = 10): Promise<Array<{ payerName: string; denialCount: number; totalAmount: number; claimCount: number; denialRate: number }>> {
    const results = await db
      .select({
        payerName: chargesReportData.insuranceCompanyName,
        denialCount: sql<number>`count(CASE WHEN ${chargesReportData.denial} = 'Yes' THEN 1 END)::int`,
        totalAmount: sql<number>`COALESCE(sum(CASE WHEN ${chargesReportData.denial} = 'Yes' THEN CAST(${chargesReportData.denialAmount} AS numeric) ELSE 0 END), 0)::numeric`,
        claimCount: sql<number>`count(*)::int`
      })
      .from(chargesReportData)
      .where(sql`${chargesReportData.insuranceCompanyName} IS NOT NULL`)
      .groupBy(chargesReportData.insuranceCompanyName)
      .orderBy(desc(sql`count(CASE WHEN ${chargesReportData.denial} = 'Yes' THEN 1 END)`))
      .limit(limit);

    return results.map(r => ({
      payerName: r.payerName || 'Unknown',
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0),
      claimCount: r.claimCount,
      denialRate: r.claimCount > 0 ? Math.round((r.denialCount / r.claimCount) * 10000) / 100 : 0
    }));
  }

  /**
   * Get denials grouped by performing facility
   * Returns top facilities by denial count with total amounts
   * @param limit Maximum number of results (default: 10)
   */
  async getDenialsByFacility(limit: number = 10): Promise<Array<{ facilityName: string; facilityId: number | null; denialCount: number; totalAmount: number }>> {
    const results = await db
      .select({
        facilityName: chargesReportData.performingFacilityName,
        facilityId: chargesReportData.performingFacilityId,
        denialCount: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.performingFacilityName} IS NOT NULL`
      ))
      .groupBy(chargesReportData.performingFacilityName, chargesReportData.performingFacilityId)
      .orderBy(desc(sql`count(*)`))
      .limit(limit);

    return results.map(r => ({
      facilityName: r.facilityName || 'Unknown',
      facilityId: r.facilityId,
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0)
    }));
  }

  /**
   * Get denials grouped by aging bucket (0-30, 31-60, 61-90, etc.)
   * Returns denial distribution across receivables aging categories
   */
  async getDenialsByAgingBucket(): Promise<Array<{ agingBucket: string; denialCount: number; totalAmount: number }>> {
    const results = await db
      .select({
        agingBucket: chargesReportData.aging,
        denialCount: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(eq(chargesReportData.denial, "Yes"))
      .groupBy(chargesReportData.aging)
      .orderBy(chargesReportData.aging);

    return results.map(r => ({
      agingBucket: r.agingBucket || 'Unknown',
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0)
    }));
  }

  /**
   * Get monthly denial trends over time
   * Shows denial patterns to identify seasonal trends or anomalies
   * @param months Number of months to look back (default: 6)
   */
  async getDenialTrends(months: number = 6): Promise<Array<{ month: string; denialCount: number; totalAmount: number; claimCount: number }>> {
    const results = await db
      .select({
        month: sql<string>`TO_CHAR(${chargesReportData.chargePostDate}, 'YYYY-MM')`,
        denialCount: sql<number>`count(CASE WHEN ${chargesReportData.denial} = 'Yes' THEN 1 END)::int`,
        totalAmount: sql<number>`COALESCE(sum(CASE WHEN ${chargesReportData.denial} = 'Yes' THEN CAST(${chargesReportData.denialAmount} AS numeric) ELSE 0 END), 0)::numeric`,
        claimCount: sql<number>`count(*)::int`
      })
      .from(chargesReportData)
      .where(sql`${chargesReportData.chargePostDate} >= CURRENT_DATE - INTERVAL '${sql.raw(months.toString())} months'`)
      .groupBy(sql`TO_CHAR(${chargesReportData.chargePostDate}, 'YYYY-MM')`)
      .orderBy(sql`TO_CHAR(${chargesReportData.chargePostDate}, 'YYYY-MM')`);

    return results.map(r => ({
      month: r.month || 'Unknown',
      denialCount: r.denialCount,
      totalAmount: Number(r.totalAmount || 0),
      claimCount: r.claimCount
    }));
  }

  /**
   * Get denials grouped by RARC (Remittance Advice Remark Code)
   * Enriches results with RARC descriptions from master table
   * @param limit Maximum number of results (default: 10)
   */
  async getDenialsByRarcCode(limit: number = 10): Promise<Array<{ rarcCode: string; description: string; denialCount: number; totalAmount: number }>> {
    const results = await db
      .select({
        rarcCode: chargesReportData.remarkCode1,
        denialCount: sql<number>`count(*)::int`,
        totalAmount: sql<number>`COALESCE(sum(CAST(${chargesReportData.denialAmount} AS numeric)), 0)::numeric`
      })
      .from(chargesReportData)
      .where(and(
        eq(chargesReportData.denial, "Yes"),
        sql`${chargesReportData.remarkCode1} IS NOT NULL`
      ))
      .groupBy(chargesReportData.remarkCode1)
      .orderBy(desc(sql`count(*)`))
      .limit(limit);

    // Enrich with RARC descriptions
    const enrichedResults = await Promise.all(
      results.map(async (r) => {
        const rarcInfo = r.rarcCode ? await this.getRarcByCode(r.rarcCode.replace(/^[A-Z]+-/, '')) : null;
        return {
          rarcCode: r.rarcCode || 'Unknown',
          description: rarcInfo?.description || 'Unknown remark code',
          denialCount: r.denialCount,
          totalAmount: Number(r.totalAmount || 0)
        };
      })
    );

    return enrichedResults;
  }

  /**
   * Get comprehensive denial analytics for AI Assistant context
   * Aggregates all analytics methods into a single response
   * Used by the denial-chat endpoint to provide LLM with data context
   * @returns Complete analytics object with all denial metrics (no PHI)
   */
  async getComprehensiveAnalytics(): Promise<DenialAnalytics> {
    const [
      recoveryPotential,
      byProvider,
      byCptCode,
      byPayer,
      byFacility,
      byAgingBucket,
      byRarcCode,
      byCarcCode,
      trends
    ] = await Promise.all([
      this.getRecoveryPotential(),
      this.getDenialsByProvider(10),
      this.getDenialsByCptCode(10),
      this.getDenialsByPayer(10),
      this.getDenialsByFacility(10),
      this.getDenialsByAgingBucket(),
      this.getDenialsByRarcCode(10),
      this.getTopDenialReasons(10),
      this.getDenialTrends(6)
    ]);

    return {
      summary: {
        totalDenials: recoveryPotential.totalDenials,
        totalAmount: recoveryPotential.totalAmount,
        avgDenialAmount: recoveryPotential.totalDenials > 0
          ? Math.round((recoveryPotential.totalAmount / recoveryPotential.totalDenials) * 100) / 100
          : 0,
        highPriorityAmount: recoveryPotential.highPriorityAmount,
        appealableAmount: recoveryPotential.appealableAmount
      },
      byProvider,
      byCptCode,
      byPayer,
      byFacility,
      byAgingBucket,
      byRarcCode,
      byCarcCode,
      trends
    };
  }

  // =============================================
  // API Key Operations
  // =============================================

  private generateApiKeyPrefix(): string {
    return crypto.randomBytes(6).toString('hex');
  }

  private generateApiKeySecret(): string {
    return crypto.randomBytes(32).toString('hex');
  }

  async createApiKey(data: {
    name: string;
    description?: string;
    scope: ApiKeyScope;
    userId: string;
    createdBy: string;
    expiresAt?: Date
  }): Promise<{ key: ApiKey; rawKey: string }> {
    const prefix = this.generateApiKeyPrefix();
    const secret = this.generateApiKeySecret();
    const rawKey = `dk_live_${prefix}_${secret}`;

    const hashedKey = await bcrypt.hash(secret, 12);

    const [key] = await db.insert(apiKeys).values({
      name: data.name,
      description: data.description,
      prefix,
      hashedKey,
      scope: data.scope,
      userId: data.userId,
      createdBy: data.createdBy,
      expiresAt: data.expiresAt,
      status: 'active',
    }).returning();

    return { key, rawKey };
  }

  async getApiKeyByPrefix(prefix: string): Promise<ApiKey | undefined> {
    const [key] = await db.select().from(apiKeys).where(eq(apiKeys.prefix, prefix));
    return key;
  }

  async getApiKeyById(id: string): Promise<ApiKey | undefined> {
    const [key] = await db.select().from(apiKeys).where(eq(apiKeys.id, id));
    return key;
  }

  async getAllApiKeys(): Promise<ApiKey[]> {
    return await db.select().from(apiKeys).orderBy(desc(apiKeys.createdAt));
  }

  async getApiKeysByUser(userId: string): Promise<ApiKey[]> {
    return await db.select().from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt));
  }

  async updateApiKeyUsage(id: string): Promise<ApiKey | undefined> {
    const [key] = await db.update(apiKeys)
      .set({
        lastUsedAt: new Date(),
        usageCount: sql`${apiKeys.usageCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(apiKeys.id, id))
      .returning();
    return key;
  }

  async revokeApiKey(id: string): Promise<ApiKey | undefined> {
    const [key] = await db.update(apiKeys)
      .set({
        status: 'revoked',
        rotationGraceUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(apiKeys.id, id))
      .returning();
    return key;
  }

  async rotateApiKey(id: string, gracePeriodDays: number = 7): Promise<{ newKey: ApiKey; rawKey: string; oldKey: ApiKey } | undefined> {
    const existingKey = await this.getApiKeyById(id);
    if (!existingKey || existingKey.status !== 'active') {
      return undefined;
    }

    const graceUntil = new Date();
    graceUntil.setDate(graceUntil.getDate() + gracePeriodDays);

    const [oldKey] = await db.update(apiKeys)
      .set({
        rotationGraceUntil: graceUntil,
        updatedAt: new Date(),
      })
      .where(eq(apiKeys.id, id))
      .returning();

    const { key: newKey, rawKey } = await this.createApiKey({
      name: existingKey.name,
      description: existingKey.description || undefined,
      scope: existingKey.scope as ApiKeyScope,
      userId: existingKey.userId,
      createdBy: existingKey.createdBy,
      expiresAt: existingKey.expiresAt || undefined,
    });

    await db.update(apiKeys)
      .set({ rotatedFrom: existingKey.id })
      .where(eq(apiKeys.id, newKey.id));

    const [updatedNewKey] = await db.select().from(apiKeys).where(eq(apiKeys.id, newKey.id));

    return { newKey: updatedNewKey, rawKey, oldKey };
  }

  async deleteApiKey(id: string): Promise<boolean> {
    const result = await db.delete(apiKeys).where(eq(apiKeys.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async validateApiKey(rawKey: string): Promise<{ valid: boolean; key?: ApiKey; error?: string }> {
    if (!rawKey.startsWith('dk_live_')) {
      return { valid: false, error: 'Invalid key format' };
    }

    const parts = rawKey.split('_');
    if (parts.length !== 4) {
      return { valid: false, error: 'Invalid key format' };
    }

    const prefix = parts[2];
    const secret = parts[3];

    const key = await this.getApiKeyByPrefix(prefix);
    if (!key) {
      return { valid: false, error: 'Key not found' };
    }

    if (key.status === 'revoked') {
      return { valid: false, error: 'Key has been revoked' };
    }

    if (key.expiresAt && new Date() > key.expiresAt) {
      await db.update(apiKeys)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(eq(apiKeys.id, key.id));
      return { valid: false, error: 'Key has expired' };
    }

    if (key.status === 'expired') {
      return { valid: false, error: 'Key has expired' };
    }

    if (key.rotationGraceUntil && new Date() > key.rotationGraceUntil) {
      await db.update(apiKeys)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(eq(apiKeys.id, key.id));
      return { valid: false, error: 'Key rotation grace period has ended' };
    }

    const isValid = await bcrypt.compare(secret, key.hashedKey);
    if (!isValid) {
      return { valid: false, error: 'Invalid key' };
    }

    await this.updateApiKeyUsage(key.id);

    return { valid: true, key };
  }

  async expireOldRotatedKeys(): Promise<number> {
    const now = new Date();
    const result = await db.update(apiKeys)
      .set({ status: 'expired', updatedAt: now })
      .where(and(
        eq(apiKeys.status, 'active'),
        lt(apiKeys.rotationGraceUntil, now)
      ))
      .returning();
    return result.length;
  }
}

export const storage = new DatabaseStorage();
