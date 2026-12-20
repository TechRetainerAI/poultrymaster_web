-- Migration 699: Turn invoices on by default for all existing and new companies.
-- Invoices is a core feature that should be enabled for everyone.

-- 1. Change the column default to TRUE for new companies
ALTER TABLE genericmodulesettings ALTER COLUMN enableinvoices SET DEFAULT TRUE;

-- 2. Enable invoices for all existing companies that have it off
UPDATE genericmodulesettings SET enableinvoices = TRUE WHERE enableinvoices = FALSE;
