import { test, expect } from '@playwright/test'
import { sweepOrg } from '@/lib/follow-up-engine/sweep'
import {
  admin,
  orgId,
  ownerId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
  runSweep,
  pendingFollowUps,
  activitiesByType,
  setOrgSetting,
  dateDaysAgo,
} from './helpers/app'

// Item 12 acceptance: flag a client "do not chase" and verify ALL automated
// follow-up queueing stops (existing items cancelled, no new ones generated),
// while recurring invoices keep generating. Mutates app data — local demo only.
test.describe.configure({ mode: 'serial' })

test.describe('do not chase (item 12)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  let clientId: string
  let invoiceId: string
  let scheduleId: string

  test.beforeAll(async () => {
    // Isolate from the contact-frequency guardrail (item 6).
    await setOrgSetting({ min_days_between_contacts: 0 })
    const client = await createClientRow({ company_name: 'DoNotChase Co' })
    clientId = client.id
    const invoice = await createInvoiceRow(clientId, { due_date: dateDaysAgo(10), status: 'sent' })
    invoiceId = invoice.id
  })

  test.afterAll(async () => {
    if (scheduleId) await admin.from('recurring_schedules').delete().eq('id', scheduleId)
    await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', clientId)
    await admin.from('invoices').delete().eq('organization_id', orgId()).eq('client_id', clientId)
    await admin.from('clients').delete().eq('id', clientId)
  })

  test('enabling cancels queued items, blocks new ones, and is audit-logged', async ({ page }) => {
    // Sweep queues one reminder for the overdue invoice.
    await runSweep()
    expect((await pendingFollowUps({ invoiceId })).length).toBe(1)

    // Turn on "do not chase" from the client detail page (confirmation dialog).
    await page.goto(`/clients/${clientId}`)
    await page.getByRole('button', { name: /do not chase/i }).click()
    await page.getByRole('button', { name: /stop automated follow-ups/i }).click()
    await expect(page.getByText('Automated follow-ups stopped for DoNotChase Co')).toBeVisible()

    // Flag is persisted.
    const { data: refreshed } = await admin.from('clients').select('do_not_chase').eq('id', clientId).single()
    expect(refreshed?.do_not_chase).toBe(true)

    // The already-queued reminder was cancelled (skipped), not left pending.
    expect((await pendingFollowUps({ invoiceId })).length).toBe(0)
    const { data: skipped } = await admin
      .from('follow_up_events')
      .select('status, notes')
      .eq('invoice_id', invoiceId)
      .single()
    expect(skipped?.status).toBe('skipped')

    // Enabling is audit-logged with the acting user.
    const log = await activitiesByType('do_not_chase_enabled', clientId)
    expect(log.length).toBeGreaterThanOrEqual(1)
    expect(log[0].user_id).toBe(ownerId())

    // A fresh sweep queues nothing new for this client.
    await runSweep()
    expect((await pendingFollowUps({ clientId })).length).toBe(0)
  })

  test('recurring invoices still generate, but the payment reminder is suppressed', async ({ page }) => {
    // A schedule due today with a pre-due reminder window. do_not_chase is on
    // from the previous test.
    const schedule = await admin
      .from('recurring_schedules')
      .insert({
        organization_id: orgId(),
        client_id: clientId,
        title: 'Monthly retainer',
        kind: 'retainer',
        amount: 500,
        currency: 'USD',
        frequency: 'monthly',
        next_due_date: dateDaysAgo(0),
        anchor_day: 1,
        remind_days_before: 5,
        status: 'active',
      })
      .select('id')
      .single()
    scheduleId = schedule.data!.id

    // Sweep including recurring generation (as the daily cron does).
    await sweepOrg(admin, orgId(), { includeRecurring: true })

    // Billing continued: an invoice was generated for the schedule.
    const { data: generated } = await admin
      .from('invoices')
      .select('id')
      .eq('recurring_schedule_id', scheduleId)
    expect((generated ?? []).length).toBeGreaterThanOrEqual(1)

    // ...but no follow-up of any kind was queued for the do-not-chase client
    // (the courtesy payment_upcoming heads-up is suppressed like every reminder).
    expect((await pendingFollowUps({ clientId })).length).toBe(0)

    // Disabling from the UI re-enables future automation (does not un-cancel).
    await page.goto(`/clients/${clientId}`)
    await page.getByRole('button', { name: /resume follow-ups/i }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: /resume follow-ups/i }).click()
    await expect(page.getByText('Automated follow-ups resumed for DoNotChase Co')).toBeVisible()

    const { data: refreshed } = await admin.from('clients').select('do_not_chase').eq('id', clientId).single()
    expect(refreshed?.do_not_chase).toBe(false)

    const log = await activitiesByType('do_not_chase_disabled', clientId)
    expect(log.length).toBeGreaterThanOrEqual(1)
  })
})
