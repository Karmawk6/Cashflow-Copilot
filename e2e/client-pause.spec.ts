import { test, expect } from '@playwright/test'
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
  isoDaysAgo,
} from './helpers/app'

// Item 5 acceptance: pause a client, run the sweep, verify no new follow-ups
// are generated until the pause expires. Mutates app data — local demo only.
test.describe.configure({ mode: 'serial' })

test.describe('client pause (item 5)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  let clientId: string
  let invoiceId: string

  test.beforeAll(async () => {
    // Isolate from the contact-frequency guardrail (item 6).
    await setOrgSetting({ min_days_between_contacts: 0 })
    const client = await createClientRow({ company_name: 'Pause Co Ltd' })
    clientId = client.id
    const invoice = await createInvoiceRow(clientId, { due_date: dateDaysAgo(10), status: 'sent' })
    invoiceId = invoice.id
  })

  test.afterAll(async () => {
    await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', clientId)
    await admin.from('clients').delete().eq('id', clientId)
  })

  test('pausing hides queued items and blocks new ones until expiry', async ({ page }) => {
    // Sweep queues one reminder for the overdue invoice.
    await runSweep()
    expect((await pendingFollowUps({ invoiceId })).length).toBe(1)

    // Pause the client straight from the queue item (default 7-day preset).
    await page.goto('/follow-ups')
    await expect(page.getByText('Pause Co Ltd')).toBeVisible()
    await page.getByRole('button', { name: /client replied/i }).click()
    await page.getByRole('button', { name: 'Pause follow-ups' }).click()
    await expect(page.getByText('Follow-ups paused for Pause Co Ltd')).toBeVisible()

    // The item moves to the muted Paused group with a "Paused until" badge.
    await page.reload()
    await expect(page.getByText(/Paused until/)).toBeVisible()

    // The pause is audit-logged with actor + duration.
    const pausedLog = await activitiesByType('client_paused', clientId)
    expect(pausedLog.length).toBeGreaterThanOrEqual(1)
    expect(pausedLog[0].user_id).toBe(ownerId())
    expect((pausedLog[0].metadata as { days?: number }).days).toBeGreaterThan(0)

    // Clear the existing pending item so the next assertion proves the pause
    // blocks NEW generation, not just the dedup guard.
    await admin
      .from('follow_up_events')
      .update({ status: 'skipped' })
      .eq('invoice_id', invoiceId)
      .eq('status', 'pending')

    await runSweep()
    expect((await pendingFollowUps({ invoiceId })).length).toBe(0)

    // Simulate the pause expiring — the reminder resurfaces on the next sweep.
    await admin.from('clients').update({ paused_until: isoDaysAgo(1) }).eq('id', clientId)
    await runSweep()
    expect((await pendingFollowUps({ invoiceId })).length).toBeGreaterThanOrEqual(1)
  })

  test('resuming from the client page re-enables follow-ups and logs it', async ({ page }) => {
    // Put the client back into a paused state, then resume via the UI.
    await admin.from('clients').update({ paused_until: isoDaysAgo(-7) }).eq('id', clientId)

    await page.goto(`/clients/${clientId}`)
    await expect(page.getByText(/Follow-ups paused until/)).toBeVisible()
    await page.getByRole('button', { name: 'Resume follow-ups' }).click()
    await expect(page.getByText('Follow-ups resumed for Pause Co Ltd')).toBeVisible()

    const { data: refreshed } = await admin.from('clients').select('paused_until').eq('id', clientId).single()
    expect(refreshed?.paused_until).toBeNull()

    const resumedLog = await activitiesByType('client_resumed', clientId)
    expect(resumedLog.length).toBeGreaterThanOrEqual(1)
    expect(resumedLog[0].user_id).toBe(ownerId())
  })
})
