import { test, expect } from '@playwright/test'
import {
  admin,
  orgId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
  runSweep,
  emailActivities,
  setOrgSetting,
  dateDaysAgo,
  isoDaysAgo,
} from './helpers/app'

// Item 8 acceptance: warn before a firm/high/critical email to a client who
// pays on time; the warning is non-blocking and the choice is logged. The
// warning is triggered here via High priority (professional tone), which is
// more robust to drive than the Radix tone Select. Local demo only.
test.describe.configure({ mode: 'serial' })

test.describe('relationship-aware tone warning (item 8)', () => {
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

  // Three paid-on-time invoices + one high-priority overdue invoice to chase.
  async function seedGoodPayer(companyName: string, opts: { lastLate?: boolean } = {}) {
    const client = await createClientRow({ company_name: companyName })
    createdClientIds.push(client.id)
    // Older two always on time.
    await createInvoiceRow(client.id, { status: 'paid', due_date: dateDaysAgo(80), paid_at: isoDaysAgo(80) })
    await createInvoiceRow(client.id, { status: 'paid', due_date: dateDaysAgo(60), paid_at: isoDaysAgo(60) })
    // Most-recent payment: on time (good payer) or 25 days late (breaks streak).
    await createInvoiceRow(client.id, {
      status: 'paid',
      due_date: dateDaysAgo(40),
      paid_at: opts.lastLate ? isoDaysAgo(15) : isoDaysAgo(40),
    })
    const overdue = await createInvoiceRow(client.id, { due_date: dateDaysAgo(10), status: 'sent' })
    return { client, overdue }
  }

  async function openDraft(page: import('@playwright/test').Page, invoiceNumber: string) {
    await page.goto('/follow-ups')
    const card = page.locator('.border-l-4', { hasText: invoiceNumber })
    await card.getByRole('button', { name: 'Draft email' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Draft', exact: true }).click()
    await expect(dialog.getByText('Subject')).toBeVisible()
    return dialog
  }

  test('warns a good payer and switches to a friendly draft', async ({ page }) => {
    const { client, overdue } = await seedGoodPayer('OnTime Alpha')
    await runSweep()

    const dialog = await openDraft(page, overdue.invoice_number)
    await dialog.getByRole('button', { name: 'Send email' }).click()

    // Non-blocking warning with the exact copy.
    await expect(dialog.getByText(/has paid their last 3 invoices on time/)).toBeVisible()

    await Promise.all([
      page.waitForResponse('**/api/ai/generate-email'),
      dialog.getByRole('button', { name: 'Switch to friendly draft' }).click(),
    ])
    // Softer draft regenerated, warning gone; the tone Select now reads Friendly.
    await expect(dialog.getByText(/has paid their last 3 invoices on time/)).toBeHidden()
    await expect(dialog.getByRole('combobox').filter({ hasText: 'Friendly' })).toBeVisible()

    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { tone_warning_choice?: string }).tone_warning_choice).toBe('switched_to_friendly')
  })

  test('lets the sender proceed with "Send as is"', async ({ page }) => {
    const { client, overdue } = await seedGoodPayer('OnTime Beta')
    await runSweep()

    const dialog = await openDraft(page, overdue.invoice_number)
    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog.getByText(/has paid their last 3 invoices on time/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Send as is' }).click()
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { tone_warning_choice?: string }).tone_warning_choice).toBe('send_as_is')
  })

  test('does not warn when the most recent payment was late', async ({ page }) => {
    const { client, overdue } = await seedGoodPayer('LatePay Gamma', { lastLate: true })
    await runSweep()

    const dialog = await openDraft(page, overdue.invoice_number)
    await dialog.getByRole('button', { name: 'Send email' }).click()

    // No warning — the send goes straight through.
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { tone_warning_fired?: boolean }).tone_warning_fired).toBeUndefined()
  })
})
