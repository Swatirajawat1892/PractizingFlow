import { Router } from "express";

/** Minimal router — Phase 2 modularization kickoff (move-only; handler unchanged). */
export const healthRouter = Router();

healthRouter.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});
