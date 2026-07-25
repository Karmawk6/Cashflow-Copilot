-- ITEM 9 — QuickBooks Online read-only sync (feature-flagged, pilots only)
-- One-way import of QBO invoices. Strictly read-only toward QBO.
-- Run this whole file in the Supabase SQL editor.
-- (Reminder: the editor runs ONLY the highlighted text if any is selected —
--  click into the editor and press Cmd+A before Run, or select nothing.)
-- Idempotent and safe to re-run. Fresh databases get all of this from
-- schema.sql once it is folded back in.

-- =============================================================================
-- INVOICE PROVENANCE — where an invoice came from + its QBO identity
-- Imported invoices carry source='quickbooks' and the (realm, qbo id) they map
-- to. amount/status/due_date/amount_paid are owned by QBO (synced down, made
-- read-only in the app); priority/payment_link/notes stay Duebird-editable.
-- =============================================================================
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_source_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_source_check
  CHECK (source IN ('manual', 'quickbooks'));

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS qbo_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS qbo_realm_id TEXT;

-- The idempotency key for sync upserts: one Duebird invoice per (org, realm, QBO
-- invoice id). Partial so it never constrains manual invoices (qbo_id NULL).
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_qbo_identity
  ON invoices(organization_id, qbo_realm_id, qbo_id)
  WHERE qbo_id IS NOT NULL;

-- =============================================================================
-- PER-WORKSPACE FEATURE FLAG — QBO sync is enabled for pilots only, via SQL.
-- Mirrors the min_days_between_contacts precedent (typed, DB-defaulted).
-- =============================================================================
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS quickbooks_sync_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- =============================================================================
-- QUICKBOOKS CONNECTIONS (one QBO realm per workspace)
-- OAuth tokens are stored ENCRYPTED at rest (AES-256-GCM, app layer) and are
-- only ever read/decrypted server-side (cron service-role or server actions
-- via the admin client). The Settings UI selects only status/realm/last_synced.
-- Keyed per-org (a realm is a shared company file), UNLIKE gmail_connections
-- which is per-user.
-- =============================================================================
CREATE TABLE IF NOT EXISTS quickbooks_connections (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL UNIQUE,
  realm_id TEXT NOT NULL,
  access_token TEXT NOT NULL,          -- encrypted
  refresh_token TEXT NOT NULL,         -- encrypted (QBO rotates it on refresh)
  token_expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'error')),
  connected_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_quickbooks_connections_updated_at ON quickbooks_connections;
CREATE TRIGGER update_quickbooks_connections_updated_at
  BEFORE UPDATE ON quickbooks_connections FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

ALTER TABLE quickbooks_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members access quickbooks_connections" ON quickbooks_connections;
CREATE POLICY "Org members access quickbooks_connections" ON quickbooks_connections
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

CREATE INDEX IF NOT EXISTS idx_quickbooks_connections_org ON quickbooks_connections(organization_id);

-- =============================================================================
-- QUICKBOOKS CUSTOMER LINKS — map a QBO customer to a Duebird client.
-- Auto-matched by email then exact name at sync time; anything unmatched lands
-- here as 'pending' for the review screen. Never auto-creates a client.
-- Only invoices whose customer link is 'matched' get imported.
-- =============================================================================
CREATE TABLE IF NOT EXISTS quickbooks_customer_links (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  realm_id TEXT NOT NULL,
  qbo_customer_id TEXT NOT NULL,
  qbo_display_name TEXT,
  qbo_email TEXT,
  client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'matched', 'ignored')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (organization_id, realm_id, qbo_customer_id)
);

DROP TRIGGER IF EXISTS update_quickbooks_customer_links_updated_at ON quickbooks_customer_links;
CREATE TRIGGER update_quickbooks_customer_links_updated_at
  BEFORE UPDATE ON quickbooks_customer_links FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

ALTER TABLE quickbooks_customer_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Org members access quickbooks_customer_links" ON quickbooks_customer_links;
CREATE POLICY "Org members access quickbooks_customer_links" ON quickbooks_customer_links
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

CREATE INDEX IF NOT EXISTS idx_quickbooks_customer_links_org ON quickbooks_customer_links(organization_id);
CREATE INDEX IF NOT EXISTS idx_quickbooks_customer_links_status ON quickbooks_customer_links(organization_id, status);
