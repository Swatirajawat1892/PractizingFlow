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
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, or, like, sql, asc } from "drizzle-orm";

export interface IStorage {
  // User operations - MANDATORY for Replit Auth
  getUser(id: string): Promise<User | undefined>;
  upsertUser(user: UpsertUser): Promise<User>;
  getAllUsers(): Promise<User[]>;
  updateUserRole(id: string, role: string): Promise<User | undefined>;
  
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
  deleteCarcRarcLink(carcCode: string, rarcCode: string): Promise<boolean>;
  getLinksByCarc(carcCode: string): Promise<CarcRarcLink[]>;
  getLinksByRarc(rarcCode: string): Promise<CarcRarcLink[]>;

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
}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async upsertUser(userData: UpsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(userData)
      .onConflictDoUpdate({
        target: users.id,
        set: {
          ...userData,
          updatedAt: new Date(),
        },
      })
      .returning();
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
}

export const storage = new DatabaseStorage();
