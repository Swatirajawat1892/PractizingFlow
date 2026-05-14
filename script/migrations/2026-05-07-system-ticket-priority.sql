-- Add Priority column to SystemTicket table
-- Values: 'High', 'Medium', 'Low' (default 'Medium')
ALTER TABLE dbo.SystemTicket
  ADD Priority NVARCHAR(20) NULL;

UPDATE dbo.SystemTicket
  SET Priority = 'Medium'
  WHERE Priority IS NULL;
