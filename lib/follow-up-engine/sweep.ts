import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, RecurringSchedule } from '@/types/database'
import { invoiceNeedsFollowUp, proposalNeedsFollowUp } from './engine'
import { generateDueInvoices } from './recurring'
import { syncInvoiceStatusAndPriority, syncProposalStatusAndPriority } from './sync'

export interface SweepResult {
  created: number
  updated: number
  generated: number
}

/**
 * The per-org follow-up sweep: refresh statuses/priorities and queue any new
 * reminders that are due. Shared by the daily cron (all orgs, service-role
 * client, includeRecurring) and the manual "run engine" action (one org,
 * session client). Kept free of any next/* imports so tests can call it
 * directly with a service-role client scoped to a single org.
 *
 * Paused clients (paused_until in the future) get no new follow-ups of any
 * type — status/priority still refresh, and their existing pending items are
 * hidden in the UI, not deleted, so they resurface automatically on expiry.
 * Clients flagged do_not_chase are suppressed the same way (permanently, until
 * the flag is cleared).
 */
export async function sweepOrg(
  supabase: SupabaseClient<Database>,
  orgId: string,
  opts: { includeRecurring?: boolean } = {}
): Promise<SweepResult> {
  const now = new Date().toISOString()
  let created = 0
  let updated = 0
  let generated = 0

  // Clients we won't queue anything new for: on an active pause OR flagged
  // "do not chase". Status/priority still refresh either way. (Do-not-chase
  // additionally has its pending items cancelled at toggle time — see
  // setDoNotChaseAction — so it stops chasing immediately, not just next sweep.)
  // Two separate queries unioned, not one .or() filter: the errors are ignored
  // below, so a silently-rejected combined filter would empty the set and
  // re-chase everyone — including already-paused clients.
  const [{ data: pausedRows }, { data: doNotChaseRows }, { data: optedOutRows }] = await Promise.all([
    supabase.from('clients').select('id').eq('organization_id', orgId).gt('paused_until', now),
    supabase.from('clients').select('id').eq('organization_id', orgId).eq('do_not_chase', true),
    supabase.from('clients').select('id').eq('organization_id', orgId).eq('marketing_opted_out', true),
  ])
  const suppressedClientIds = new Set([
    ...(pausedRows ?? []).map((c) => c.id),
    ...(doNotChaseRows ?? []).map((c) => c.id),
  ])
  // Separate from suppressedClientIds: a marketing opt-out silences only
  // COMMERCIAL follow-ups (proposal nudges). Invoice reminders are transactional
  // and keep flowing to these clients. (The sweep never queues ghosted_checkin;
  // those are drafted ad hoc and gated at send time.)
  const marketingOptedOutClientIds = new Set((optedOutRows ?? []).map((c) => c.id))

  // 1) Recurring schedules → generate invoices that are (about to be) due.
  if (opts.includeRecurring) {
    const { data: schedules } = await supabase
      .from('recurring_schedules')
      .select('*')
      .eq('organization_id', orgId)
      .eq('status', 'active')

    for (const schedule of schedules ?? []) {
      const result = await generateDueInvoices(supabase, schedule as RecurringSchedule)
      generated += result.generated
    }
  }

  // 2) Invoices → escalate priorities, mark overdue, queue reminders.
  const [{ data: invoices }, { data: proposals }] = await Promise.all([
    supabase
      .from('invoices')
      .select('*')
      .eq('organization_id', orgId)
      .in('status', ['sent', 'overdue', 'partially_paid']),
    supabase
      .from('proposals')
      .select('*')
      .eq('organization_id', orgId)
      .in('status', ['sent', 'viewed', 'follow_up_due']),
  ])

  for (const invoice of invoices ?? []) {
    const { status: newStatus, priority: newPriority, changed } = await syncInvoiceStatusAndPriority(supabase, invoice)
    if (changed) updated++

    if (newStatus === 'overdue' && invoice.status !== 'overdue') {
      // A pending "upcoming payment" heads-up is moot once the payment is
      // missed — retire it so the overdue reminder replaces it.
      await supabase
        .from('follow_up_events')
        .update({ status: 'skipped', notes: 'Superseded: payment became overdue' })
        .eq('invoice_id', invoice.id)
        .eq('type', 'payment_upcoming')
        .eq('status', 'pending')
    }

    if (suppressedClientIds.has(invoice.client_id)) continue

    if (invoiceNeedsFollowUp(invoice.due_date, invoice.status, invoice.last_reminder_date)) {
      const { data: existing } = await supabase
        .from('follow_up_events')
        .select('id')
        .eq('invoice_id', invoice.id)
        .eq('type', 'invoice_reminder')
        .eq('status', 'pending')
        .maybeSingle()

      if (!existing) {
        await supabase.from('follow_up_events').insert({
          organization_id: orgId,
          client_id: invoice.client_id,
          invoice_id: invoice.id,
          type: 'invoice_reminder',
          status: 'pending',
          priority: newPriority,
          due_date: now,
        })
        created++
      }
    }
  }

  // 3) Proposals → escalate stale ones and queue follow-ups.
  for (const proposal of proposals ?? []) {
    const { priority: newPriority, changed } = await syncProposalStatusAndPriority(supabase, proposal)
    if (changed) updated++

    if (suppressedClientIds.has(proposal.client_id)) continue
    // Proposal follow-ups are commercial email — never queue them for a client
    // who unsubscribed from marketing.
    if (marketingOptedOutClientIds.has(proposal.client_id)) continue

    if (proposalNeedsFollowUp(proposal.sent_date, proposal.status, proposal.last_follow_up_date, proposal.follow_up_cadence_days)) {
      const { data: existing } = await supabase
        .from('follow_up_events')
        .select('id')
        .eq('proposal_id', proposal.id)
        .eq('type', 'proposal_followup')
        .eq('status', 'pending')
        .maybeSingle()

      if (!existing) {
        await supabase.from('follow_up_events').insert({
          organization_id: orgId,
          client_id: proposal.client_id,
          proposal_id: proposal.id,
          type: 'proposal_followup',
          status: 'pending',
          priority: newPriority,
          due_date: now,
        })
        created++
      }
    }
  }

  return { created, updated, generated }
}
