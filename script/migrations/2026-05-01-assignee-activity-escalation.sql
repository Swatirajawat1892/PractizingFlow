/*
  Per-assignee idle tracking: last activity + idle escalation timestamp (ticket stays NEEDS_REVIEW).
*/

IF COL_LENGTH('dbo.SystemTicketAssignee', 'LastActivityAt') IS NULL
BEGIN
  ALTER TABLE dbo.SystemTicketAssignee ADD LastActivityAt DATETIME2(3) NULL;
END
GO

IF COL_LENGTH('dbo.SystemTicketAssignee', 'EscalatedAt') IS NULL
BEGIN
  ALTER TABLE dbo.SystemTicketAssignee ADD EscalatedAt DATETIME2(3) NULL;
END
GO

UPDATE dbo.SystemTicketAssignee
SET LastActivityAt = CreatedAt
WHERE LastActivityAt IS NULL;
GO
