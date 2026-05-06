import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  app.use(express.static(distPath));

  // fall through to index.html if the file doesn't exist (GET/HEAD only; never send SPA HTML for /api)
  app.use("*", (req, res) => {
    const pathOnly = req.originalUrl.split("?")[0] ?? "";
    if (pathOnly.startsWith("/api")) {
      res.status(404).type("application/json").json({ message: "API route not found", path: req.originalUrl });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(404).type("text/plain").send(`${req.method} ${pathOnly} — not found`);
      return;
    }
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
