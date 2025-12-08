
import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { seedCarcRarc } from "./seed-carc-rarc";
import { seedDummyData } from "./seed-dummy";
import { storage } from "./storage";

async function seedAdmin() {
  try {
    const adminEmail = "admin";
    const existingAdmin = await storage.getUserByEmail(adminEmail);
    if (!existingAdmin) {
      console.log("Seeding default admin user...");
      const user = await storage.createUserWithPassword(adminEmail, "admin", "System", "Admin");
      // Update admin specific fields (since default creation sets isApproved=false)
      await storage.updateUser(user.id, {
        isApproved: true,
        mustChangePassword: true,
        role: "Admin"
      });
      console.log("Default admin user created: admin/admin");
    }
  } catch (error) {
    console.error("Failed to seed admin user:", error);
  }
}

const app = express();

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

app.use(express.urlencoded({ extended: false }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  await seedAdmin();
  const httpServer = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  // Seed data if in memory mode (PGlite)
  if (!process.env.DATABASE_URL) {
    console.log("Memory DB detected. Seeding initial data...");
    try {
      await seedCarcRarc();
      await seedDummyData();
    } catch (e) {
      console.error("Seeding failed:", e);
    }
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  const port = parseInt(process.env.PORT || "5000", 10);
  httpServer.listen(
    {
      port,
      host: "0.0.0.0",
      // reusePort: true, 
    },
    () => {
      log(`serving on port ${port}`);
    },
  );
})();
