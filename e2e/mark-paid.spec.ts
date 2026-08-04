import { test, expect } from '@playwright/test'
import {
  admin,
  orgId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
  runSweep,
  pendingFollowUps,
  followUpsForInvoice,
  setOrgSetting,
  dateDaysAgo,
} from './helpers/app'

// Item 7 acceptance: marking an invoice paid cancels its queued reminder
// immediately (no cron), partial payments chase the remaining balance, and
// cancelling clears the queue too. Local demo only.
test.describe.configure({ mode: 'serial' })

test.describe('mark-paid cancels reminders (item 7)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  const createdClientIds: string[] = []

  test.beforeAll(async () => {
    await setOrgSetting({ min_days_between_contacts: 0 })
  })

  test.afterAll(async () => {
    for (const id of createdClientIds) {
      await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', id)
      await admin.from('clients').delete().eq('id', id)
    }
  })

  test('marking paid removes the queued reminder without a sweep', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Paid Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, { due_date: dateDaysAgo(10), status: 'sent' })

    await runSweep()
    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(1)

    await page.goto(`/invoices/${invoice.id}`)
    await page.getByRole('button', { name: 'Mark paid' }).click()
    await expect(page.getByText('Invoice marked as paid!')).toBeVisible()

    // No sweep — the reminder is already gone from the queue.
    await page.goto('/follow-ups')
    await expect(page.getByText(invoice.invoice_number)).toHaveCount(0)

    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(0)
    const events = await followUpsForInvoice(invoice.id)
    expect(events.every((e) => e.status === 'skipped')).toBe(true)
    expect(events[0].notes).toContain('invoice paid')

    const { data: refreshed } = await admin
      .from('invoices')
      .select('paid_at, status')
      .eq('id', invoice.id)
      .single()
    expect(refreshed?.status).toBe('paid')
    expect(refreshed?.paid_at).not.toBeNull()
  })

  test('partial payment drafts chase the outstanding balance, not the full amount', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Partial Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, {
      amount: 1000,
      amount_paid: 400,
      status: 'partially_paid',
      due_date: dateDaysAgo(10),
    })

    await runSweep()
    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(1)

    await page.goto('/follow-ups')
    const card = page.locator('.border-l-4', { hasText: invoice.invoice_number })
    await card.getByRole('button', { name: 'Draft email' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Draft', exact: true }).click()
    await expect(dialog.getByText('Subject')).toBeVisible()

    // formatCurrency renders two decimals ($600.00, $1,000.00). Chase the
    // outstanding balance, never the original full amount.
    const bodyText = await dialog.locator('textarea').inputValue()
    expect(bodyText).toContain('$600.00')
    expect(bodyText).not.toContain('$1,000.00')
  })

  test('cancelling an invoice clears its queued reminder too', async () => {
    const client = await createClientRow({ company_name: 'Cancelled Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, { due_date: dateDaysAgo(10), status: 'sent' })

    await runSweep()
    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(1)

    // A status edit to 'cancelled' fires the same retirement trigger as the
    // mark-paid action (this exercises the generic update path).
    await admin.from('invoices').update({ status: 'cancelled' }).eq('id', invoice.id)

    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(0)
    const events = await followUpsForInvoice(invoice.id)
    expect(events.every((e) => e.status === 'skipped')).toBe(true)
    expect(events[0].notes).toContain('invoice cancelled')
  })
})
