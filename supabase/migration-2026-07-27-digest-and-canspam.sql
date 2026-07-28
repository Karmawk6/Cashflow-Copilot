-- Weekly digest opt-in + CAN-SPAM handling — 2026-07-27
-- Two features:
--   ITEM 13 — a per-user opt-in flag for the Monday weekly-summary email.
--   ITEM 14 — CAN-SPAM treatment for commercial email (proposal nudges and
--     ghosted-lead check-ins): a per-workspace business mailing address, a
--     per-client marketing opt-out, and a stable unsubscribe token per client.
--
-- Run this whole file in the Supabase SQL editor (Cmd+A first — the editor only
-- runs highlighted text). Idempotent and safe to re-run. Run it BEFORE deploying
-- the code that depends on it. Fresh databases get all of this from schema.sql.

-- =============================================================================
-- ITEM 13 — WEEKLY DIGEST OPT-IN (per user, default on)
-- =============================================================================
-- The Monday digest is sent to every workspace member with this set. Default
-- TRUE so existing members are opted in; they can turn it off in Settings.
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS weekly_digest_opt_in BOOLEAN NOT NULL DEFAULT TRUE;

-- =============================================================================
-- ITEM 14 — BUSINESS MAILING ADDRESS (per workspace)
-- =============================================================================
-- Required by CAN-SPAM on commercial email. Sending of proposal nudges and
-- ghost check-ins is blocked in-app until this is filled; the address is then
-- appended to those emails (and, as a courtesy, to invoice reminders too).
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS business_address TEXT;

-- =============================================================================
-- ITEM 14 — PER-CLIENT MARKETING OPT-OUT + UNSUBSCRIBE TOKEN
-- =============================================================================
-- Opt-out is per client row (not a shared email table) on purpose: the same
-- email in two workspaces must be able to opt out of each independently.
-- Opted-out clients are excluded from future proposal nudges and ghost
-- check-ins but STILL receive transactional invoice reminders.
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS marketing_opted_out BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS marketing_opted_out_at TIMESTAMPTZ;

-- Unguessable per-client token that backs the public (no-login) unsubscribe
-- link. The volatile default is evaluated per existing row, so every current
-- client gets a distinct token on backfill; new clients get one automatically.
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS unsubscribe_token UUID NOT NULL DEFAULT uuid_generate_v4();

-- One client per token — the unsubscribe endpoint looks a client up by it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_unsubscribe_token
  ON clients(unsubscribe_token);
