import { requireOrgOrRedirect } from '@/lib/supabase/guards'
import { syncOrgWorkState } from '@/lib/follow-up-engine/sync'
import { priorityRank, isClientPaused, isSnoozed, effectivePriority } from '@/lib/follow-up-engine/engine'
import { heldDaysInfo } from '@/lib/follow-up-engine/contact-frequency'
import { getGoodPayerByClient } from '@/lib/follow-up-engine/good-payer'
import { formatCurrency, formatDate } from '@/lib/utils'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { EmptyState } from '@/components/shared/empty-state'
import { FollowUpActions } from '@/components/follow-ups/follow-up-actions'
import { ResumeClientButton } from '@/components/clients/pause-client-dialog'
import { UnsnoozeButton } from '@/components/follow-ups/snooze-item-dialog'
import { SnoozeHistory, type SnoozeHistoryEntry } from '@/components/follow-ups/snooze-history'
import { Bell, Receipt, FileText, Ghost, CalendarClock } from 'lucide-react'
import type { Priority } from '@/types/database'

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
  priority?: Priority | null
} | null

type JoinedProposal = { title: string; amount: number; currency: string; priority?: Priority | null } | null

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

/**
 * The follow-up working queue, rendered inside the Inbox "Follow-ups" tab.
 * Behavior is unchanged from the old /follow-ups page — same sync, fetch,
 * escalation-on-resurface, and active/snoozed/paused grouping — just without the
 * page-level <h1> (the Inbox page owns that).
 */
export async function FollowUpQueue() {
  const { supabase, org } = await requireOrgOrRedirect('/onboarding')

  // Bring overdue status & priorities up to date before fetching what we show.
  // This also refreshes each invoice/proposal's live priority, which the
  // escalation-on-resurface logic below reads from the join.
  await syncOrgWorkState(supabase, org.id)

  const { data } = await supabase
    .from('follow_up_events')
    .select(`
      *,
      client:clients(company_name, contact_name, email, last_contact_date, paused_until, pause_reason),
      invoice:invoices(invoice_number, amount, amount_paid, due_date, payment_link, currency, priority),
      proposal:proposals(title, amount, currency, priority)
    `)
    .eq('organization_id', org.id)
    .eq('status', 'pending')
    .order('due_date', { ascending: true })

  const followUps = data ?? []

  // Escalation-on-resurface: an item that was snoozed must reappear at whatever
  // priority it climbed to while away. The event's own priority is a frozen
  // snapshot; the joined invoice/proposal priority is live (syncOrgWorkState just
  // refreshed it). Show the higher of the two for items that have ever been
  // snoozed; everything else keeps its stored priority. Threaded through both the
  // sort and the action cluster (which drives the priority selector + email tone).
  const effectiveById = new Map<string, Priority>()
  for (const fu of followUps) {
    const invoice = fu.invoice as unknown as JoinedInvoice
    const proposal = fu.proposal as unknown as JoinedProposal
    const livePriority = (invoice?.priority ?? proposal?.priority ?? null) as Priority | null
    effectiveById.set(fu.id, effectivePriority(fu.priority, fu.snoozed_until != null, livePriority))
  }

  // Snooze history (snooze/unsnooze events) for any item that has ever been
  // snoozed — keyed on the follow-up event so it works for invoice-, proposal-,
  // and ghosted-backed items alike.
  const snoozedItemIds = followUps.filter((fu) => fu.snoozed_at).map((fu) => fu.id)
  const historyByItem = new Map<string, SnoozeHistoryEntry[]>()
  if (snoozedItemIds.length > 0) {
    const { data: acts } = await supabase
      .from('activities')
      .select('id, type, entity_id, metadata, created_at')
      .eq('organization_id', org.id)
      .eq('entity_type', 'follow_up')
      .in('type', ['followup_snoozed', 'followup_unsnoozed'])
      .in('entity_id', snoozedItemIds)
      .order('created_at', { ascending: false })
    for (const a of acts ?? []) {
      const meta = a.metadata as { snoozed_until?: string; preset?: string } | null
      const key = a.entity_id as string
      const list = historyByItem.get(key) ?? []
      list.push({
        id: a.id,
        kind: a.type === 'followup_snoozed' ? 'snoozed' : 'unsnoozed',
        label: meta?.preset ?? null,
        snoozedUntil: meta?.snoozed_until ?? null,
        at: a.created_at,
      })
      historyByItem.set(key, list)
    }
  }

  // Grouping precedence: a paused client wins (all its items sit in the muted
  // Paused group), then per-item snooze, then the working queue. Snoozed items
  // resurface automatically once snoozed_until passes — a read-time check.
  const paused = followUps.filter((fu) => isClientPaused((fu.client as unknown as JoinedClient)?.paused_until))
  const notPaused = followUps.filter((fu) => !isClientPaused((fu.client as unknown as JoinedClient)?.paused_until))
  const snoozed = notPaused.filter((fu) => isSnoozed(fu.snoozed_until))
  const active = notPaused
    .filter((fu) => !isSnoozed(fu.snoozed_until))
    // Rank by effective (escalated) priority; stable sort keeps due-date order
    // within a level.
    .sort((a, b) => priorityRank(effectiveById.get(b.id)!) - priorityRank(effectiveById.get(a.id)!))

  // Good-payer info drives the relationship-aware tone warning — one batched
  // query for all clients in the visible queue.
  const goodPayerMap = await getGoodPayerByClient(
    supabase,
    org.id,
    active.map((fu) => fu.client_id).filter((id): id is string => !!id)
  )

  return (
    <div className="space-y-6">
      <p className="text-muted-foreground text-sm">
        {active.length} pending follow-up{active.length !== 1 ? 's' : ''}
        {snoozed.length > 0 && ` · ${snoozed.length} snoozed`}
        {paused.length > 0 && ` · ${paused.length} paused`}
      </p>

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
            const effective = effectiveById.get(fu.id)!
            // A non-null snoozed_until on an item in the active list means it was
            // snoozed and has since resurfaced.
            const resurfaced = fu.snoozed_until != null
            const history = historyByItem.get(fu.id) ?? []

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
                          {resurfaced && (
                            <Badge variant="secondary">
                              Snoozed on {formatDate(fu.snoozed_at)}
                            </Badge>
                          )}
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
                        {history.length > 0 && <SnoozeHistory entries={history} />}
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
                        priority={effective}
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

      {snoozed.length > 0 && (
        <div className="space-y-3 pt-2">
          <h2 className="text-sm font-medium text-muted-foreground">Snoozed ({snoozed.length})</h2>
          {snoozed.map((fu) => {
            const client = fu.client as unknown as JoinedClient
            const invoice = fu.invoice as unknown as JoinedInvoice
            const proposal = fu.proposal as unknown as JoinedProposal
            const Icon = typeIcon[fu.type as keyof typeof typeIcon] ?? Bell
            const history = historyByItem.get(fu.id) ?? []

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
                            Snoozed until {formatDate(fu.snoozed_until)}
                          </Badge>
                        </div>
                        <div className="font-medium mt-0.5">
                          {client?.company_name ?? 'Unknown client'}
                        </div>
                        <div className="text-sm text-muted-foreground mt-0.5">
                          {invoice && <>Invoice #{invoice.invoice_number}</>}
                          {proposal && <>{proposal.title}</>}
                        </div>
                        {history.length > 0 && <SnoozeHistory entries={history} />}
                      </div>
                    </div>

                    <div className="shrink-0">
                      <UnsnoozeButton followUpId={fu.id} />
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
