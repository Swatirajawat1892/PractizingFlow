// Referenced from blueprint:javascript_log_in_with_replit and blueprint:javascript_database
import {
  users,
  chargesReportData,
  type User,
  type UpsertUser,
  type ChargeReportData,
  type InsertChargeReportData,
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, or, like, sql } from "drizzle-orm";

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
}

export const storage = new DatabaseStorage();
