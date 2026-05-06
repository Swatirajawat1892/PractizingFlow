/*
  Manual migration: store comma-separated assigned manager/user IDs on SystemTicket.
*/

IF COL_LENGTH('dbo.SystemTicket', 'ManagerIdsCsv') IS NULL
BEGIN
  ALTER TABLE dbo.SystemTicket ADD ManagerIdsCsv NVARCHAR(MAX) NULL;
END
GO

