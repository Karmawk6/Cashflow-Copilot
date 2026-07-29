import { test, expect } from '@playwright/test'
import { admin, orgId, ownerId, IS_REMOTE_TARGET, createClientRow, uniqueEmail } from './helpers/app'
import { computeWeeklyDigest, sendWeeklyDigestForOrg } from '@/lib/follow-up-engine/digest'

// Item 13 acceptance. The math is proven by a pure unit check; the orchestrator
// is exercised against the throwaway org to prove opt-out filtering and the
// empty-workspace skip. Sends run in demo mode — nothing is delivered.
test.describe.configure({ mode: 'serial' })

// Belt-and-suspenders: force sendEmail's demo short-circuit in the test runner
// process too (the webServer already runs with RESEND_API_KEY empty).
test.beforeAll(() => {
  process.env.RESEND_API_KEY = ''
})

test.describe('weekly digest (item 13)', () => {
  test('computeWeeklyDigest sums, counts, and caps the queue exactly', () => {
    const now = new Date('2026-07-27T12:00:00Z')
    const iso = (d: string) => new Date(d).toISOString()

    const digest = computeWeeklyDigest({
      now,
      invoices: [
        // collected in the last 7 days
        { amount: 500, amount_paid: 500, due_date: '2026-07-20', status: 'paid', paid_at: iso('2026-07-24') },
        // paid, but more than 7 days ago → not counted as "collected this week"
        { amount: 300, amount_paid: 300, due_date: '2026-06-30', status: 'paid', paid_at: iso('2026-07-01') },
        // outstanding, not yet due
        { amount: 1000, amount_paid: 0, due_date: '2026-07-30', status: 'sent', paid_at: null },
        // overdue, partially paid → outstanding 600, all of it overdue
        { amount: 800, amount_paid: 200, due_date: '2026-07-10', status: 'overdue', paid_at: null },
      ],
      activities: [
        { type: 'followup_completed', created_at: iso('2026-07-25') },
        { type: 'followup_completed', created_at: iso('2026-07-22') },
        { type: 'followup_skipped', created_at: iso('2026-07-23') },
        { type: 'email_sent', created_at: iso('2026-07-24') }, // not a follow-up outcome
        { type: 'followup_completed', created_at: iso('2026-07-01') }, // older than 7 days
      ],
      pendingFollowUps: [
        // six stale items (created > 7 days ago) → names cap at 5, overflow 1
        { client_id: 'c1', due_date: null, created_at: iso('2026-07-10') },
        { client_id: 'c2', due_date: null, created_at: iso('2026-07-11') },
        { client_id: 'c3', due_date: null, created_at: iso('2026-07-12') },
        { client_id: 'c4', due_date: null, created_at: iso('2026-07-13') },
        { client_id: 'c5', due_date: null, created_at: iso('2026-07-14') },
        { client_id: 'unknown', due_date: null, created_at: iso('2026-07-15') },
        // two fresh items due today → today's queue = 2
        { client_id: 'c1', due_date: iso('2026-07-27'), created_at: iso('2026-07-26') },
        { client_id: 'c2', due_date: iso('2026-07-26'), created_at: iso('2026-07-26') },
        // snoozed item: stale AND due today, but out on snooze → must be excluded
        // from both the stale names/overflow and today's count (Item 15). If it
        // leaked through, staleOverflow would be 2 and todaysQueueCount 3.
        { client_id: 'c3', due_date: iso('2026-07-27'), created_at: iso('2026-07-09'), snoozed_until: iso('2026-08-01') },
      ],
      clientNamesById: { c1: 'Acme', c2: 'Beta', c3: 'Gamma', c4: 'Delta', c5: 'Epsilon' },
    })

    expect(digest.collectedSum).toBe(500)
    expect(digest.collectedCount).toBe(1)
    expect(digest.outstandingTotal).toBe(1600)
    expect(digest.overdueTotal).toBe(600)
    expect(digest.followUpsCompleted).toBe(2)
    expect(digest.followUpsSkipped).toBe(1)
    expect(digest.staleQueueItems).toEqual(['Acme', 'Beta', 'Gamma', 'Delta', 'Epsilon'])
    expect(digest.staleOverflow).toBe(1)
    expect(digest.todaysQueueCount).toBe(2)
  })

  test.describe('orchestrator', () => {
    test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

    test('skips an empty workspace (no clients, invoices, or proposals)', async () => {
      const { data: emptyOrg } = await admin
        .from('organizations')
        .insert({ name: 'E2E empty — safe to delete', slug: `e2e-empty-${Date.now()}`, owner_id: ownerId() })
        .select('id')
        .single()
      if (!emptyOrg) throw new Error('failed to create empty org')
      try {
        const result = await sendWeeklyDigestForOrg(admin, { id: emptyOrg.id, name: 'Empty' }, { appUrl: 'https://duebird.io' })
        expect(result.empty).toBe(true)
        expect(result.recipients).toEqual([])
      } finally {
        await admin.from('organizations').delete().eq('id', emptyOrg.id)
      }
    })

    test('emails opted-in members and excludes opted-out ones', async () => {
      // Guarantee the workspace is non-empty regardless of test order.
      await createClientRow({ company_name: 'Digest Co', email: uniqueEmail('digest') })
      const { data: owner } = await admin.from('profiles').select('email').eq('id', ownerId()).single()
      const ownerEmail = owner?.email ?? ''

      // Owner is opted in by default → receives the digest.
      const first = await sendWeeklyDigestForOrg(admin, { id: orgId(), name: 'E2E' }, { appUrl: 'https://duebird.io' })
      expect(first.empty).toBe(false)
      expect(first.recipients).toContain(ownerEmail)

      // Opt the owner out → excluded from the next run.
      await admin.from('profiles').update({ weekly_digest_opt_in: false }).eq('id', ownerId())
      try {
        const second = await sendWeeklyDigestForOrg(admin, { id: orgId(), name: 'E2E' }, { appUrl: 'https://duebird.io' })
        expect(second.recipients).not.toContain(ownerEmail)
      } finally {
        await admin.from('profiles').update({ weekly_digest_opt_in: true }).eq('id', ownerId())
      }
    })
  })
})
