-- Allow ActionNote rows to be inserted with external PatientId values
-- (e.g. from ChargesReportData) that do not exist in dbo.Patient.
-- The constraint is preserved structurally but not enforced for new inserts.
ALTER TABLE dbo.ActionNote NOCHECK CONSTRAINT FK_ActionNote_Patient;
