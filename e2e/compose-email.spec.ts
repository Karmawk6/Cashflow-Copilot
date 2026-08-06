import { test, expect } from '@playwright/test'
import {
  admin,
  orgId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
  emailActivities,
  setOrgSetting,
} from './helpers/app'

// Inbox compose flow: pick a client, pick what it's about, draft (template / AI),
// and send — the self-serve counterpart to the auto-queued follow-up draft. Also
// verifies that a freeform "Other" email is gated by CAN-SPAM (business address
// required) since it's classified commercial. Local demo server only.
test.describe.configure({ mode: 'serial' })

test.describe('Inbox — compose email', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data + exercises the send path — local demo server only')

  const createdClientIds: string[] = []

  test.beforeAll(async () => {
    // A clean, empty follow-up queue so the header "Draft email" (compose) button
    // is the only one on the page, and no contact-frequency hold interferes.
    await setOrgSetting({ min_days_between_contacts: 0 })
    await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('status', 'pending')
    await admin.from('organizations').update({ business_address: null }).eq('id', orgId())
  })

  test.afterAll(async () => {
    await admin.from('organizations').update({ business_address: null }).eq('id', orgId())
    for (const id of createdClientIds) {
      await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', id)
      await admin.from('invoices').delete().eq('organization_id', orgId()).eq('client_id', id)
      await admin.from('clients').delete().eq('id', id)
    }
  })

  async function openCompose(page: import('@playwright/test').Page) {
    await page.goto('/inbox')
    await page.getByRole('button', { name: 'Draft email' }).click()
    return page.getByRole('dialog')
  }

  async function pickClient(dialog: import('@playwright/test').Locator, page: import('@playwright/test').Page, name: string) {
    // The client picker is the only combobox on the config step at this point.
    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name, exact: true }).click()
  }

  test('drafts a payment reminder from a template and sends it', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Compose Reminder Co' })
    createdClientIds.push(client.id)
    await createInvoiceRow(client.id) // an open invoice to (optionally) reference

    const dialog = await openCompose(page)
    await pickClient(dialog, page, 'Compose Reminder Co')
    await dialog.getByRole('button', { name: 'Payment reminder' }).click()
    await dialog.getByRole('button', { name: 'Continue' }).click()

    // Reminder defaults to the saved-template method; the workspace seeds an
    // invoice_reminder template so this fills instantly.
    await dialog.getByRole('button', { name: 'Draft', exact: true }).click()
    await expect(dialog.getByText('Subject')).toBeVisible()

    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { to?: string }).to).toBe(client.email)
  })

  test('gates a freeform "Other" email on CAN-SPAM, then sends once an address is set', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Compose Other Co' })
    createdClientIds.push(client.id)

    const dialog = await openCompose(page)
    await pickClient(dialog, page, 'Compose Other Co')
    await dialog.getByRole('button', { name: 'Other' }).click()
    await dialog.getByRole('button', { name: 'Continue' }).click()

    // "Other" defaults to AI; demo mode returns a canned draft.
    await Promise.all([
      page.waitForResponse('**/api/ai/generate-email'),
      dialog.getByRole('button', { name: 'Generate' }).click(),
    ])
    await expect(dialog.getByText('Subject')).toBeVisible()

    // No business address on file → commercial send is blocked inline.
    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog.getByText('Business address required')).toBeVisible()
    expect((await emailActivities(client.email)).length).toBe(0)

    // Add the address and the same send now goes through.
    await admin.from('organizations').update({ business_address: '123 Test St, Testville, CA' }).eq('id', orgId())
    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { to?: string }).to).toBe(client.email)
  })

  test('requires an invoice for "New invoice" and sends it as transactional (no address gate)', async ({ page }) => {
    // No business address on file — a new-invoice notice is transactional, so it
    // must still send (unlike the "Other" case above).
    await admin.from('organizations').update({ business_address: null }).eq('id', orgId())
    const client = await createClientRow({ company_name: 'Compose NewInvoice Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, { status: 'sent' })

    const dialog = await openCompose(page)
    await pickClient(dialog, page, 'Compose NewInvoice Co')
    await dialog.getByRole('button', { name: 'New invoice' }).click()

    // Continue stays disabled until an invoice is chosen.
    await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled()
    const invoiceCombo = dialog.getByRole('combobox').nth(1)
    await expect(invoiceCombo).toBeVisible()
    await invoiceCombo.click()
    await page.getByRole('option', { name: new RegExp(invoice.invoice_number) }).click()

    const continueBtn = dialog.getByRole('button', { name: 'Continue' })
    await expect(continueBtn).toBeEnabled()
    await continueBtn.click()

    // New invoice defaults to AI; demo mode returns a canned new-invoice draft.
    await Promise.all([
      page.waitForResponse('**/api/ai/generate-email'),
      dialog.getByRole('button', { name: 'Generate' }).click(),
    ])
    await expect(dialog.getByText('Subject')).toBeVisible()

    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog).toBeHidden()

    const sends = await emailActivities(client.email)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { to?: string }).to).toBe(client.email)
  })
})
