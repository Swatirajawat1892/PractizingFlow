/*
  Ticket file attachments (manual close uploads, workflow artifacts, etc.).
  Run once per environment against the same database as DATABASE_URL.
*/

IF OBJECT_ID(N'dbo.SystemTicketAttachment', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.SystemTicketAttachment (
    Id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    TicketId INT NOT NULL,
    FileName NVARCHAR(512) NOT NULL,
    FileUrl NVARCHAR(2048) NOT NULL,
    FileType NVARCHAR(200) NULL,
    SourceStep NVARCHAR(120) NULL,
    UploadedById INT NULL,
    MetadataJson NVARCHAR(MAX) NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemTicketAttachment_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_SystemTicketAttachment_SystemTicket FOREIGN KEY (TicketId) REFERENCES dbo.SystemTicket (Id) ON DELETE CASCADE
  );
  CREATE INDEX IX_SystemTicketAttachment_TicketId ON dbo.SystemTicketAttachment (TicketId);
END
GO
