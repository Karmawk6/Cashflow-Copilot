import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, InvoiceStatus } from '@/types/database'
import { isPastDue, isSnoozed } from './engine'
import { renderDigestEmail } from '@/lib/email/digest-template'
import { sendEmail } from '@/lib/email/send'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const STALE_CAP = 5

// =============================================================================
// PURE DIGEST COMPUTATION
// Takes already-fetched rows and returns the numbers the Monday email shows.
// Kept pure (no I/O, no next/* imports) so it can be unit-tested directly, the
// same split as computeDashboardSummary in engine.ts.
// =============================================================================

export interface WeeklyDigestInput {
  invoices: Array<{ amount: number; amount_paid: number; due_date: string; status: InvoiceStatus; paid_at: string | null }>
  /** Follow-up outcome activities (any window — this filters to the last 7 days). */
  activities: Array<{ type: string; created_at: string }>
  /** Pending follow-up events currently in the queue. */
  pendingFollowUps: Array<{ client_id: string | null; due_date: string | null; created_at: string; snoozed_until?: string | null }>
  /** company_name by client id, for naming stale queue items. */
  clientNamesById: Record<string, string>
  now?: Date
}

export interface WeeklyDigest {
  collectedSum: number
  collectedCount: number
  outstandingTotal: number
  overdueTotal: number
  followUpsCompleted: number
  followUpsSkipped: number
  /** Names of pending items older than 7 days, capped at STALE_CAP. */
  staleQueueItems: string[]
  /** How many stale items beyond the cap ("…and N more"). */
  staleOverflow: number
  todaysQueueCount: number
}

const UNPAID_STATUSES: InvoiceStatus[] = ['sent', 'overdue', 'partially_paid']

export function computeWeeklyDigest({
  invoices,
  activities,
  pendingFollowUps,
  clientNamesById,
  now = new Date(),
}: WeeklyDigestInput): WeeklyDigest {
  const weekAgo = new Date(now.getTime() - WEEK_MS)

  // Snoozed items are deliberately out of the working queue — they must not be
  // named as stale or counted as due today (they'd otherwise be emailed on
  // Monday, contradicting "snoozed = off my plate"). Same exclusion the
  // dashboard count applies.
  const queue = pendingFollowUps.filter((f) => !isSnoozed(f.snoozed_until, now))

  // Collected = invoices marked paid within the last 7 days (paid_at is stamped
  // only on the transition into 'paid', so this is fully-paid invoices).
  const collected = invoices.filter(
    (i) => i.status === 'paid' && i.paid_at != null && new Date(i.paid_at) >= weekAgo
  )
  const collectedSum = collected.reduce((sum, i) => sum + i.amount_paid, 0)

  // Outstanding / overdue mirror computeDashboardSummary's definitions.
  const unpaid = invoices.filter((i) => UNPAID_STATUSES.includes(i.status))
  const outstandingTotal = unpaid.reduce((sum, i) => sum + (i.amount - i.amount_paid), 0)
  const overdueTotal = unpaid
    .filter((i) => isPastDue(i.due_date, now))
    .reduce((sum, i) => sum + (i.amount - i.amount_paid), 0)

  // Follow-up outcomes last week — apples-to-apples from the activities log.
  const recent = activities.filter((a) => new Date(a.created_at) >= weekAgo)
  const followUpsCompleted = recent.filter((a) => a.type === 'followup_completed').length
  const followUpsSkipped = recent.filter((a) => a.type === 'followup_skipped').length

  // Stale queue = pending items created more than 7 days ago. Name them (cap 5).
  const stale = queue
    .filter((f) => new Date(f.created_at) < weekAgo)
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
  const staleNames = stale.map((f) => (f.client_id && clientNamesById[f.client_id]) || 'A client')
  const staleQueueItems = staleNames.slice(0, STALE_CAP)
  const staleOverflow = Math.max(0, staleNames.length - STALE_CAP)

  // Today's queue = pending items due now or earlier.
  const todaysQueueCount = queue.filter(
    (f) => f.due_date != null && new Date(f.due_date) <= now
  ).length

  return {
    collectedSum,
    collectedCount: collected.length,
    outstandingTotal,
    overdueTotal,
    followUpsCompleted,
    followUpsSkipped,
    staleQueueItems,
    staleOverflow,
    todaysQueueCount,
  }
}

// =============================================================================
// PER-ORG ORCHESTRATOR (I/O)
// Reads the org's rows, computes the digest, and emails every opted-in member.
// Mirrors sweepOrg: shared by the weekly cron (all orgs, service-role client)
// and callable directly in tests with a service-role client scoped to one org.
// Returns what it did so the cron can aggregate and tests can assert.
// =============================================================================

export interface DigestSendResult {
  /** Skipped because the workspace has never had any clients/invoices/proposals. */
  empty: boolean
  /** Member emails the digest was sent to (opted-in members). */
  recipients: string[]
}

export async function sendWeeklyDigestForOrg(
  supabase: SupabaseClient<Database>,
  org: { id: string; name: string },
  opts: { appUrl: string; now?: Date } = { appUrl: 'https://duebird.io' }
): Promise<DigestSendResult> {
  const now = opts.now ?? new Date()

  // Empty-workspace guard: never email a summary for a workspace that has never
  // had any activity. A positive "has something" signal across the three
  // entities a digest could ever report on.
  const [clientCount, invoiceCount, proposalCount] = await Promise.all([
    supabase.from('clients').select('id', { count: 'exact', head: true }).eq('organization_id', org.id),
    supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('organization_id', org.id),
    supabase.from('proposals').select('id', { count: 'exact', head: true }).eq('organization_id', org.id),
  ])
  if ((clientCount.count ?? 0) === 0 && (invoiceCount.count ?? 0) === 0 && (proposalCount.count ?? 0) === 0) {
    return { empty: true, recipients: [] }
  }

  const weekAgoIso = new Date(now.getTime() - WEEK_MS).toISOString()

  const [{ data: invoices }, { data: activities }, { data: pending }, { data: clients }, { data: members }] =
    await Promise.all([
      supabase
        .from('invoices')
        .select('amount, amount_paid, due_date, status, paid_at')
        .eq('organization_id', org.id),
      supabase
        .from('activities')
        .select('type, created_at')
        .eq('organization_id', org.id)
        .in('type', ['followup_completed', 'followup_skipped'])
        .gte('created_at', weekAgoIso),
      supabase
        .from('follow_up_events')
        .select('client_id, due_date, created_at, snoozed_until')
        .eq('organization_id', org.id)
        .eq('status', 'pending'),
      supabase.from('clients').select('id, company_name').eq('organization_id', org.id),
      supabase
        .from('profiles')
        .select('email')
        .eq('organization_id', org.id)
        .eq('weekly_digest_opt_in', true),
    ])

  const clientNamesById: Record<string, string> = {}
  for (const c of clients ?? []) clientNamesById[c.id] = c.company_name

  const digest = computeWeeklyDigest({
    invoices: (invoices ?? []) as WeeklyDigestInput['invoices'],
    activities: activities ?? [],
    pendingFollowUps: pending ?? [],
    clientNamesById,
    now,
  })

  const { subject, body } = renderDigestEmail({ orgName: org.name, digest, appUrl: opts.appUrl })

  const recipients: string[] = []
  for (const member of members ?? []) {
    if (!member.email) continue
    try {
      await sendEmail({ to: member.email, subject, body })
      recipients.push(member.email)
    } catch (err) {
      // Best-effort per member: one bad address never aborts the workspace run.
      console.error(`Weekly digest send failed for ${member.email} (org ${org.id}):`, err)
    }
  }

  return { empty: false, recipients }
}
