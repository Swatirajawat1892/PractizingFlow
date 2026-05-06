/*
  Manual migration: System Ticket tables for denial automation tracing.
  Run against the same SQL Server database as DATABASE_URL when deploying this feature.
*/

IF OBJECT_ID(N'dbo.SystemTicket', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SystemTicket (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    TicketNumber VARCHAR(64) NOT NULL,
    Type VARCHAR(50) NOT NULL,
    Source VARCHAR(50) NOT NULL,
    ProcessType VARCHAR(80) NOT NULL,
    Status VARCHAR(50) NOT NULL,
    AutomationStatus VARCHAR(50) NOT NULL,
    CreatedById INT NOT NULL,
    PatientId INT NULL,
    ClaimId INT NULL,
    TemporalWorkflowId VARCHAR(500) NULL,
    TemporalRunId VARCHAR(200) NULL,
    ErrorMessage NVARCHAR(MAX) NULL,
    Metadata NVARCHAR(MAX) NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicket_CreatedAt DEFAULT (SYSUTCDATETIME()),
    UpdatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicket_UpdatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT UQ_SystemTicket_TicketNumber UNIQUE (TicketNumber)
  );
END
GO

IF OBJECT_ID(N'dbo.SystemTicketEvent', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SystemTicketEvent (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    TicketId INT NOT NULL,
    EventType VARCHAR(80) NOT NULL,
    Payload NVARCHAR(MAX) NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicketEvent_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_SystemTicketEvent_SystemTicket FOREIGN KEY (TicketId) REFERENCES dbo.SystemTicket (Id) ON DELETE CASCADE
  );
END
GO
