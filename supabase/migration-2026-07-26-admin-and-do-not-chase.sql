-- Admin allowlist + per-client "do not chase" migration — 2026-07-26
-- Two features:
--   ITEM 11 — a founder-only in-app allowlist admin page. Adds a platform-admin
--     flag on profiles (settable only here / by seed), an `added_by` column on
--     approved_emails, and an audit table for every add/revoke.
--   ITEM 12 — a per-client "do not chase" boolean that stops all automated
--     follow-up queueing for that client (billing/recurring invoices continue).
--
-- Run this whole file in the Supabase SQL editor (Cmd+A first — the editor only
-- runs highlighted text). Idempotent and safe to re-run. Run it BEFORE deploying
-- the code that depends on it. Fresh databases get all of this from schema.sql.

-- =============================================================================
-- ITEM 11 — PLATFORM ADMIN FLAG (founder-only allowlist access)
-- =============================================================================
-- Settable ONLY via migration/seed — no app code path ever writes this column.
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- Seed the founder. Safe no-op if the profile doesn't exist yet.
UPDATE profiles SET is_platform_admin = TRUE WHERE lower(email) = 'karmawk6@gmail.com';

-- =============================================================================
-- ITEM 11 — APPROVED EMAILS: track who approved each address
-- =============================================================================
ALTER TABLE approved_emails
  ADD COLUMN IF NOT EXISTS added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- =============================================================================
-- ITEM 11 — APPROVED EMAIL AUDIT TRAIL
-- =============================================================================
-- Platform-global (not org-scoped): every add/revoke of an allowlisted email,
-- with the acting founder and a timestamp. RLS is enabled with NO policies on
-- purpose — only the service-role key (server actions) and the Supabase
-- dashboard can read or write. anon/authenticated see nothing.
CREATE TABLE IF NOT EXISTS approved_email_audit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_email TEXT,
  action TEXT NOT NULL CHECK (action IN ('added', 'revoked')),
  target_email TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approved_email_audit_created ON approved_email_audit(created_at DESC);

ALTER TABLE approved_email_audit ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- ITEM 12 — PER-CLIENT "DO NOT CHASE"
-- =============================================================================
-- Permanent switch (distinct from the temporary paused_until): the sweep queues
-- no follow-ups of any kind for this client and the toggle cancels anything
-- already pending. Recurring invoices still generate — billing continues.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS do_not_chase BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS do_not_chase_note TEXT;

-- Partial index: the sweep and client-list filter only ever look up the (small)
-- set of do-not-chase clients per org.
CREATE INDEX IF NOT EXISTS idx_clients_do_not_chase ON clients(organization_id) WHERE do_not_chase = TRUE;
