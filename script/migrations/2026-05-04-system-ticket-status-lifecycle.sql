-- Normalize SystemTicket.Status to the lifecycle model (May 2026).
-- Run once per environment. AutomationStatus is unchanged.

UPDATE dbo.SystemTicket SET Status = N'CREATED' WHERE Status = N'OPEN';
UPDATE dbo.SystemTicket SET Status = N'WAITING_FOR_SYSTEM' WHERE Status = N'IN_PROGRESS';
UPDATE dbo.SystemTicket SET Status = N'WAITING_FOR_USER' WHERE Status = N'NEEDS_REVIEW';
UPDATE dbo.SystemTicket SET Status = N'COMPLETED' WHERE Status = N'RESOLVED';
UPDATE dbo.SystemTicket SET Status = N'CANCELLED' WHERE Status = N'CLOSED';
