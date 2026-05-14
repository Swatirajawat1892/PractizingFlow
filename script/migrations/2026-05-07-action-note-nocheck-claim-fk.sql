-- Allow ActionNote rows to be inserted with external ClaimId values
-- (e.g. from ChargesReportData) that do not exist in dbo.Claim.
-- The constraint is preserved structurally but not enforced for new inserts.
ALTER TABLE dbo.ActionNote NOCHECK CONSTRAINT FK_ActionNote_Claim;
