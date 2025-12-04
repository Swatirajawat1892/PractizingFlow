// Referenced from blueprint:javascript_log_in_with_replit
import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { setupAuth, isAuthenticated } from "./replitAuth";

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth middleware
  await setupAuth(app);

  // Auth routes
  app.get('/api/auth/user', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const user = await storage.getUser(userId);
      res.json(user);
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // User management routes
  app.get('/api/users', isAuthenticated, async (req, res) => {
    try {
      const users = await storage.getAllUsers();
      res.json(users);
    } catch (error) {
      console.error("Error fetching users:", error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  app.patch('/api/users/:id/role', isAuthenticated, async (req, res) => {
    try {
      const { id } = req.params;
      const { role } = req.body;
      
      if (!role || !['Admin', 'Analyst', 'Viewer'].includes(role)) {
        return res.status(400).json({ message: "Invalid role" });
      }

      const user = await storage.updateUserRole(id, role);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      res.json(user);
    } catch (error) {
      console.error("Error updating user role:", error);
      res.status(500).json({ message: "Failed to update user role" });
    }
  });

  // Charges/Denials routes
  app.get('/api/charges', isAuthenticated, async (req, res) => {
    try {
      const charges = await storage.getAllCharges();
      res.json(charges);
    } catch (error) {
      console.error("Error fetching charges:", error);
      res.status(500).json({ message: "Failed to fetch charges" });
    }
  });

  app.get('/api/charges/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid charge ID" });
      }
      const charge = await storage.getChargeById(id);
      if (!charge) {
        return res.status(404).json({ message: "Charge not found" });
      }
      res.json(charge);
    } catch (error) {
      console.error("Error fetching charge:", error);
      res.status(500).json({ message: "Failed to fetch charge" });
    }
  });

  app.get('/api/denials', isAuthenticated, async (req, res) => {
    try {
      const denials = await storage.getDenials();
      res.json(denials);
    } catch (error) {
      console.error("Error fetching denials:", error);
      res.status(500).json({ message: "Failed to fetch denials" });
    }
  });

  app.get('/api/charges/search', isAuthenticated, async (req, res) => {
    try {
      const query = req.query.q as string;
      if (!query) {
        return res.status(400).json({ message: "Search query required" });
      }
      const results = await storage.searchCharges(query);
      res.json(results);
    } catch (error) {
      console.error("Error searching charges:", error);
      res.status(500).json({ message: "Failed to search charges" });
    }
  });

  app.post('/api/charges', isAuthenticated, async (req, res) => {
    try {
      const charge = await storage.createCharge(req.body);
      res.status(201).json(charge);
    } catch (error) {
      console.error("Error creating charge:", error);
      res.status(500).json({ message: "Failed to create charge" });
    }
  });

  app.patch('/api/charges/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid charge ID" });
      }
      
      const existingCharge = await storage.getChargeById(id);
      if (!existingCharge) {
        return res.status(404).json({ message: "Charge not found" });
      }

      // Convert date strings to Date objects for timestamp fields
      const updateData = { ...req.body };
      const timestampFields = ['chargeNoteDate', 'createdDate', 'writeOffRequestDate', 'writeOffRequestModifiedDate', 'createdAt'];
      for (const field of timestampFields) {
        if (updateData[field] && typeof updateData[field] === 'string') {
          updateData[field] = new Date(updateData[field]);
        }
      }

      const charge = await storage.updateCharge(id, updateData);
      if (!charge) {
        return res.status(500).json({ message: "Failed to update charge" });
      }
      
      res.json(charge);
    } catch (error) {
      console.error("Error updating charge:", error);
      res.status(500).json({ message: "Failed to update charge" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
