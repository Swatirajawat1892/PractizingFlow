/**
 * One-shot: Prisma -> SQL Server + simple query. Run: npx tsx script/smoke-db.ts
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
await prisma.$connect();
const rows = await prisma.$queryRaw<{ n: number }[]>`SELECT 1 AS n`;
console.log("Prisma OK:", rows);
await prisma.$disconnect();
