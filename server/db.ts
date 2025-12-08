import { drizzle } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import * as schema from "@shared/schema";
import fs from "fs";
import path from "path";

const { Pool } = pg;

let db: any;
let pool: any;

if (!process.env.DATABASE_URL) {
  console.log("Using PGlite database (in-memory)");
  const client = new PGlite();
  // Execute migration
  const migrationPath = path.join(process.cwd(), "migrations", "0000_nasty_starbolt.sql");
  try {
    const migrationSql = fs.readFileSync(migrationPath, "utf-8");
    // Split by statement-breakpoint if needed, but client.exec handles multiple statements?
    // PGlite.exec() supports multiple statements.
    // However, the migration file uses `--> statement-breakpoint` separator which might not be valid SQL syntax if passed directly without split.
    // Drizzle Kit uses that marker.
    // Split by statement-breakpoint if needed
    const statements = migrationSql.split("--> statement-breakpoint");

    await client.waitReady;

    for (const statement of statements) {
      if (statement.trim()) {
        try {
          await client.exec(statement);
        } catch (e) {
          console.error("Migration statement failed:", e);
          console.error(statement);
        }
      }
    }
    console.log("Migration applied to PGlite");


  } catch (e) {
    console.error("Failed to read or apply migration:", e);
  }

  db = drizzlePglite(client, { schema });
} else {
  pool = new Pool({ connectionString: process.env.DATABASE_URL });
  db = drizzle(pool, { schema });
}

export { db, pool };
