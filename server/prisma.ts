import { PrismaClient } from "@prisma/client";

// Create a single shared PrismaClient instance for the whole backend.
// This connects to the SQL Server database defined by DATABASE_URL in .env.
export const prisma = new PrismaClient();


