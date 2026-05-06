import { PrismaClient } from "@prisma/client";

// Create a single shared PrismaClient instance for the whole backend.
// Connects to SQL Server using DATABASE_URL from .env (see prisma/schema.prisma datasource).
export const prisma = new PrismaClient();


