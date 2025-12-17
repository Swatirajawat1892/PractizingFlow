import "dotenv/config";
import sql from "mssql";

// Use SQL Server authentication (login + password) instead of Windows/NTLM.
// We connect directly via host + port (1433 by default), so we do NOT rely on
// the SQLEXPRESS instance name or SQL Browser.
const config: sql.config = {
    user: process.env.DB_USER || "",
    password: process.env.DB_PASSWORD || "",
    server: process.env.DB_SERVER || "",
    database: process.env.DB_NAME || "",
    options: {
      encrypt: process.env.DB_ENCRYPT === "true",
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE === "true",
      instanceName: process.env.DB_INSTANCE_NAME || "",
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