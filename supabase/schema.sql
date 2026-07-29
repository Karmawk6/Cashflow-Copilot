-- Duebird Database Schema
-- Run this in your Supabase SQL editor

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- =============================================================================
-- ORGANIZATIONS (workspaces)
-- =============================================================================
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  owner_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  business_type TEXT DEFAULT 'consulting' CHECK (business_type IN ('consulting', 'agency', 'freelance', 'cdfi')),
  settings JSONB DEFAULT '{}',
  -- Minimum days between outbound emails to the same client (0 disables).
  min_days_between_contacts INTEGER NOT NULL DEFAULT 4 CHECK (min_days_between_contacts BETWEEN 0 AND 14),
  -- Physical mailing address, required by CAN-SPAM on commercial email. Sending
  -- proposal nudges / ghost check-ins is blocked until this is set.
  business_address TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- PROFILES
-- =============================================================================
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT,
  avatar_url TEXT,
  organization_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  onboarded BOOLEAN DEFAULT FALSE,
  -- Founder-only flag for the allowlist admin page. Settable ONLY via
  -- migration/seed — no app code path writes this column.
  is_platform_admin BOOLEAN NOT NULL DEFAULT FALSE,
  -- Per-user opt-in for the Monday weekly-summary email (default on).
  weekly_digest_opt_in BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- CLIENTS
-- =============================================================================
CREATE TABLE IF NOT EXISTS clients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  company_name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  website TEXT,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'ghosted', 'prospect')),
  notes TEXT,
  tags TEXT[] DEFAULT '{}',
  last_contact_date TIMESTAMPTZ,
  -- Manual "client replied" pause: no new follow-ups are queued while
  -- paused_until is in the future; existing ones are hidden behind a badge.
  paused_until TIMESTAMPTZ,
  pause_reason TEXT,
  -- Permanent "do not chase": the sweep queues no follow-ups of any kind for
  -- this client and the toggle cancels anything pending. Recurring invoices
  -- still generate — billing continues, only the chasing stops.
  do_not_chase BOOLEAN NOT NULL DEFAULT FALSE,
  do_not_chase_note TEXT,
  -- CAN-SPAM: opt-out of commercial email (proposal nudges, ghost check-ins).
  -- Opted-out clients still receive transactional invoice reminders. The token
  -- backs the public no-login unsubscribe link and is unique per client.
  marketing_opted_out BOOLEAN NOT NULL DEFAULT FALSE,
  marketing_opted_out_at TIMESTAMPTZ,
  unsubscribe_token UUID NOT NULL DEFAULT uuid_generate_v4(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- PROPOSALS
-- =============================================================================
CREATE TABLE IF NOT EXISTS proposals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  client_id UUID REFERENCES clients(id) ON DELETE CASCADE NOT NULL,
  title TEXT NOT NULL,
  proposal_number TEXT,
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  currency TEXT DEFAULT 'USD',
  sent_date DATE,
  expiration_date DATE,
  status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'viewed', 'follow_up_due', 'won', 'lost')),
  priority TEXT DEFAULT 'low' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  follow_up_cadence_days INTEGER DEFAULT 3,
  last_follow_up_date TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- INVOICES
-- =============================================================================
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  client_id UUID REFERENCES clients(id) ON DELETE CASCADE NOT NULL,
  invoice_number TEXT NOT NULL,
  title TEXT,
  amount DECIMAL(12,2) NOT NULL DEFAULT 0,
  amount_paid DECIMAL(12,2) DEFAULT 0,
  currency TEXT DEFAULT 'USD',
  issue_date DATE NOT NULL,
  due_date DATE NOT NULL,
  status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'overdue', 'partially_paid', 'cancelled')),
  priority TEXT DEFAULT 'low' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  payment_link TEXT,
  notes TEXT,
  last_reminder_date TIMESTAMPTZ,
  -- Stamped by a trigger when status becomes 'paid' (cleared if reopened).
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- EMAIL TEMPLATES
-- =============================================================================
CREATE TABLE IF NOT EXISTS email_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('proposal_followup', 'invoice_reminder', 'second_reminder', 'final_nudge', 'ghosted_checkin')),
  tone TEXT DEFAULT 'professional' CHECK (tone IN ('friendly', 'professional', 'firm')),
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  is_default BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- FOLLOW-UP EVENTS
-- =============================================================================
CREATE TABLE IF NOT EXISTS follow_up_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  proposal_id UUID REFERENCES proposals(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('invoice_reminder', 'proposal_followup', 'ghosted_checkin', 'payment_upcoming')),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'completed', 'skipped')),
  priority TEXT DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  due_date TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  -- Item 15 per-item snooze: hidden from the queue while snoozed_until is in the
  -- future (read-time check, no new status value), resurfaces automatically once
  -- it passes. snoozed_at drives the "Snoozed on {date}" marker on return.
  snoozed_until TIMESTAMPTZ,
  snoozed_at TIMESTAMPTZ,
  email_subject TEXT,
  email_body TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- FOLLOW-UP RULES (per org configuration)
-- =============================================================================
CREATE TABLE IF NOT EXISTS follow_up_rules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('proposal', 'invoice', 'ghosted_lead')),
  days_until_followup INTEGER NOT NULL DEFAULT 3,
  days_until_escalate INTEGER DEFAULT 7,
  days_until_critical INTEGER DEFAULT 14,
  auto_send BOOLEAN DEFAULT FALSE,
  template_id UUID REFERENCES email_templates(id) ON DELETE SET NULL,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(organization_id, type)
);

-- =============================================================================
-- ACTIVITIES (audit log)
-- =============================================================================
CREATE TABLE IF NOT EXISTS activities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  entity_type TEXT CHECK (entity_type IN ('invoice', 'proposal', 'client', 'follow_up')),
  entity_id UUID,
  description TEXT NOT NULL,
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- =============================================================================
-- UPDATED_AT TRIGGER
-- =============================================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_organizations_updated_at
  BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON profiles FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_clients_updated_at
  BEFORE UPDATE ON clients FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_proposals_updated_at
  BEFORE UPDATE ON proposals FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_invoices_updated_at
  BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_email_templates_updated_at
  BEFORE UPDATE ON email_templates FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_follow_up_events_updated_at
  BEFORE UPDATE ON follow_up_events FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
CREATE TRIGGER update_follow_up_rules_updated_at
  BEFORE UPDATE ON follow_up_rules FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

-- =============================================================================
-- INVOICE PAID-AT + FOLLOW-UP CANCELLATION TRIGGERS
-- Cancelling reminders happens in the same transaction as the status change,
-- on every write path — not left for the next daily sweep.
-- =============================================================================

-- Stamp paid_at when an invoice transitions into 'paid'; clear it if reopened.
-- An explicitly supplied paid_at is respected (lets backfills/tests seed dates).
CREATE OR REPLACE FUNCTION public.stamp_invoice_paid_at()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status = 'paid' THEN
    IF NEW.paid_at IS NULL AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'paid') THEN
      NEW.paid_at := NOW();
    END IF;
  ELSE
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

-- Retire pending reminders when an invoice is paid/cancelled. Skipped (not
-- deleted) to keep an audit trail. 'partially_paid' stays in the chase flow.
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

-- On delete the FK is ON DELETE SET NULL, so pending reminders would dangle.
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
-- INVITATIONS (multi-user workspaces)
-- =============================================================================
CREATE TABLE IF NOT EXISTS invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE NOT NULL,
  email TEXT NOT NULL,
  role TEXT DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
  invited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  accepted_at TIMESTAMPTZ,
  UNIQUE (organization_id, email)
);

-- =============================================================================
-- APPROVED EMAILS (invite-only signup allowlist)
-- =============================================================================
-- Owner adds a client's email here after they pay; the signup server action
-- checks it with the service-role key. RLS is enabled with NO policies on
-- purpose — anon/authenticated roles can never read or probe this table.
CREATE TABLE IF NOT EXISTS approved_emails (
  email TEXT PRIMARY KEY,
  note TEXT,
  -- The founder who approved this address (via the allowlist admin page).
  added_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.normalize_approved_email()
RETURNS TRIGGER AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_normalize_approved_email ON approved_emails;
CREATE TRIGGER trg_normalize_approved_email
  BEFORE INSERT OR UPDATE ON approved_emails
  FOR EACH ROW EXECUTE FUNCTION normalize_approved_email();

ALTER TABLE approved_emails ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- APPROVED EMAIL AUDIT TRAIL (allowlist admin page)
-- =============================================================================
-- Platform-global: every add/revoke of an allowlisted email, with the acting
-- founder and a timestamp. RLS enabled with NO policies on purpose — only the
-- service-role key (server actions) and the Supabase dashboard can touch it.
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
-- LANDING LEADS (public email capture)
-- =============================================================================
-- Visitors who aren't ready to book a call leave their email on the landing
-- page; the server action inserts here with the service-role key. RLS is
-- enabled with NO policies on purpose — anon/authenticated see nothing.
CREATE TABLE IF NOT EXISTS landing_leads (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email TEXT NOT NULL UNIQUE,
  source TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.normalize_landing_lead_email()
RETURNS TRIGGER AS $$
BEGIN
  NEW.email := lower(trim(NEW.email));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_normalize_landing_lead_email ON landing_leads;
CREATE TRIGGER trg_normalize_landing_lead_email
  BEFORE INSERT OR UPDATE ON landing_leads
  FOR EACH ROW EXECUTE FUNCTION normalize_landing_lead_email();

ALTER TABLE landing_leads ENABLE ROW LEVEL SECURITY;

-- =============================================================================
-- AUTO-CREATE PROFILE ON SIGNUP
-- =============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email)
  VALUES (NEW.id, NEW.email);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- =============================================================================
-- ROW LEVEL SECURITY
-- =============================================================================
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_up_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE follow_up_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE activities ENABLE ROW LEVEL SECURITY;

-- organizations: owner can manage their own org; members can read theirs
CREATE POLICY "Users manage their own organization" ON organizations
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid());

CREATE POLICY "Members read their organization" ON organizations
  FOR SELECT
  USING (id = get_user_org_id());

-- profiles: users manage their own profile; members can see teammates
CREATE POLICY "Users manage their own profile" ON profiles
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY "Members read org teammates" ON profiles
  FOR SELECT
  USING (organization_id IS NOT NULL AND organization_id = get_user_org_id());

-- invitations: owner manages; invitee can read ones addressed to them
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owner manages org invitations" ON invitations
  USING (organization_id IN (SELECT id FROM organizations WHERE owner_id = auth.uid()))
  WITH CHECK (organization_id IN (SELECT id FROM organizations WHERE owner_id = auth.uid()));

CREATE POLICY "Invitee reads own invitations" ON invitations
  FOR SELECT
  USING (lower(email) = lower(auth.jwt()->>'email'));

-- Helper function: get org id for current user
CREATE OR REPLACE FUNCTION get_user_org_id()
RETURNS UUID AS $$
  SELECT organization_id FROM profiles WHERE id = auth.uid();
$$ LANGUAGE SQL SECURITY DEFINER STABLE SET search_path = public, pg_temp;

-- Tenant-isolation guard: profiles.organization_id may only point at an org the
-- profile's user owns. Without this, any user could UPDATE their own profile to
-- a victim's org id and get_user_org_id() would grant them that org's data.
-- (Relax via an invitations check when multi-user orgs are added.)
CREATE OR REPLACE FUNCTION public.enforce_profile_org_ownership()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.organization_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.organization_id IS DISTINCT FROM OLD.organization_id)
     AND NOT EXISTS (
       SELECT 1 FROM organizations
       WHERE id = NEW.organization_id AND owner_id = NEW.id
     )
     AND NOT EXISTS (
       SELECT 1 FROM invitations i
       JOIN auth.users u ON u.id = NEW.id
       WHERE i.organization_id = NEW.organization_id
         AND lower(i.email) = lower(u.email)
         AND i.status = 'accepted'
     )
  THEN
    RAISE EXCEPTION 'profiles.organization_id must reference an organization owned by this user or one they were invited to';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE TRIGGER enforce_profile_org_ownership
  BEFORE INSERT OR UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_org_ownership();

-- clients: org-scoped
CREATE POLICY "Org members access clients" ON clients
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- proposals: org-scoped
CREATE POLICY "Org members access proposals" ON proposals
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- invoices: org-scoped
CREATE POLICY "Org members access invoices" ON invoices
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- email templates: global defaults (org_id IS NULL) are read-only for everyone;
-- full CRUD only on the caller's own org rows. A single combined policy would let
-- any user DELETE the shared defaults or UPDATE them into their own org.
CREATE POLICY "Read org templates and defaults" ON email_templates
  FOR SELECT
  USING (organization_id = get_user_org_id() OR organization_id IS NULL);

CREATE POLICY "Insert org templates" ON email_templates
  FOR INSERT
  WITH CHECK (organization_id = get_user_org_id());

CREATE POLICY "Update org templates" ON email_templates
  FOR UPDATE
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

CREATE POLICY "Delete org templates" ON email_templates
  FOR DELETE
  USING (organization_id = get_user_org_id());

-- follow_up_events: org-scoped
CREATE POLICY "Org members access follow_up_events" ON follow_up_events
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- follow_up_rules: org-scoped
CREATE POLICY "Org members access follow_up_rules" ON follow_up_rules
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- activities: org-scoped
CREATE POLICY "Org members access activities" ON activities
  USING (organization_id = get_user_org_id())
  WITH CHECK (organization_id = get_user_org_id());

-- =============================================================================
-- INDEXES
-- =============================================================================
CREATE INDEX IF NOT EXISTS idx_clients_org ON clients(organization_id);
CREATE INDEX IF NOT EXISTS idx_clients_do_not_chase ON clients(organization_id) WHERE do_not_chase = TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_unsubscribe_token ON clients(unsubscribe_token);
CREATE INDEX IF NOT EXISTS idx_proposals_org ON proposals(organization_id);
CREATE INDEX IF NOT EXISTS idx_proposals_client ON proposals(client_id);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
CREATE INDEX IF NOT EXISTS idx_invoices_org ON invoices(organization_id);
CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_due_date ON invoices(due_date);
CREATE INDEX IF NOT EXISTS idx_follow_up_events_org ON follow_up_events(organization_id);
CREATE INDEX IF NOT EXISTS idx_follow_up_events_status ON follow_up_events(status);
CREATE INDEX IF NOT EXISTS idx_follow_up_events_snoozed ON follow_up_events(snoozed_until) WHERE snoozed_until IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_activities_org ON activities(organization_id);
CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at DESC);
