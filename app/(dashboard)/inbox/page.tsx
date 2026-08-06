import { requireOrgOrRedirect } from '@/lib/supabase/guards'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ComposeEmailButton } from '@/components/inbox/compose-email-button'
import type { ComposeClient } from '@/components/inbox/compose-email-dialog'
import { FollowUpQueue } from '@/components/inbox/follow-up-queue'
import { SentList } from '@/components/inbox/sent-list'

export const metadata = { title: 'Inbox' }

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const { tab } = await searchParams
  const { supabase, org } = await requireOrgOrRedirect('/onboarding')

  // Clients for the compose picker — kept lightweight (the picker only needs
  // enough to show eligibility).
  const { data: clientRows } = await supabase
    .from('clients')
    .select('id, company_name, contact_name, email, marketing_opted_out, do_not_chase')
    .eq('organization_id', org.id)
    .order('company_name', { ascending: true })

  const clients: ComposeClient[] = clientRows ?? []

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inbox</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Draft and send emails to your clients, and stay on top of your follow-ups.
          </p>
        </div>
        <ComposeEmailButton clients={clients} />
      </div>

      <Tabs defaultValue={tab === 'sent' ? 'sent' : 'follow-ups'}>
        <TabsList>
          <TabsTrigger value="follow-ups">Follow-ups</TabsTrigger>
          <TabsTrigger value="sent">Sent</TabsTrigger>
        </TabsList>

        <TabsContent value="follow-ups" className="mt-4">
          <FollowUpQueue />
        </TabsContent>

        <TabsContent value="sent" className="mt-4">
          <SentList />
        </TabsContent>
      </Tabs>
    </div>
  )
}
