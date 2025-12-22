import "dotenv/config";
import sql from "mssql";

// Use SQL Server authentication (login + password) instead of Windows/NTLM.
// Prefer connecting via host + port. If you must use a named instance,
// set DB_INSTANCE_NAME and omit DB_PORT.
const config: sql.config = {
  user: process.env.DB_USER || "",
  password: process.env.DB_PASSWORD || "",
  server: process.env.DB_SERVER || "",
  database: process.env.DB_NAME || "",
  ...(process.env.DB_PORT ? { port: Number(process.env.DB_PORT) } : {}),
  options: {
    encrypt: process.env.DB_ENCRYPT === "true",
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE === "true",
    ...(process.env.DB_INSTANCE_NAME ? { instanceName: process.env.DB_INSTANCE_NAME } : {}),
  },
  connectionTimeout: Number(process.env.DB_CONNECTION_TIMEOUT || "30000"),
};

export const connectDB = async () => {
  try {
    const pool = await sql.connect(config);
    console.log("SQL Connected");
    console.log("<<<localhost is running on port 4000>>>");
    return pool;
  } catch (err: any) {
    console.log("SQL ERROR:", err);
    throw err;
  }
};