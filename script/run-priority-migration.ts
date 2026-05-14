import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();
async function main() {
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE dbo.SystemTicket ADD Priority NVARCHAR(20) NULL`);
    console.log("Column added");
  } catch (e: any) {
    if (e.message?.includes("Column names in each table must be unique")) {
      console.log("Column already exists, skipping ALTER");
    } else {
      throw e;
    }
  }
  await prisma.$executeRawUnsafe(`UPDATE dbo.SystemTicket SET Priority = 'Medium' WHERE Priority IS NULL`);
  console.log("All rows backfilled to Medium");
  await prisma.$disconnect();
}
main().catch(e => { console.error(e.message); process.exit(1); });
