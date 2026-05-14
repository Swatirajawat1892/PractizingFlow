-- Add Subject column to SystemTicket
ALTER TABLE dbo.SystemTicket
ADD Subject NVARCHAR(500) NULL;
