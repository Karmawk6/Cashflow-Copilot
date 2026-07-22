import { requireOrgOrRedirect } from '@/lib/supabase/guards'
import { syncOrgWorkState } from '@/lib/follow-up-engine/sync'
import { priorityRank, isClientPaused } from '@/lib/follow-up-engine/engine'
import { heldDaysInfo } from '@/lib/follow-up-engine/contact-frequency'
import { getGoodPayerByClient } from '@/lib/follow-up-engine/good-payer'
import { formatCurrency, formatDate } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/shared/empty-state'
import { FollowUpActions } from '@/components/follow-ups/follow-up-actions'
import { ResumeClientButton } from '@/components/clients/pause-client-dialog'
import { Bell, Receipt, FileText, Ghost, CalendarClock } from 'lucide-react'

export const metadata = { title: 'Follow-Ups' }

type JoinedClient = {
  company_name: string
  contact_name?: string | null
  email?: string | null
  last_contact_date?: string | null
  paused_until?: string | null
  pause_reason?: string | null
} | null

type JoinedInvoice = {
  invoice_number: string
  amount: number
  amount_paid: number
  due_date: string
  payment_link?: string | null
  currency: string
} | null

type JoinedProposal = { title: string; amount: number; currency: string } | null

const typeIcon = {
  invoice_reminder: Receipt,
  proposal_followup: FileText,
  ghosted_checkin: Ghost,
  payment_upcoming: CalendarClock,
}

const typeLabel = {
  invoice_reminder: 'Invoice Reminder',
  proposal_followup: 'Proposal Follow-Up',
  ghosted_checkin: 'Check-In',
  payment_upcoming: 'Upcoming Payment',
}

export default async function FollowUpsPage() {
  const { supabase, org } = await requireOrgOrRedirect('/onboarding')

  // Bring overdue status & priorities up to date before fetching what we show
  await syncOrgWorkState(supabase, org.id)

  const { data } = await supabase
    .from('follow_up_events')
    .select(`
      *,
      client:clients(company_name, contact_name, email, last_contact_date, paused_until, pause_reason),
      invoice:invoices(invoice_number, amount, amount_paid, due_date, payment_link, currency),
      proposal:proposals(title, amount, currency)
    `)
    .eq('organization_id', org.id)
    .eq('status', 'pending')
    .order('due_date', { ascending: true })

  // priority is a text column, so SQL ordering is alphabetical (critical
  // would sort last) — rank it here instead. Stable sort keeps the
  // due-date order within each priority level.
  const followUps = (data ?? []).sort((a, b) => priorityRank(b.priority) - priorityRank(a.priority))

  // A paused client's items are hidden from the working queue and shown in a
  // muted group; they resurface automatically once the pause date passes.
  const active = followUps.filter((fu) => !isClientPaused((fu.client as unknown as JoinedClient)?.paused_until))
  const paused = followUps.filter((fu) => isClientPaused((fu.client as unknown as JoinedClient)?.paused_until))

  // Good-payer info drives the relationship-aware tone warning — one batched
  // query for all clients in the visible queue.
  const goodPayerMap = await getGoodPayerByClient(
    supabase,
    org.id,
    active.map((fu) => fu.client_id).filter((id): id is string => !!id)
  )

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Follow-Ups</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {active.length} pending follow-up{active.length !== 1 ? 's' : ''}
            {paused.length > 0 && ` · ${paused.length} paused`}
          </p>
        </div>
      </div>

      {active.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="All caught up!"
          description="No follow-ups pending right now. The system will automatically detect new items that need attention."
        />
      ) : (
        <div className="space-y-3">
          {active.map((fu) => {
            const client = fu.client as unknown as JoinedClient
            const invoice = fu.invoice as unknown as JoinedInvoice
            const proposal = fu.proposal as unknown as JoinedProposal
            const Icon = typeIcon[fu.type as keyof typeof typeIcon] ?? Bell
            // Partial payments must chase the remaining balance, never the
            // original full amount.
            const outstanding = invoice ? invoice.amount - invoice.amount_paid : proposal?.amount
            // Contact-frequency guardrail: muted "held" state when this client
            // was emailed within the workspace's minimum window.
            const held = heldDaysInfo(client?.last_contact_date, org.min_days_between_contacts)
            const isHeld = held?.held ?? false
            const gp = fu.client_id ? goodPayerMap.get(fu.client_id) : undefined
            const goodPayer = gp?.isGoodPayer ? { onTimeStreak: gp.onTimeStreak } : null

            return (
              <Card key={fu.id} className={`border-l-4 ${isHeld ? 'border-l-warning opacity-60' : 'border-l-primary'}`}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className={`mt-0.5 flex h-8 w-8 items-center justify-center rounded-full shrink-0 ${isHeld ? 'bg-warning/10' : 'bg-primary/10'}`}>
                        <Icon className={`h-4 w-4 ${isHeld ? 'text-warning' : 'text-primary'}`} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-medium text-muted-foreground">
                            {typeLabel[fu.type as keyof typeof typeLabel]}
                          </span>
                          {isHeld && (
                            <Badge variant="warning">
                              Held — contacted {held!.daysSince}d ago
                            </Badge>
                          )}
                        </div>
                        <div className="font-medium mt-0.5">
                          {client?.company_name ?? 'Unknown client'}
                        </div>
                        <div className="text-sm text-muted-foreground mt-0.5">
                          {invoice && <>Invoice #{invoice.invoice_number} — {formatCurrency(outstanding ?? 0, invoice.currency)}</>}
                          {proposal && <>{proposal.title} — {formatCurrency(proposal.amount, proposal.currency)}</>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <FollowUpActions
                        followUpId={fu.id}
                        clientName={client?.company_name ?? ''}
                        contactName={client?.contact_name}
                        clientEmail={client?.email}
                        clientId={fu.client_id ?? undefined}
                        invoiceId={fu.invoice_id ?? undefined}
                        proposalId={fu.proposal_id ?? undefined}
                        heldDaysAgo={isHeld ? held!.daysSince : undefined}
                        goodPayer={goodPayer}
                        type={fu.type as 'invoice_reminder' | 'proposal_followup' | 'ghosted_checkin' | 'payment_upcoming'}
                        priority={fu.priority}
                        amount={outstanding}
                        currency={invoice?.currency ?? proposal?.currency}
                        invoiceNumber={invoice?.invoice_number}
                        proposalTitle={proposal?.title}
                        dueDate={invoice?.due_date}
                        paymentLink={invoice?.payment_link}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {paused.length > 0 && (
        <div className="space-y-3 pt-2">
          <h2 className="text-sm font-medium text-muted-foreground">Paused ({paused.length})</h2>
          {paused.map((fu) => {
            const client = fu.client as unknown as JoinedClient
            const invoice = fu.invoice as unknown as JoinedInvoice
            const proposal = fu.proposal as unknown as JoinedProposal
            const Icon = typeIcon[fu.type as keyof typeof typeIcon] ?? Bell

            return (
              <Card key={fu.id} className="border-l-4 border-l-muted opacity-70">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-muted shrink-0">
                        <Icon className="h-4 w-4 text-muted-foreground" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-medium text-muted-foreground">
                            {typeLabel[fu.type as keyof typeof typeLabel]}
                          </span>
                          <Badge variant="secondary">
                            Paused until {formatDate(client?.paused_until)}
                          </Badge>
                        </div>
                        <div className="font-medium mt-0.5">
                          {client?.company_name ?? 'Unknown client'}
                        </div>
                        <div className="text-sm text-muted-foreground mt-0.5">
                          {invoice && <>Invoice #{invoice.invoice_number}</>}
                          {proposal && <>{proposal.title}</>}
                          {client?.pause_reason && <> · {client.pause_reason}</>}
                        </div>
                      </div>
                    </div>

                    {fu.client_id && (
                      <div className="shrink-0">
                        <ResumeClientButton clientId={fu.client_id} clientName={client?.company_name ?? 'this client'} />
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
