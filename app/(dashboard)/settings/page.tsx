import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { SettingsForm } from '@/components/settings/settings-form'
import { AppearanceCard } from '@/components/settings/appearance-card'
import { TeamSection } from '@/components/settings/team-section'
import { GmailConnectionCard } from '@/components/settings/gmail-connection'
import { gmailOauthConfigured } from '@/lib/gmail/oauth'
import { QuickbooksConnectionCard } from '@/components/settings/quickbooks-connection'
import { QuickbooksReview } from '@/components/settings/quickbooks-review'
import { quickbooksConfigured } from '@/lib/quickbooks/oauth'
import { CsvImport } from '@/components/shared/csv-import'
import { DemoSeedButton } from '@/components/shared/demo-seed-button'
import { DeleteAccountCard } from '@/components/settings/delete-account-card'

export const metadata = { title: 'Settings' }

export default async function SettingsPage() {
  const supabase = await createClient()
  const [user, org] = await Promise.all([getUser(), getOrganization()])
  if (!user) redirect('/login')

  const isOwner = org ? org.owner_id === user.id : false
  const qboEnabled = Boolean(org?.quickbooks_sync_enabled)

  const [
    { data: profile },
    { data: followUpRules },
    { data: members },
    { data: invitations },
    { data: gmailConnection },
    { data: quickbooksConnection },
    { data: quickbooksPending },
    { data: quickbooksClients },
  ] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).single(),
      org
        ? supabase.from('follow_up_rules').select('*').eq('organization_id', org.id)
        : Promise.resolve({ data: [] }),
      org
        ? supabase
            .from('profiles')
            .select('id, email, full_name')
            .eq('organization_id', org.id)
            .order('created_at')
        : Promise.resolve({ data: [] }),
      org && isOwner
        ? supabase
            .from('invitations')
            .select('*')
            .eq('organization_id', org.id)
            .eq('status', 'pending')
            .order('created_at')
        : Promise.resolve({ data: [] }),
      supabase
        .from('gmail_connections')
        .select('gmail_address, status')
        .eq('user_id', user.id)
        .maybeSingle(),
      // QuickBooks: never select token columns — only connection status.
      org && qboEnabled
        ? supabase
            .from('quickbooks_connections')
            .select('realm_id, status, last_synced_at')
            .eq('organization_id', org.id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      org && qboEnabled
        ? supabase
            .from('quickbooks_customer_links')
            .select('id, qbo_display_name, qbo_email')
            .eq('organization_id', org.id)
            .eq('status', 'pending')
            .order('created_at')
        : Promise.resolve({ data: [] }),
      org && qboEnabled
        ? supabase.from('clients').select('id, company_name').eq('organization_id', org.id).order('company_name')
        : Promise.resolve({ data: [] }),
    ])

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-muted-foreground text-sm mt-1">Manage your account and workspace settings</p>
      </div>

      <SettingsForm
        user={user}
        profile={profile}
        org={org}
        followUpRules={followUpRules ?? []}
      />
      <AppearanceCard />
      {/* Gmail stays hidden unless this user already connected one — the
          platform sender (Resend + reply-to) is the default sending path. */}
      {org && gmailConnection && (
        <Suspense>
          <GmailConnectionCard
            configured={gmailOauthConfigured()}
            connection={gmailConnection as { gmail_address: string; status: 'active' | 'error' }}
          />
        </Suspense>
      )}
      {/* QuickBooks: pilots only — rendered solely when the workspace flag is on. */}
      {org && qboEnabled && (
        <Suspense>
          <QuickbooksConnectionCard
            configured={quickbooksConfigured()}
            connection={
              quickbooksConnection as { realm_id: string; status: 'active' | 'error'; last_synced_at: string | null } | null
            }
          />
        </Suspense>
      )}
      {org && qboEnabled && (
        <QuickbooksReview pending={quickbooksPending ?? []} clients={quickbooksClients ?? []} />
      )}
      {org && (
        <TeamSection
          members={members ?? []}
          invitations={invitations ?? []}
          ownerId={org.owner_id}
          isOwner={isOwner}
          appUrl={process.env.NEXT_PUBLIC_APP_URL ?? 'https://duebird.io'}
        />
      )}
      <CsvImport />
      <DemoSeedButton />
      {org && isOwner && (
        <DeleteAccountCard hasTeammates={(members ?? []).some((m) => m.id !== org.owner_id)} />
      )}
    </div>
  )
}
