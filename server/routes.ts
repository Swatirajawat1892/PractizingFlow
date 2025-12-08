import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { setupAuth, isAuthenticated } from "./localAuth";
import { sessionOrApiKeyAuth, apiKeyAuth, type ApiKeyAuthRequest } from "./apiKeyAuth";
import { apiKeyScopes, type ApiKeyScope, loginSchema, forgotPasswordSchema, resetPasswordSchema, registerUserSchema } from "@shared/schema";
import { sendEmail, buildPasswordResetEmail } from "./email";

export async function registerRoutes(app: Express): Promise<Server> {
  // Auth middleware
  await setupAuth(app);

  // Auth routes
  app.get('/api/auth/user', isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const user = await storage.getUser(userId);
      res.json(user);
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  app.post('/api/auth/register', async (req, res) => {
    try {
      const result = registerUserSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: result.error.errors[0].message });
      }

      const { email, password, firstName, lastName } = result.data;

      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(409).json({ message: "Email already registered" });
      }

      const user = await storage.createUserWithPassword(email, password, firstName, lastName);
      res.status(201).json({ message: "Registration successful. Please wait for admin approval.", user: { id: user.id, email: user.email } });
    } catch (error) {
      console.error("Error registering user:", error);
      res.status(500).json({ message: "Failed to register user" });
    }
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    try {
      const result = forgotPasswordSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: result.error.errors[0].message });
      }

      const { email } = result.data;
      const tokenData = await storage.createPasswordResetToken(email);

      if (tokenData) {
        const user = await storage.getUserByEmail(email);
        const resetLink = `${req.protocol}://${req.get('host')}/reset-password?token=${tokenData.token}&email=${encodeURIComponent(email)}`;
        const userName = user?.firstName || undefined;

        const emailContent = buildPasswordResetEmail(resetLink, userName);
        await sendEmail({
          to: email,
          subject: "Reset Your DenialFlow Password",
          html: emailContent.html,
          text: emailContent.text,
        });
      }

      res.json({ message: "If an account exists with this email, you will receive a password reset link." });
    } catch (error) {
      console.error("Error processing forgot password:", error);
      res.status(500).json({ message: "Failed to process forgot password request" });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    try {
      const result = resetPasswordSchema.safeParse(req.body);
      if (!result.success) {
        return res.status(400).json({ message: result.error.errors[0].message });
      }

      const { token, email, password } = result.data;
      const success = await storage.resetPasswordWithToken(email, token, password);

      if (!success) {
        return res.status(400).json({ message: "Invalid or expired reset token" });
      }

      res.json({ message: "Password reset successful" });
    } catch (error) {
      console.error("Error resetting password:", error);
      res.status(500).json({ message: "Failed to reset password" });
    }
  });

  app.post('/api/auth/validate-reset-token', async (req, res) => {
    try {
      const { token, email } = req.body;
      if (!token || !email) {
        return res.status(400).json({ valid: false, message: "Token and email are required" });
      }

      const isValid = await storage.validatePasswordResetToken(email, token);
      res.json({ valid: isValid });
    } catch (error) {
      console.error("Error validating reset token:", error);
      res.status(500).json({ valid: false, message: "Failed to validate token" });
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

  app.post('/api/auth/change-password', isAuthenticated, async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body;
      if (!currentPassword || !newPassword) {
        return res.status(400).json({ message: "Current and new password are required" });
      }

      // Verify current password
      // Note: In a real app we'd use the same scrypt logic as login.
      // For now, let's assume storage has a method or we'll add one.
      // Actually, let's add the method to storage.ts first, then use it here.
      // I will stub it here assuming I add it.
      try {
        await storage.changePassword(req.user!.id, currentPassword, newPassword);
        res.json({ message: "Password updated successfully" });
      } catch (e: any) {
        return res.status(400).json({ message: e.message || "Failed to update password" });
      }
    } catch (error) {
      console.error("Error changing password:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  });


  // Get single user
  app.get('/api/users/:id', isAuthenticated, async (req, res) => {
    try {
      const { id } = req.params;
      const user = await storage.getUser(id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      res.json(user);
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // Create new user (admin only)
  app.post('/api/users', isAuthenticated, async (req: any, res) => {
    try {
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can create users" });
      }

      const { email, firstName, lastName, role, department, phone, notes } = req.body;

      if (!email) {
        return res.status(400).json({ message: "Email is required" });
      }

      // Check if email already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        return res.status(409).json({ message: "User with this email already exists" });
      }

      const user = await storage.createUser({
        email,
        firstName,
        lastName,
        role: role || 'Viewer',
        department,
        phone,
        notes,
        isActive: true,
        isLocked: false,
      });

      res.status(201).json(user);
    } catch (error) {
      console.error("Error creating user:", error);
      res.status(500).json({ message: "Failed to create user" });
    }
  });

  // Update user
  app.put('/api/users/:id', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      // Users can update their own profile, but only admins can update others
      if (id !== currentUserId && currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "You can only update your own profile" });
      }

      const { firstName, lastName, department, phone, notes, role } = req.body;

      const updateData: any = { firstName, lastName, department, phone, notes };

      // Only admins can change roles
      if (role && currentUser?.role === 'Admin') {
        if (!['Admin', 'Analyst', 'Viewer'].includes(role)) {
          return res.status(400).json({ message: "Invalid role" });
        }
        updateData.role = role;
      }

      const user = await storage.updateUser(id, updateData);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error updating user:", error);
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  // Delete user (admin only)
  app.delete('/api/users/:id', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can delete users" });
      }

      // Prevent deleting yourself
      if (id === currentUserId) {
        return res.status(400).json({ message: "Cannot delete your own account" });
      }

      await storage.deleteUser(id);
      res.json({ message: "User deleted successfully" });
    } catch (error) {
      console.error("Error deleting user:", error);
      res.status(500).json({ message: "Failed to delete user" });
    }
  });

  // Lock user (admin only)
  app.post('/api/users/:id/lock', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can lock users" });
      }

      // Prevent locking yourself
      if (id === currentUserId) {
        return res.status(400).json({ message: "Cannot lock your own account" });
      }

      const user = await storage.lockUser(id, currentUserId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error locking user:", error);
      res.status(500).json({ message: "Failed to lock user" });
    }
  });

  // Unlock user (admin only)
  app.post('/api/users/:id/unlock', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can unlock users" });
      }

      const user = await storage.unlockUser(id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error unlocking user:", error);
      res.status(500).json({ message: "Failed to unlock user" });
    }
  });

  // Reset user (admin only) - clears lock and login attempts
  app.post('/api/users/:id/reset', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can reset users" });
      }

      const user = await storage.resetUser(id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error resetting user:", error);
      res.status(500).json({ message: "Failed to reset user" });
    }
  });

  // Deactivate user (admin only) - soft delete
  app.post('/api/users/:id/deactivate', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can deactivate users" });
      }

      // Prevent deactivating yourself
      if (id === currentUserId) {
        return res.status(400).json({ message: "Cannot deactivate your own account" });
      }

      const user = await storage.deactivateUser(id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error deactivating user:", error);
      res.status(500).json({ message: "Failed to deactivate user" });
    }
  });

  // Activate user (admin only)
  app.post('/api/users/:id/activate', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can activate users" });
      }

      const user = await storage.activateUser(id);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error activating user:", error);
      res.status(500).json({ message: "Failed to activate user" });
    }
  });

  // Approve user (admin only)
  app.post('/api/users/:id/approve', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can approve users" });
      }

      const user = await storage.updateUser(id, { isApproved: true });
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      res.json(user);
    } catch (error) {
      console.error("Error approving user:", error);
      res.status(500).json({ message: "Failed to approve user" });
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

  // =============================================
  // CARC Master Routes
  // =============================================
  app.get('/api/carc', isAuthenticated, async (req, res) => {
    try {
      const carcs = await storage.getAllCarc();
      res.json(carcs);
    } catch (error) {
      console.error("Error fetching CARC codes:", error);
      res.status(500).json({ message: "Failed to fetch CARC codes" });
    }
  });

  app.get('/api/carc/:code', isAuthenticated, async (req, res) => {
    try {
      const carc = await storage.getCarcByCode(req.params.code);
      if (!carc) {
        return res.status(404).json({ message: "CARC code not found" });
      }
      res.json(carc);
    } catch (error) {
      console.error("Error fetching CARC code:", error);
      res.status(500).json({ message: "Failed to fetch CARC code" });
    }
  });

  app.post('/api/carc', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, description, isActive, sourceVersion } = req.body;
      if (!carcCode || !description) {
        return res.status(400).json({ message: "CARC code and description are required" });
      }
      const carc = await storage.createCarc({ carcCode, description, isActive, sourceVersion });
      res.status(201).json(carc);
    } catch (error) {
      console.error("Error creating CARC code:", error);
      res.status(500).json({ message: "Failed to create CARC code" });
    }
  });

  app.patch('/api/carc/:code', isAuthenticated, async (req, res) => {
    try {
      const carc = await storage.updateCarc(req.params.code, req.body);
      if (!carc) {
        return res.status(404).json({ message: "CARC code not found" });
      }
      res.json(carc);
    } catch (error) {
      console.error("Error updating CARC code:", error);
      res.status(500).json({ message: "Failed to update CARC code" });
    }
  });

  app.delete('/api/carc/:code', isAuthenticated, async (req, res) => {
    try {
      const deleted = await storage.deleteCarc(req.params.code);
      if (!deleted) {
        return res.status(404).json({ message: "CARC code not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting CARC code:", error);
      res.status(500).json({ message: "Failed to delete CARC code" });
    }
  });

  // =============================================
  // RARC Master Routes
  // =============================================
  app.get('/api/rarc', isAuthenticated, async (req, res) => {
    try {
      const rarcs = await storage.getAllRarc();
      res.json(rarcs);
    } catch (error) {
      console.error("Error fetching RARC codes:", error);
      res.status(500).json({ message: "Failed to fetch RARC codes" });
    }
  });

  app.get('/api/rarc/:code', isAuthenticated, async (req, res) => {
    try {
      const rarc = await storage.getRarcByCode(req.params.code);
      if (!rarc) {
        return res.status(404).json({ message: "RARC code not found" });
      }
      res.json(rarc);
    } catch (error) {
      console.error("Error fetching RARC code:", error);
      res.status(500).json({ message: "Failed to fetch RARC code" });
    }
  });

  app.post('/api/rarc', isAuthenticated, async (req, res) => {
    try {
      const { rarcCode, description, isActive, sourceVersion } = req.body;
      if (!rarcCode || !description) {
        return res.status(400).json({ message: "RARC code and description are required" });
      }
      const rarc = await storage.createRarc({ rarcCode, description, isActive, sourceVersion });
      res.status(201).json(rarc);
    } catch (error) {
      console.error("Error creating RARC code:", error);
      res.status(500).json({ message: "Failed to create RARC code" });
    }
  });

  app.patch('/api/rarc/:code', isAuthenticated, async (req, res) => {
    try {
      const rarc = await storage.updateRarc(req.params.code, req.body);
      if (!rarc) {
        return res.status(404).json({ message: "RARC code not found" });
      }
      res.json(rarc);
    } catch (error) {
      console.error("Error updating RARC code:", error);
      res.status(500).json({ message: "Failed to update RARC code" });
    }
  });

  app.delete('/api/rarc/:code', isAuthenticated, async (req, res) => {
    try {
      const deleted = await storage.deleteRarc(req.params.code);
      if (!deleted) {
        return res.status(404).json({ message: "RARC code not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting RARC code:", error);
      res.status(500).json({ message: "Failed to delete RARC code" });
    }
  });

  // =============================================
  // CARC-RARC Link Routes
  // =============================================

  // Get all links with their actions and descriptions (more specific route first)
  app.get('/api/carc-rarc-links/with-actions', isAuthenticated, async (req, res) => {
    try {
      const links = await storage.getCarcRarcLinksWithActions();
      res.json(links);
    } catch (error) {
      console.error("Error fetching CARC-RARC links with actions:", error);
      res.status(500).json({ message: "Failed to fetch CARC-RARC links with actions" });
    }
  });

  app.get('/api/carc-rarc-links', isAuthenticated, async (req, res) => {
    try {
      const links = await storage.getAllCarcRarcLinks();
      res.json(links);
    } catch (error) {
      console.error("Error fetching CARC-RARC links:", error);
      res.status(500).json({ message: "Failed to fetch CARC-RARC links" });
    }
  });

  app.post('/api/carc-rarc-links', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.body;
      if (!carcCode || !rarcCode) {
        return res.status(400).json({ message: "CARC code and RARC code are required" });
      }
      const link = await storage.createCarcRarcLink({ carcCode, rarcCode });
      res.status(201).json(link);
    } catch (error) {
      console.error("Error creating CARC-RARC link:", error);
      res.status(500).json({ message: "Failed to create CARC-RARC link" });
    }
  });

  app.delete('/api/carc-rarc-links/:carcCode/:rarcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.params;
      const deleted = await storage.deleteCarcRarcLink(carcCode, rarcCode);
      if (!deleted) {
        return res.status(404).json({ message: "CARC-RARC link not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting CARC-RARC link:", error);
      res.status(500).json({ message: "Failed to delete CARC-RARC link" });
    }
  });

  // Update link with denial classification and criteria
  app.patch('/api/carc-rarc-links/:carcCode/:rarcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.params;
      const { isDenial, requiresZeroPayment, category, notes } = req.body;
      const link = await storage.updateCarcRarcLink(carcCode, rarcCode, {
        isDenial,
        requiresZeroPayment,
        category,
        notes,
      });
      if (!link) {
        return res.status(404).json({ message: "CARC-RARC link not found" });
      }
      res.json(link);
    } catch (error) {
      console.error("Error updating CARC-RARC link:", error);
      res.status(500).json({ message: "Failed to update CARC-RARC link" });
    }
  });

  // =============================================
  // CARC-RARC Action Routes
  // =============================================
  app.get('/api/carc-rarc-actions/:carcCode/:rarcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.params;
      const actions = await storage.getActionsByCarcRarc(carcCode, rarcCode);
      res.json(actions);
    } catch (error) {
      console.error("Error fetching actions:", error);
      res.status(500).json({ message: "Failed to fetch actions" });
    }
  });

  app.post('/api/carc-rarc-actions', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode, actionOrder, actionText } = req.body;
      if (!carcCode || !rarcCode || !actionOrder || !actionText) {
        return res.status(400).json({ message: "All fields are required" });
      }
      const action = await storage.createAction({ carcCode, rarcCode, actionOrder, actionText });
      res.status(201).json(action);
    } catch (error) {
      console.error("Error creating action:", error);
      res.status(500).json({ message: "Failed to create action" });
    }
  });

  // Batch create actions (for AI-generated actions)
  app.post('/api/carc-rarc-actions/batch', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode, actions } = req.body;
      if (!carcCode || !rarcCode || !Array.isArray(actions) || actions.length === 0) {
        return res.status(400).json({ message: "CARC code, RARC code, and actions array are required" });
      }

      const createdActions = [];
      for (const action of actions) {
        const created = await storage.createAction({
          carcCode,
          rarcCode,
          actionOrder: action.actionOrder,
          actionText: action.actionText,
        });
        createdActions.push(created);
      }

      res.status(201).json(createdActions);
    } catch (error) {
      console.error("Error creating batch actions:", error);
      res.status(500).json({ message: "Failed to create batch actions" });
    }
  });

  app.patch('/api/carc-rarc-actions/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid action ID" });
      }
      const action = await storage.updateAction(id, req.body);
      if (!action) {
        return res.status(404).json({ message: "Action not found" });
      }
      res.json(action);
    } catch (error) {
      console.error("Error updating action:", error);
      res.status(500).json({ message: "Failed to update action" });
    }
  });

  app.delete('/api/carc-rarc-actions/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid action ID" });
      }
      const deleted = await storage.deleteAction(id);
      if (!deleted) {
        return res.status(404).json({ message: "Action not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting action:", error);
      res.status(500).json({ message: "Failed to delete action" });
    }
  });

  // =============================================
  // Denial Actions Lookup (Combined Static + LLM)
  // =============================================
  app.get('/api/denial-actions/:carcCode/:rarcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.params;
      const actions = await storage.getDenialActions(carcCode, rarcCode);

      // Update usage count if LLM cache exists
      if (actions.llmCache) {
        await storage.updateLlmCacheUsage(actions.llmCache.id);
      }

      res.json(actions);
    } catch (error) {
      console.error("Error fetching denial actions:", error);
      res.status(500).json({ message: "Failed to fetch denial actions" });
    }
  });

  // =============================================
  // LLM Cache Routes
  // =============================================
  app.get('/api/llm-cache/:carcCode/:rarcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode, rarcCode } = req.params;
      const cache = await storage.getLlmCache(carcCode, rarcCode);
      res.json(cache);
    } catch (error) {
      console.error("Error fetching LLM cache:", error);
      res.status(500).json({ message: "Failed to fetch LLM cache" });
    }
  });

  app.post('/api/llm-cache', isAuthenticated, async (req, res) => {
    try {
      const cache = await storage.createLlmCache(req.body);
      res.status(201).json(cache);
    } catch (error) {
      console.error("Error creating LLM cache:", error);
      res.status(500).json({ message: "Failed to create LLM cache" });
    }
  });

  app.patch('/api/llm-cache/:id/preferred', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid cache ID" });
      }
      const { isPreferred } = req.body;
      const cache = await storage.setLlmCachePreferred(id, isPreferred);
      if (!cache) {
        return res.status(404).json({ message: "LLM cache not found" });
      }
      res.json(cache);
    } catch (error) {
      console.error("Error updating LLM cache preference:", error);
      res.status(500).json({ message: "Failed to update LLM cache preference" });
    }
  });

  // =============================================
  // Group Rule Routes
  // =============================================
  app.get('/api/group-rules', isAuthenticated, async (req, res) => {
    try {
      const rules = await storage.getAllGroupRules();
      res.json(rules);
    } catch (error) {
      console.error("Error fetching group rules:", error);
      res.status(500).json({ message: "Failed to fetch group rules" });
    }
  });

  app.post('/api/group-rules', isAuthenticated, async (req, res) => {
    try {
      const rule = await storage.createGroupRule(req.body);
      res.status(201).json(rule);
    } catch (error) {
      console.error("Error creating group rule:", error);
      res.status(500).json({ message: "Failed to create group rule" });
    }
  });

  app.patch('/api/group-rules/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid rule ID" });
      }
      const rule = await storage.updateGroupRule(id, req.body);
      if (!rule) {
        return res.status(404).json({ message: "Group rule not found" });
      }
      res.json(rule);
    } catch (error) {
      console.error("Error updating group rule:", error);
      res.status(500).json({ message: "Failed to update group rule" });
    }
  });

  app.delete('/api/group-rules/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid rule ID" });
      }
      const deleted = await storage.deleteGroupRule(id);
      if (!deleted) {
        return res.status(404).json({ message: "Group rule not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting group rule:", error);
      res.status(500).json({ message: "Failed to delete group rule" });
    }
  });

  // =============================================
  // Denial Rules Routes
  // =============================================
  app.get('/api/denial-rules', isAuthenticated, async (req, res) => {
    try {
      const rules = await storage.getAllDenialRules();
      res.json(rules);
    } catch (error) {
      console.error("Error fetching denial rules:", error);
      res.status(500).json({ message: "Failed to fetch denial rules" });
    }
  });

  app.get('/api/denial-rules/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid rule ID" });
      }
      const rule = await storage.getDenialRuleById(id);
      if (!rule) {
        return res.status(404).json({ message: "Denial rule not found" });
      }
      res.json(rule);
    } catch (error) {
      console.error("Error fetching denial rule:", error);
      res.status(500).json({ message: "Failed to fetch denial rule" });
    }
  });

  app.post('/api/denial-rules', isAuthenticated, async (req, res) => {
    try {
      const rule = await storage.createDenialRule(req.body);
      res.status(201).json(rule);
    } catch (error) {
      console.error("Error creating denial rule:", error);
      res.status(500).json({ message: "Failed to create denial rule" });
    }
  });

  app.patch('/api/denial-rules/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid rule ID" });
      }
      const rule = await storage.updateDenialRule(id, req.body);
      if (!rule) {
        return res.status(404).json({ message: "Denial rule not found" });
      }
      res.json(rule);
    } catch (error) {
      console.error("Error updating denial rule:", error);
      res.status(500).json({ message: "Failed to update denial rule" });
    }
  });

  app.delete('/api/denial-rules/:id', isAuthenticated, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) {
        return res.status(400).json({ message: "Invalid rule ID" });
      }
      const deleted = await storage.deleteDenialRule(id);
      if (!deleted) {
        return res.status(404).json({ message: "Denial rule not found" });
      }
      res.json({ success: true });
    } catch (error) {
      console.error("Error deleting denial rule:", error);
      res.status(500).json({ message: "Failed to delete denial rule" });
    }
  });

  app.get('/api/denial-rules/check/:carcCode', isAuthenticated, async (req, res) => {
    try {
      const { carcCode } = req.params;
      const rarcCode = req.query.rarcCode as string | undefined;
      const isDenial = await storage.checkIsDenial(carcCode, rarcCode);
      res.json({ isDenial, carcCode, rarcCode });
    } catch (error) {
      console.error("Error checking denial status:", error);
      res.status(500).json({ message: "Failed to check denial status" });
    }
  });

  // =============================================
  // Denial LLM History Routes
  // =============================================
  app.get('/api/denial-history/:chargeId', isAuthenticated, async (req, res) => {
    try {
      const chargeId = parseInt(req.params.chargeId);
      if (isNaN(chargeId)) {
        return res.status(400).json({ message: "Invalid charge ID" });
      }
      const history = await storage.getDenialHistory(chargeId);
      res.json(history);
    } catch (error) {
      console.error("Error fetching denial history:", error);
      res.status(500).json({ message: "Failed to fetch denial history" });
    }
  });

  app.post('/api/denial-history', isAuthenticated, async (req, res) => {
    try {
      const history = await storage.createDenialHistory(req.body);
      res.status(201).json(history);
    } catch (error) {
      console.error("Error creating denial history:", error);
      res.status(500).json({ message: "Failed to create denial history" });
    }
  });

  // =============================================
  // Denials Workbench Routes (Summary & Search)
  // =============================================
  app.get('/api/denials/summary', isAuthenticated, async (req, res) => {
    try {
      const filters = {
        fromDate: req.query.fromDate as string,
        toDate: req.query.toDate as string,
        payer: req.query.payer as string,
        status: req.query.status as string,
        severity: req.query.severity as string,
        carcCode: req.query.carcCode as string,
        rarcCode: req.query.rarcCode as string,
        showContractualAdjustments: req.query.showContractualAdjustments === 'true',
        showPatientResponsibility: req.query.showPatientResponsibility === 'true',
      };
      const summary = await storage.getDenialsSummary(filters);
      res.json(summary);
    } catch (error) {
      console.error("Error fetching denials summary:", error);
      res.status(500).json({ message: "Failed to fetch denials summary" });
    }
  });

  app.get('/api/denials/search', isAuthenticated, async (req, res) => {
    try {
      const filters = {
        search: req.query.search as string,
        fromDate: req.query.fromDate as string,
        toDate: req.query.toDate as string,
        payer: req.query.payer as string,
        status: req.query.status as string,
        severity: req.query.severity as string,
        carcCode: req.query.carcCode as string,
        rarcCode: req.query.rarcCode as string,
        showContractualAdjustments: req.query.showContractualAdjustments === 'true',
        showPatientResponsibility: req.query.showPatientResponsibility === 'true',
        page: parseInt(req.query.page as string) || 1,
        pageSize: parseInt(req.query.pageSize as string) || 20,
      };
      const results = await storage.searchDenials(filters);
      res.json(results);
    } catch (error) {
      console.error("Error searching denials:", error);
      res.status(500).json({ message: "Failed to search denials" });
    }
  });

  // Get unique payers for filter dropdown
  app.get('/api/payers', isAuthenticated, async (req, res) => {
    try {
      const charges = await storage.getAllCharges();
      const payers = Array.from(new Set(charges.map(c => c.insuranceCompanyName).filter(Boolean))).sort();
      res.json(payers);
    } catch (error) {
      console.error("Error fetching payers:", error);
      res.status(500).json({ message: "Failed to fetch payers" });
    }
  });

  // =============================================
  // LLM Settings Routes
  // =============================================
  app.get('/api/settings/llm', isAuthenticated, async (req, res) => {
    try {
      const settings = await storage.getLlmSettings();
      // Check if API key exists in environment
      const apiKeyConfigured = !!process.env.LLM_API_KEY;
      res.json({
        settings: settings || null,
        apiKeyConfigured
      });
    } catch (error) {
      console.error("Error fetching LLM settings:", error);
      res.status(500).json({ message: "Failed to fetch LLM settings" });
    }
  });

  app.post('/api/settings/llm', isAuthenticated, async (req, res) => {
    try {
      const { provider, model, temperature, maxTokens, systemPrompt } = req.body;

      if (!provider || !model) {
        return res.status(400).json({ message: "Provider and model are required" });
      }

      const settings = await storage.updateLlmSettings({
        provider,
        model,
        temperature: temperature?.toString(),
        maxTokens,
        systemPrompt,
      });

      res.json(settings);
    } catch (error) {
      console.error("Error updating LLM settings:", error);
      res.status(500).json({ message: "Failed to update LLM settings" });
    }
  });

  // Generate AI recommendations for a denial using configured LLM
  app.post('/api/llm/generate-actions', isAuthenticated, async (req, res) => {
    try {
      const {
        carcCode,
        rarcCode,
        carcDescription,
        rarcDescription,
        // Additional clinical context (no PHI)
        cptCode,
        cptDescription,
        icdCodes,
        modifiers,
        placeOfService,
        chargeAmount,
        denialAmount,
        payerName,
        skipCache
      } = req.body;

      if (!carcCode) {
        return res.status(400).json({ message: "CARC code is required" });
      }

      const settings = await storage.getLlmSettings();
      const apiKey = process.env.LLM_API_KEY;

      if (!apiKey) {
        return res.status(400).json({
          message: "LLM API key not configured. Please add LLM_API_KEY to environment secrets."
        });
      }

      if (!settings) {
        return res.status(400).json({
          message: "LLM settings not configured. Please configure LLM settings first."
        });
      }

      // Check for existing cached response (unless skipCache is true)
      if (!skipCache) {
        const existingCache = await storage.getLlmCache(carcCode, rarcCode || 'none');
        if (existingCache.length > 0) {
          // Update usage count and return cached response
          await storage.updateLlmCacheUsage(existingCache[0].id);
          return res.json({
            response: existingCache[0].llmResponse,
            cached: true,
            model: existingCache[0].llmModel
          });
        }
      }

      // Build the prompt with enhanced clinical context
      const systemPrompt = settings.systemPrompt || `You are a medical billing specialist assistant helping healthcare organizations resolve claim denials. When given denial codes and clinical context, provide clear, actionable steps to resolve the denial. Focus on billing and coding strategies, documentation requirements, and appeal processes.`;

      // Build clinical context section (no PHI - only codes and billing info)
      let clinicalContext = '';
      if (cptCode || icdCodes?.length || modifiers?.length || placeOfService) {
        clinicalContext = `\n\nCLINICAL CONTEXT (for billing analysis only):`;
        if (cptCode) {
          clinicalContext += `\nCPT Code: ${cptCode}${cptDescription ? ` - ${cptDescription}` : ''}`;
        }
        if (icdCodes && icdCodes.length > 0) {
          clinicalContext += `\nDiagnosis Codes (ICD-10): ${icdCodes.filter(Boolean).join(', ')}`;
        }
        if (modifiers && modifiers.length > 0) {
          clinicalContext += `\nModifiers: ${modifiers.filter(Boolean).join(', ')}`;
        }
        if (placeOfService) {
          clinicalContext += `\nPlace of Service: ${placeOfService}`;
        }
      }

      let financialContext = '';
      if (chargeAmount || denialAmount || payerName) {
        financialContext = `\n\nFINANCIAL CONTEXT:`;
        if (payerName) financialContext += `\nPayer: ${payerName}`;
        if (chargeAmount) financialContext += `\nCharge Amount: $${chargeAmount}`;
        if (denialAmount) financialContext += `\nDenial Amount: $${denialAmount}`;
      }

      const userPrompt = `Please provide step-by-step action recommendations to resolve a claim denial with the following information:

DENIAL REASON CODES:
CARC Code: ${carcCode}${carcDescription ? ` - ${carcDescription}` : ''}
${rarcCode && rarcCode !== 'none' ? `RARC Code: ${rarcCode}${rarcDescription ? ` - ${rarcDescription}` : ''}` : 'No RARC code provided'}
${clinicalContext}${financialContext}

Please provide:
1. A brief explanation of what this denial means
2. Root cause analysis based on the codes and clinical context
3. 3-5 specific, actionable steps to resolve this denial
4. Required documentation for appeal (if applicable)
5. Coding corrections or modifier recommendations (if applicable)
6. Typical timeline for resolution

Format your response as clear, organized sections.`;

      const startTime = Date.now();
      let llmResponse: string;
      let tokenUsage: number | undefined;

      // Call the appropriate LLM API
      if (settings.provider === 'openai') {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: settings.model || 'gpt-4o-mini',
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt }
            ],
            temperature: parseFloat(settings.temperature?.toString() || '0.7'),
            max_tokens: settings.maxTokens || 1000
          })
        });

        if (!response.ok) {
          const error = await response.json();
          throw new Error(`OpenAI API error: ${error.error?.message || 'Unknown error'}`);
        }

        const data = await response.json();
        llmResponse = data.choices[0]?.message?.content || '';
        tokenUsage = data.usage?.total_tokens;

      } else if (settings.provider === 'anthropic') {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: settings.model || 'claude-3-haiku-20240307',
            max_tokens: settings.maxTokens || 1000,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }]
          })
        });

        if (!response.ok) {
          const errorData = await response.json();
          console.error('Anthropic API error response:', JSON.stringify(errorData));
          const errorMessage = errorData.error?.message || errorData.message || JSON.stringify(errorData);
          throw new Error(`Anthropic API error: ${errorMessage}`);
        }

        const data = await response.json();
        llmResponse = data.content[0]?.text || '';
        tokenUsage = data.usage?.input_tokens + data.usage?.output_tokens;

      } else if (settings.provider === 'google') {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${settings.model || 'gemini-1.5-flash'}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }]
              }],
              generationConfig: {
                temperature: parseFloat(settings.temperature?.toString() || '0.7'),
                maxOutputTokens: settings.maxTokens || 1000
              }
            })
          }
        );

        if (!response.ok) {
          const error = await response.json();
          throw new Error(`Google AI API error: ${error.error?.message || 'Unknown error'}`);
        }

        const data = await response.json();
        llmResponse = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

      } else {
        throw new Error(`Unknown LLM provider: ${settings.provider}`);
      }

      const responseTimeMs = Date.now() - startTime;

      // Cache the response
      await storage.createLlmCache({
        carcCode,
        rarcCode: rarcCode || 'none',
        llmModel: `${settings.provider}/${settings.model}`,
        llmResponse,
        tokenUsage,
        responseTimeMs,
        isPreferred: false
      });

      res.json({
        response: llmResponse,
        cached: false,
        model: `${settings.provider}/${settings.model}`,
        responseTimeMs
      });

    } catch (error: any) {
      console.error("Error generating LLM actions:", error);
      res.status(500).json({ message: error.message || "Failed to generate AI recommendations" });
    }
  });

  // Test LLM connection
  app.post('/api/settings/llm/test', isAuthenticated, async (req, res) => {
    try {
      const settings = await storage.getLlmSettings();
      const apiKey = process.env.LLM_API_KEY;

      if (!apiKey) {
        return res.status(400).json({
          success: false,
          message: "API key not configured. Please add LLM_API_KEY to your environment secrets."
        });
      }

      if (!settings) {
        return res.status(400).json({
          success: false,
          message: "LLM settings not configured. Please save your settings first."
        });
      }

      // Test connection based on provider
      const provider = settings.provider;
      let testResponse: { success: boolean; message: string };

      try {
        if (provider === 'openai') {
          const response = await fetch('https://api.openai.com/v1/models', {
            headers: { 'Authorization': `Bearer ${apiKey}` }
          });
          if (response.ok) {
            testResponse = { success: true, message: 'Successfully connected to OpenAI API' };
          } else {
            const error = await response.json();
            testResponse = { success: false, message: `OpenAI API error: ${error.error?.message || 'Unknown error'}` };
          }
        } else if (provider === 'anthropic') {
          const response = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
              'content-type': 'application/json'
            },
            body: JSON.stringify({
              model: settings.model || 'claude-3-haiku-20240307',
              max_tokens: 10,
              messages: [{ role: 'user', content: 'Hello' }]
            })
          });
          if (response.ok) {
            testResponse = { success: true, message: 'Successfully connected to Anthropic API' };
          } else {
            const errorData = await response.json();
            console.error('Anthropic test API error:', JSON.stringify(errorData));
            const errorMessage = errorData.error?.message || errorData.message || JSON.stringify(errorData);
            testResponse = { success: false, message: `Anthropic API error: ${errorMessage}` };
          }
        } else if (provider === 'google') {
          const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
          if (response.ok) {
            testResponse = { success: true, message: 'Successfully connected to Google AI API' };
          } else {
            const error = await response.json();
            testResponse = { success: false, message: `Google AI API error: ${error.error?.message || 'Unknown error'}` };
          }
        } else {
          testResponse = { success: false, message: `Unknown provider: ${provider}` };
        }
      } catch (fetchError: any) {
        testResponse = { success: false, message: `Connection error: ${fetchError.message}` };
      }

      res.json(testResponse);
    } catch (error) {
      console.error("Error testing LLM connection:", error);
      res.status(500).json({ success: false, message: "Failed to test LLM connection" });
    }
  });

  // =============================================
  // AI Denial Assistant Endpoints
  // =============================================
  // These endpoints power the AI Denial Assistant chat interface.
  // The assistant has access to comprehensive denial analytics
  // and can answer data-specific questions about providers, CPT codes,
  // payers, facilities, trends, and CARC/RARC codes.
  // IMPORTANT: All analytics exclude PHI (patient names, DOB, SSN, etc.)
  // =============================================

  app.get('/api/ai/denial-insights', isAuthenticated, async (req, res) => {
    try {
      const [topReasons, recoveryPotential] = await Promise.all([
        storage.getTopDenialReasons(5),
        storage.getRecoveryPotential()
      ]);

      res.json({
        topReasons,
        ...recoveryPotential
      });
    } catch (error) {
      console.error("Error fetching denial insights:", error);
      res.status(500).json({ message: "Failed to fetch denial insights" });
    }
  });

  app.post('/api/ai/denial-chat', isAuthenticated, async (req, res) => {
    try {
      const { question, messages = [] } = req.body;

      if (!question || typeof question !== 'string') {
        return res.status(400).json({ message: "Question is required" });
      }

      const startTime = Date.now();

      // Get LLM settings
      let settings = await storage.getLlmSettings();
      const apiKey = process.env.LLM_API_KEY;

      // Auto-initialize settings if missing
      if (!settings) {
        settings = await storage.updateLlmSettings({
          provider: 'openai',
          model: 'gpt-4o-mini',
          temperature: 0.7,
          maxTokens: 1000,
          isActive: true
        });
      }

      // Only require active settings if we have an API key (production/real mode)
      if (apiKey && (!settings || !settings.isActive)) {
        console.log("AI Chat 400: API Key present but settings missing/inactive", { hasApiKey: !!apiKey, settings });
        return res.status(400).json({ message: "LLM is not configured. Please set up your API key in Settings > LLM Settings." });
      }

      // Auto-fallback to mock mode if no API key
      if (!apiKey) {
        console.warn("No LLM_API_KEY provided. Using mock response.");

        // Mock response
        const mockResponse = "I'm running in demo mode because no LLM API key was provided. \n\nBased on the sample data:\n- The top denial reason is CO-16 (Claim lacks information).\n- The highest denial amount is from Blue Cross Blue Shield.\n- You have $45,230 in appealable denials.\n\nTo get real AI analysis, please configure the LLM_API_KEY in your environment variables.";

        return res.json({
          answer: mockResponse,
          model: "demo-mock-model",
          provider: "mock",
          responseTimeMs: Date.now() - startTime,
          tokenUsage: 0,
          context: {
            totalDenials: 0,
            totalAmount: 0
          }
        });
      }

      // Gather comprehensive denial analytics (no PHI)
      const [analytics, samples] = await Promise.all([
        storage.getComprehensiveAnalytics(),
        storage.getDenialSamples(15)
      ]);

      // Build comprehensive context summary for LLM
      const contextSummary = `
DENIAL DATA SUMMARY:
- Total Active Denials: ${analytics.summary.totalDenials}
- Total Denial Amount: $${Number(analytics.summary.totalAmount).toFixed(2)}
- Average Denial Amount: $${Number(analytics.summary.avgDenialAmount).toFixed(2)}
- High Priority Amount (aging 61+ days or review needed): $${Number(analytics.summary.highPriorityAmount).toFixed(2)}
- Appealable Amount (denials with reason codes): $${Number(analytics.summary.appealableAmount).toFixed(2)}

TOP 10 PROVIDERS WITH MOST DENIALS:
${analytics.byProvider.map((p, i) => `${i + 1}. ${p.providerName}: ${p.denialCount} denials, $${Number(p.totalAmount).toFixed(2)} total`).join('\n')}

TOP 10 MOST DENIED CPT CODES (by amount):
${analytics.byCptCode.map((c, i) => `${i + 1}. ${c.cptCode}${c.description ? ` - ${c.description}` : ''}: ${c.denialCount} denials, $${Number(c.totalAmount).toFixed(2)}`).join('\n')}

TOP 10 PAYERS BY DENIAL COUNT:
${analytics.byPayer.map((p, i) => `${i + 1}. ${p.payerName}: ${p.denialCount} denials (${p.denialRate}% rate), $${Number(p.totalAmount).toFixed(2)} total, ${p.claimCount} total claims`).join('\n')}

TOP 10 FACILITIES WITH MOST DENIALS:
${analytics.byFacility.map((f, i) => `${i + 1}. ${f.facilityName}: ${f.denialCount} denials, $${Number(f.totalAmount).toFixed(2)} total`).join('\n')}

DENIALS BY AGING BUCKET:
${analytics.byAgingBucket.map(a => `- ${a.agingBucket}: ${a.denialCount} denials, $${Number(a.totalAmount).toFixed(2)}`).join('\n')}

TOP 10 DENIAL REASONS (CARC CODES):
${analytics.byCarcCode.map((r, i) => `${i + 1}. ${r.carcCode}: ${r.description} (${r.count} denials)`).join('\n')}

TOP 10 REMARK CODES (RARC CODES):
${analytics.byRarcCode.map((r, i) => `${i + 1}. ${r.rarcCode}: ${r.description} (${r.denialCount} denials, $${Number(r.totalAmount).toFixed(2)})`).join('\n')}

MONTHLY DENIAL TRENDS (last 6 months):
${analytics.trends.map(t => `- ${t.month}: ${t.denialCount} denials ($${Number(t.totalAmount).toFixed(2)}), ${t.claimCount} total claims, ${t.claimCount > 0 ? ((t.denialCount / t.claimCount) * 100).toFixed(1) : 0}% rate`).join('\n')}

RECENT DENIAL SAMPLES (NO PHI):
${samples.map(s => `- CPT: ${s.cptCode}, CARC: ${s.carcCode}, RARC: ${s.rarcCode}, Payer: ${s.payer}, Amount: $${s.amount}, Aging: ${s.aging}`).join('\n')}
`;

      const systemPrompt = settings.systemPrompt || `You are an AI Denial Management Assistant for a healthcare revenue cycle team. You have access to comprehensive denial analytics data and can answer specific questions about:

CAPABILITIES:
1. Provider Analysis - Which providers have the most denials, highest denial amounts
2. CPT Code Analysis - Which procedures are most frequently denied, highest denied amounts by CPT
3. Payer Analysis - Which payers have the highest denial rates, denial counts, and amounts
4. Facility Analysis - Which facilities have the most denials
5. Aging Analysis - Denial distribution by aging buckets (0-30, 31-60, 61-90, 91-120, 120+ days)
6. CARC/RARC Analysis - Top denial reason codes and remark codes with descriptions
7. Trend Analysis - Monthly denial trends, denial rates over time
8. Recovery Opportunities - High priority denials, appealable amounts
9. General Questions - Explain CARC/RARC codes, appeal strategies, denial management best practices

GUIDELINES:
- You have real denial data - use it to give specific, accurate answers
- Never mention or ask for patient personal information (names, DOB, SSN, addresses)
- Focus on providers, facilities, billing codes, payers, amounts, and procedures
- When asked "who" or "which", reference the specific data provided
- Provide actionable recommendations based on the data
- Be concise but thorough in explanations
- If asked about something not in the data, acknowledge the limitation

${contextSummary}`;

      const conversationHistory = messages.slice(-10).map((m: { role: string; content: string }) => ({
        role: m.role,
        content: m.content
      }));

      let llmResponse = '';
      let tokenUsage = 0;

      if (settings.provider === 'openai') {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: settings.model || 'gpt-4o-mini',
            messages: [
              { role: 'system', content: systemPrompt },
              ...conversationHistory,
              { role: 'user', content: question }
            ],
            temperature: parseFloat(settings.temperature?.toString() || '0.7'),
            max_tokens: settings.maxTokens || 1000
          })
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(`OpenAI API error: ${errorData.error?.message || 'Unknown error'}`);
        }

        const data = await response.json();
        llmResponse = data.choices[0]?.message?.content || '';
        tokenUsage = data.usage?.total_tokens || 0;

      } else if (settings.provider === 'anthropic') {
        const response = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            model: settings.model || 'claude-3-haiku-20240307',
            max_tokens: settings.maxTokens || 1000,
            system: systemPrompt,
            messages: [
              ...conversationHistory,
              { role: 'user', content: question }
            ]
          })
        });

        if (!response.ok) {
          const errorData = await response.json();
          console.error('Anthropic API error response:', JSON.stringify(errorData));
          const errorMessage = errorData.error?.message || errorData.message || JSON.stringify(errorData);
          throw new Error(`Anthropic API error: ${errorMessage}`);
        }

        const data = await response.json();
        llmResponse = data.content[0]?.text || '';
        tokenUsage = (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0);

      } else if (settings.provider === 'google') {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${settings.model || 'gemini-1.5-flash'}:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [
                {
                  parts: [{ text: `${systemPrompt}\n\nConversation history:\n${conversationHistory.map((m: { role: string; content: string }) => `${m.role}: ${m.content}`).join('\n')}\n\nUser: ${question}` }]
                }
              ],
              generationConfig: {
                temperature: parseFloat(settings.temperature?.toString() || '0.7'),
                maxOutputTokens: settings.maxTokens || 1000
              }
            })
          }
        );

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(`Google AI API error: ${errorData.error?.message || 'Unknown error'}`);
        }

        const data = await response.json();
        llmResponse = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

      } else {
        throw new Error(`Unknown LLM provider: ${settings.provider}`);
      }

      const responseTimeMs = Date.now() - startTime;

      res.json({
        answer: llmResponse,
        model: settings.model,
        provider: settings.provider,
        responseTimeMs,
        tokenUsage,
        context: {
          totalDenials: analytics.summary.totalDenials,
          totalAmount: analytics.summary.totalAmount
        }
      });

    } catch (error: any) {
      console.error("Error in AI denial chat:", error);
      res.status(500).json({ message: error.message || "Failed to process chat request" });
    }
  });

  // =============================================
  // API Key Management Routes (Admin Only)
  // =============================================

  app.get('/api/api-keys', isAuthenticated, async (req: any, res) => {
    try {
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can manage API keys" });
      }

      const keys = await storage.getAllApiKeys();
      const safeKeys = keys.map(k => ({
        ...k,
        hashedKey: undefined,
      }));
      res.json(safeKeys);
    } catch (error) {
      console.error("Error fetching API keys:", error);
      res.status(500).json({ message: "Failed to fetch API keys" });
    }
  });

  app.get('/api/api-keys/:id', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can manage API keys" });
      }

      const key = await storage.getApiKeyById(id);
      if (!key) {
        return res.status(404).json({ message: "API key not found" });
      }

      res.json({
        ...key,
        hashedKey: undefined,
      });
    } catch (error) {
      console.error("Error fetching API key:", error);
      res.status(500).json({ message: "Failed to fetch API key" });
    }
  });

  app.post('/api/api-keys', isAuthenticated, async (req: any, res) => {
    try {
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can create API keys" });
      }

      const { name, description, scope, expiresAt } = req.body;

      if (!name) {
        return res.status(400).json({ message: "Name is required" });
      }

      if (!scope || !apiKeyScopes.includes(scope)) {
        return res.status(400).json({ message: "Invalid scope. Must be one of: read_only, read_write, admin" });
      }

      let expirationDate: Date | undefined;
      if (expiresAt) {
        expirationDate = new Date(expiresAt);
        if (isNaN(expirationDate.getTime())) {
          return res.status(400).json({ message: "Invalid expiration date" });
        }
      }

      const { key, rawKey } = await storage.createApiKey({
        name,
        description,
        scope: scope as ApiKeyScope,
        userId: currentUserId,
        createdBy: currentUserId,
        expiresAt: expirationDate,
      });

      res.status(201).json({
        ...key,
        hashedKey: undefined,
        rawKey,
        message: "Store this key securely. It will not be shown again.",
      });
    } catch (error) {
      console.error("Error creating API key:", error);
      res.status(500).json({ message: "Failed to create API key" });
    }
  });

  app.post('/api/api-keys/:id/rotate', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const { gracePeriodDays } = req.body;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can rotate API keys" });
      }

      const result = await storage.rotateApiKey(id, gracePeriodDays || 7);
      if (!result) {
        return res.status(404).json({ message: "API key not found or already inactive" });
      }

      res.json({
        newKey: {
          ...result.newKey,
          hashedKey: undefined,
        },
        rawKey: result.rawKey,
        oldKey: {
          ...result.oldKey,
          hashedKey: undefined,
        },
        message: `New key created. Old key will remain valid until ${result.oldKey.rotationGraceUntil?.toISOString()}. Store the new key securely - it will not be shown again.`,
      });
    } catch (error) {
      console.error("Error rotating API key:", error);
      res.status(500).json({ message: "Failed to rotate API key" });
    }
  });

  app.post('/api/api-keys/:id/revoke', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can revoke API keys" });
      }

      const key = await storage.revokeApiKey(id);
      if (!key) {
        return res.status(404).json({ message: "API key not found" });
      }

      res.json({
        ...key,
        hashedKey: undefined,
        message: "API key has been revoked and is no longer valid.",
      });
    } catch (error) {
      console.error("Error revoking API key:", error);
      res.status(500).json({ message: "Failed to revoke API key" });
    }
  });

  app.delete('/api/api-keys/:id', isAuthenticated, async (req: any, res) => {
    try {
      const { id } = req.params;
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can delete API keys" });
      }

      const deleted = await storage.deleteApiKey(id);
      if (!deleted) {
        return res.status(404).json({ message: "API key not found" });
      }

      res.json({ message: "API key deleted successfully" });
    } catch (error) {
      console.error("Error deleting API key:", error);
      res.status(500).json({ message: "Failed to delete API key" });
    }
  });

  app.post('/api/api-keys/cleanup', isAuthenticated, async (req: any, res) => {
    try {
      const currentUserId = req.user.id;
      const currentUser = await storage.getUser(currentUserId);

      if (currentUser?.role !== 'Admin') {
        return res.status(403).json({ message: "Only admins can run cleanup" });
      }

      const expiredCount = await storage.expireOldRotatedKeys();
      res.json({
        message: `Cleanup completed. ${expiredCount} expired key(s) marked as expired.`,
        expiredCount
      });
    } catch (error) {
      console.error("Error during API key cleanup:", error);
      res.status(500).json({ message: "Failed to run cleanup" });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
