import "express-serve-static-core";

declare module "express-serve-static-core" {
  interface Request {
    /** Raw JSON body buffer (set by `express.json` verify hook for webhooks / diagnostics). */
    rawBody?: Buffer;
  }
}
