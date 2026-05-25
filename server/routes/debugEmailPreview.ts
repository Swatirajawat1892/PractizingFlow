import { Router, type Request, type Response } from "express";
import { buildPasswordResetEmail, buildTemporaryPasswordEmail } from "../email";

type RequireAdmin = (req: Request, res: Response) => Promise<unknown>;

/**
 * Admin-only debug route (move-only from server/index.ts).
 * Mounted at the same position in the app as before.
 */
export function createDebugEmailPreviewRouter(requireAdmin: RequireAdmin): Router {
  const router = Router();

  // View email templates in the browser without sending.
  // Example:
  //   GET /api/debug/email/preview?kind=temporary&userName=testuser&password=Temp123!&loginUrl=http://localhost:4000/login
  //   GET /api/debug/email/preview?kind=reset&resetLink=http://localhost:4000/reset-password?token=abc
  router.get("/api/debug/email/preview", async (req, res) => {
    const admin = await requireAdmin(req, res);
    if (!admin) return;

    const kind = typeof req.query.kind === "string" ? req.query.kind : "temporary";
    const format = typeof req.query.format === "string" ? req.query.format : "html";

    if (kind === "reset") {
      const resetLink =
        (typeof req.query.resetLink === "string" && req.query.resetLink) ||
        "http://localhost:4000/reset-password?token=example";
      const userName = typeof req.query.userName === "string" ? req.query.userName : undefined;
      const built = buildPasswordResetEmail(resetLink, userName);

      if (format === "json") return res.json(built);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(built.html);
    }

    const previewUserName = typeof req.query.userName === "string" ? req.query.userName : "testuser";
    const password = typeof req.query.password === "string" ? req.query.password : "TempPassw0rd!234";
    const loginUrl =
      (typeof req.query.loginUrl === "string" && req.query.loginUrl) || "http://localhost:4000/login";

    const built = buildTemporaryPasswordEmail({
      userName: previewUserName,
      temporaryPassword: password,
      loginUrl,
    });

    if (format === "json") return res.json(built);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    return res.send(built.html);
  });

  return router;
}
