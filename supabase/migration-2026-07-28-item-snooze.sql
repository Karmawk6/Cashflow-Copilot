-- Per-item snooze on the follow-up queue — 2026-07-28
--   ITEM 15 — snooze a single follow-up (3 days / 1 week / pick a date). The
--     item leaves the queue and reappears automatically on the chosen date,
--     marked "snoozed on {date}". Distinct from skip (dismiss for today) and
--     from the client-level pause/do-not-chase (all items for a client).
--
-- Run this whole file in the Supabase SQL editor (Cmd+A first — the editor only
-- runs highlighted text). Idempotent and safe to re-run. Run it BEFORE deploying
-- the code that depends on it. Fresh databases get all of this from schema.sql.

-- =============================================================================
-- ITEM 15 — PER-ITEM SNOOZE (on follow_up_events)
-- =============================================================================
-- A snoozed item stays status='pending' (so the paid/do-not-chase triggers and
-- the sweep's dedup keep working) but is hidden from the working queue while
-- snoozed_until is in the future — a read-time check, no cron needed to
-- resurface. snoozed_at records when the snooze was set, driving the
-- "Snoozed on {date}" marker when the item reappears.
ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS snoozed_until TIMESTAMPTZ;
ALTER TABLE follow_up_events
  ADD COLUMN IF NOT EXISTS snoozed_at TIMESTAMPTZ;

-- Small hot subset (items that have ever been snoozed) — a partial index keeps
-- the "is this item snoozed / was it snoozed" reads cheap.
CREATE INDEX IF NOT EXISTS idx_follow_up_events_snoozed
  ON follow_up_events(snoozed_until) WHERE snoozed_until IS NOT NULL;
