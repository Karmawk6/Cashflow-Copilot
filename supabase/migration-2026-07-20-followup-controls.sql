-- Follow-up controls: client pause, contact-frequency floor, mark-paid
-- cancellation, and good-payer punctuality tracking (spec items 5–8).
-- Run this whole file in the Supabase SQL editor.
-- (Reminder: the editor runs ONLY the highlighted text if any is selected —
--  click into the editor and press Cmd+A before Run, or select nothing.)
-- Idempotent and safe to re-run. Fresh databases get all of this from
-- schema.sql directly.

-- =============================================================================
-- ITEM 5 — Client-level follow-up pause
-- While paused, the sweep queues no new follow-ups for the client (any type)
-- and existing pending items are hidden behind a "Paused until" badge.
-- =============================================================================
ALTER TABLE clients ADD COLUMN IF NOT EXISTS paused_until TIMESTAMPTZ;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS pause_reason TEXT;

-- =============================================================================
-- ITEM 6 — Workspace contact-frequency floor
-- Minimum days between outbound emails to the same client. 0 disables the
-- guardrail. The range is enforced in the DB so a bad client-side value can't
-- slip through (settings are written directly via the browser client + RLS).
-- =============================================================================
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS min_days_between_contacts INTEGER NOT NULL DEFAULT 4;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_min_days_between_contacts_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_min_days_between_contacts_check
  CHECK (min_days_between_contacts BETWEEN 0 AND 14);

-- Backfill clients.last_contact_date from the email_sent audit log so the
-- guardrail has history to work with on day one. (Historically this column was
-- only written by the demo seed; the send route now stamps it on every send.)
UPDATE clients c
SET last_contact_date = s.last_send
FROM (
  SELECT organization_id, lower(metadata->>'to') AS to_email, MAX(created_at) AS last_send
  FROM activities
  WHERE type = 'email_sent' AND metadata->>'to' IS NOT NULL
  GROUP BY organization_id, lower(metadata->>'to')
) s
WHERE s.organization_id = c.organization_id
  AND s.to_email = lower(c.email)
  AND (c.last_contact_date IS NULL OR c.last_contact_date < s.last_send);

-- =============================================================================
-- ITEM 7/8 — Invoice paid timestamp
-- A real paid-at column: the only prior signal was the invoice_paid activity's
-- created_at, and invoices.updated_at is bumped by any later edit. Needed both
-- for cancelling reminders on payment and for the good-payer punctuality check.
-- =============================================================================
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- Backfill paid_at for already-paid invoices from the invoice_paid activity log.
UPDATE invoices i
SET paid_at = a.paid_at
FROM (
  SELECT entity_id, MAX(created_at) AS paid_at
  FROM activities
  WHERE type = 'invoice_paid' AND entity_type = 'invoice'
  GROUP BY entity_id
) a
WHERE a.entity_id = i.id
  AND i.status = 'paid'
  AND i.paid_at IS NULL;

-- Stamp paid_at when an invoice transitions into 'paid'; clear it when it
-- transitions back out. An explicitly supplied paid_at is respected (lets the
-- backfill and tests seed historical dates).
CREATE OR REPLACE FUNCTION public.stamp_invoice_paid_at()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'paid' THEN
    IF NEW.paid_at IS NULL AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'paid') THEN
      NEW.paid_at := NOW();
    END IF;
  ELSE
    -- Un-paid (e.g. reopened for a dispute): drop the stale timestamp.
    IF TG_OP = 'UPDATE' AND OLD.status = 'paid' THEN
      NEW.paid_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_stamp_invoice_paid_at ON invoices;
CREATE TRIGGER trg_stamp_invoice_paid_at
  BEFORE INSERT OR UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION public.stamp_invoice_paid_at();

-- =============================================================================
-- ITEM 7 — Cancel pending reminders the moment an invoice is settled
-- Same-transaction as the status change, on EVERY write path (mark-paid action,
-- the edit form's generic update, the cron, direct client updates) — not left
-- for the next daily sweep. Pending items are skipped (audit trail kept), not
-- deleted, mirroring the cron's existing payment_upcoming retirement.
-- 'partially_paid' is intentionally NOT retired — it stays in the chase flow.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.retire_invoice_follow_ups()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE follow_up_events
  SET status = 'skipped',
      notes = 'Auto-skipped: invoice ' || NEW.status
  WHERE invoice_id = NEW.id
    AND status = 'pending';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_retire_invoice_follow_ups ON invoices;
CREATE TRIGGER trg_retire_invoice_follow_ups
  AFTER UPDATE ON invoices
  FOR EACH ROW
  WHEN (NEW.status IN ('paid', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.retire_invoice_follow_ups();

-- When an invoice is deleted the FK is ON DELETE SET NULL, so its pending
-- reminders would otherwise linger pointing at nothing — remove them.
CREATE OR REPLACE FUNCTION public.delete_invoice_follow_ups()
RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM follow_up_events
  WHERE invoice_id = OLD.id
    AND status = 'pending';
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_delete_invoice_follow_ups ON invoices;
CREATE TRIGGER trg_delete_invoice_follow_ups
  BEFORE DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION public.delete_invoice_follow_ups();

-- =============================================================================
-- DRIFT REPAIR — follow_up_events.type CHECK
-- schema.sql shipped without 'payment_upcoming' in the CHECK (it was added by
-- migration-2026-07-05 for existing DBs but never folded into schema.sql).
-- Re-assert the full set so fresh and existing DBs agree.
-- =============================================================================
ALTER TABLE follow_up_events DROP CONSTRAINT IF EXISTS follow_up_events_type_check;
ALTER TABLE follow_up_events ADD CONSTRAINT follow_up_events_type_check
  CHECK (type IN ('invoice_reminder', 'proposal_followup', 'ghosted_checkin', 'payment_upcoming'));
