-- =============================================================================
-- 691_Enock_GenericExpenseNotesUnlimited
-- Generic expense Notes: free text with no length limit (was varchar(1000)).
-- Description is unchanged (varchar(500), the short line shown in lists).
-- varchar -> text is binary compatible: no table rewrite, no data change.
-- spgenericexpense_insert / _update already take p_notes text, and every
-- reader already casts e.notes::text, so no function changes are needed.
-- =============================================================================
BEGIN;

ALTER TABLE public.genericexpenses ALTER COLUMN notes TYPE text;

COMMIT;
