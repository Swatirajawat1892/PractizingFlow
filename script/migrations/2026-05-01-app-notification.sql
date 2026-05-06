/*
  In-app notifications (e.g. ticket assigned to a manager).
  Run against the same database as DenialFlow / Prisma.
*/

IF OBJECT_ID(N'dbo.AppNotification', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.AppNotification (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    UserId SMALLINT NOT NULL,
    NotificationType VARCHAR(50) NOT NULL,
    Title NVARCHAR(256) NOT NULL,
    Body NVARCHAR(2000) NULL,
    TicketId INT NULL,
    ReadAt DATETIME2(3) NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_AppNotification_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_AppNotification_SystemTicket FOREIGN KEY (TicketId) REFERENCES dbo.SystemTicket (Id) ON DELETE CASCADE
  );

  CREATE INDEX IX_AppNotification_User_Unread ON dbo.AppNotification (UserId, ReadAt);
  CREATE INDEX IX_AppNotification_User_Created ON dbo.AppNotification (UserId, CreatedAt DESC);
END
GO
