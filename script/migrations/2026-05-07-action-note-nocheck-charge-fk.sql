-- Allow ActionNote rows to be inserted with external ChargeId values
-- (e.g. from ChargesReportData) that do not exist in dbo.Charge.
-- The constraint is preserved structurally but not enforced for new inserts.
ALTER TABLE dbo.ActionNote NOCHECK CONSTRAINT FK_ActionNote_Charge;
