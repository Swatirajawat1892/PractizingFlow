import "dotenv/config";
import { inspect } from "util";
// Windows Authentication only — requires mssql/msnodesqlv8 (trustedConnection).
import sql from "mssql/msnodesqlv8";

const server = (process.env.DB_SERVER || "").trim();
const database = (process.env.DB_NAME || "").trim();
const port = process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined;
const encrypt = process.env.DB_ENCRYPT === "true";
const trustCert = process.env.DB_TRUST_SERVER_CERTIFICATE === "true";
// Native Client 11 is often absent on newer installs; ODBC 18 matches typical sqlcmd / Prisma TLS behavior.
const odbcDriver =
  (process.env.DB_ODBC_DRIVER || "{ODBC Driver 18 for SQL Server}").trim();

if (!server || !database) {
  throw new Error(
    "[sqldb] Missing DB_SERVER or DB_NAME in .env. Example: DB_SERVER=DESKTOP-K8BS4DU DB_NAME=PI_SER_Clinic"
  );
}

// Explicit ODBC-style connection string for msnodesqlv8 (avoids internal build quirks).
const connectionString =
  `Driver=${odbcDriver};Server=${server}${port != null ? `,${port}` : ""};Database=${database};Trusted_Connection=yes;Encrypt=${encrypt ? "yes" : "no"}` +
  (trustCert ? ";TrustServerCertificate=yes" : "");

const config = {
  server,
  database,
  ...(port != null ? { port } : {}),
  connectionString,
  options: {
    trustedConnection: true,
    encrypt,
    trustServerCertificate: trustCert,
    ...(process.env.DB_INSTANCE_NAME ? { instanceName: process.env.DB_INSTANCE_NAME } : {}),
  },
  connectionTimeout: Number(process.env.DB_CONNECTION_TIMEOUT || "30000"),
} as sql.config & { connectionString: string };

function formatErr(err: unknown): string {
  if (err == null) return "null";
  if (typeof err === "string") return err;
  const e = err as Record<string, unknown>;
  const msg = e?.message ?? e?.msg;
  if (typeof msg === "string" && msg !== "[object Object]") return msg;
  return inspect(err, { depth: 3, breakLength: 200 });
}

export const connectDB = async (): Promise<sql.ConnectionPool> => {
  try {
    const pool = await sql.connect(config);
    console.log("SQL Connected (Windows Authentication)");
    return pool;
  } catch (err: unknown) {
    const e = err as { message?: string; code?: string; originalError?: unknown };
    console.error("SQL ERROR:", formatErr(err));
    if (e?.originalError != null) console.error("SQL ERROR (original):", formatErr(e.originalError));
    if (e?.code != null) console.error("SQL ERROR code:", e.code);
    throw err;
  }
};
