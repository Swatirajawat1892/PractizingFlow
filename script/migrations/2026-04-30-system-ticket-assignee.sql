/*
  Manual migration: ticket assignment table (assign SystemTicket to managers).
*/

IF OBJECT_ID(N'dbo.SystemTicketAssignee', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SystemTicketAssignee (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    TicketId INT NOT NULL,
    UserId SMALLINT NOT NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicketAssignee_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_SystemTicketAssignee_SystemTicket FOREIGN KEY (TicketId) REFERENCES dbo.SystemTicket (Id) ON DELETE CASCADE,
    CONSTRAINT UQ_SystemTicketAssignee_Ticket_User UNIQUE (TicketId, UserId)
  );

  CREATE INDEX IX_SystemTicketAssignee_UserId ON dbo.SystemTicketAssignee (UserId);
END
GO

