// Minimal shared schema types for the app.
// These are intentionally loose and mirror the SQL / Prisma models only
// to the extent that the frontend and server code need for type-checking.

// Generic record-like shape for charge rows from `ChargesReportData`.
// We use an index signature so new fields from the DB don't break the build.
export interface ChargeReportData {
  [key: string]: any;
}

// Basic user shape used by auth hooks and user management pages.
export interface User {
  [key: string]: any;
}

// API key + scopes used on the server side for API key auth.
export interface ApiKey {
  [key: string]: any;
}

export type ApiKeyScope = "read_only" | "read_write" | "admin";

// Denial rules and CARC/RARC reference data.
export interface DenialRule {
  [key: string]: any;
}

export interface Carc {
  [key: string]: any;
}

export interface Rarc {
  [key: string]: any;
}

export interface CarcRarcAction {
  [key: string]: any;
}

export interface CarcRarcLink {
  [key: string]: any;
}

export interface CarcGroupRule {
  [key: string]: any;
}

export interface CarcRarcLlmCache {
  [key: string]: any;
}


