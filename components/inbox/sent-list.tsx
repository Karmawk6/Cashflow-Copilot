import { requireOrgOrRedirect } from '@/lib/supabase/guards'
import { formatDate } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/shared/empty-state'
import { Send } from 'lucide-react'

type SentMeta = { to?: string; subject?: string; via?: string; demo?: boolean } | null

/**
 * The Inbox "Sent" tab: emails already sent to clients, read from the activity
 * log (type = 'email_sent') — no dedicated messages table. Shows recipient,
 * subject, when, and how it went out. This gives the Inbox its send-history view
 * without a migration; it is not a two-way thread (client replies land in the
 * user's own email, not here).
 */
export async function SentList() {
  const { supabase, org } = await requireOrgOrRedirect('/onboarding')

  const { data } = await supabase
    .from('activities')
    .select('id, description, metadata, created_at')
    .eq('organization_id', org.id)
    .eq('type', 'email_sent')
    .order('created_at', { ascending: false })
    .limit(100)

  const sent = data ?? []

  if (sent.length === 0) {
    return (
      <EmptyState
        icon={Send}
        title="No sent emails yet"
        description="Emails you send to clients — from a follow-up or the Draft email button — will show up here."
      />
    )
  }

  return (
    <div className="space-y-2">
      {sent.map((a) => {
        const meta = a.metadata as SentMeta
        const to = meta?.to ?? '—'
        const subject = meta?.subject ?? a.description
        return (
          <Card key={a.id}>
            <CardContent className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="font-medium truncate">{subject}</div>
                  <div className="text-sm text-muted-foreground mt-0.5 truncate">To {to}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {meta?.demo ? (
                    <Badge variant="secondary">Demo — not delivered</Badge>
                  ) : meta?.via === 'gmail' ? (
                    <Badge variant="secondary">via Gmail</Badge>
                  ) : null}
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{formatDate(a.created_at)}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        )
      })}
    </div>
  )
}
