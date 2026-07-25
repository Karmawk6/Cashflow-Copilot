import { test, expect } from '@playwright/test'
import {
  admin,
  orgId,
  IS_REMOTE_TARGET,
  createClientRow,
  createInvoiceRow,
  runSweep,
  pendingFollowUps,
  emailActivities,
  setOrgSetting,
  dateDaysAgo,
} from './helpers/app'

// Item 6 acceptance: two items for one client — the second is held, and
// "Send anyway" overrides it. Mutates app data + exercises sends — local only.
test.describe.configure({ mode: 'serial' })

test.describe('contact-frequency guardrail (item 6)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  let clientId: string
  let clientEmail: string
  let invoiceA: string
  let invoiceB: string

  test.beforeAll(async () => {
    const client = await createClientRow({ company_name: 'Frequency Co' })
    clientId = client.id
    clientEmail = client.email
    const a = await createInvoiceRow(clientId, { due_date: dateDaysAgo(12) })
    const b = await createInvoiceRow(clientId, { due_date: dateDaysAgo(11) })
    invoiceA = a.invoice_number
    invoiceB = b.invoice_number
  })

  test.afterAll(async () => {
    await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', clientId)
    await admin.from('clients').delete().eq('id', clientId)
    await setOrgSetting({ min_days_between_contacts: 0 })
  })

  test('sets the window in Settings, holds the repeat send, allows override', async ({ page }) => {
    // 1) Set the minimum window via the Settings UI (editable path + DB write).
    await page.goto('/settings')
    await page.locator('#min_days_between_contacts').fill('4')
    await page.getByRole('button', { name: 'Save organization' }).click()
    await expect(page.getByText('Organization updated')).toBeVisible()
    const { data: orgRow } = await admin
      .from('organizations')
      .select('min_days_between_contacts')
      .eq('id', orgId())
      .single()
    expect(orgRow?.min_days_between_contacts).toBe(4)

    // 2) Queue two reminders for the same client.
    await runSweep()
    expect((await pendingFollowUps({ clientId })).length).toBe(2)

    // 3) Send the first reminder — not held (client never contacted).
    await page.goto('/follow-ups')
    const cardA = page.locator('.border-l-4', { hasText: invoiceA })
    await cardA.getByRole('button', { name: 'Draft email' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Draft', exact: true }).click()
    await expect(dialog.getByText('Subject')).toBeVisible()
    await dialog.getByRole('button', { name: 'Send email' }).click()
    await expect(dialog).toBeHidden()

    let sends = await emailActivities(clientEmail)
    expect(sends.length).toBe(1)
    expect((sends[0].metadata as { contact_frequency_override?: boolean }).contact_frequency_override).toBeUndefined()

    // 4) The second item is now held (contacted 0 days ago < 4).
    await page.reload()
    const cardB = page.locator('.border-l-4', { hasText: invoiceB })
    await expect(cardB.getByText(/Held —/)).toBeVisible()

    // 5) Open it, hit the hold, then override with "Send anyway".
    await cardB.getByRole('button', { name: 'Draft email' }).click()
    const dialogB = page.getByRole('dialog')
    await dialogB.getByRole('button', { name: 'Draft', exact: true }).click()
    await expect(dialogB.getByText('Subject')).toBeVisible()
    await dialogB.getByRole('button', { name: 'Send email' }).click()
    await expect(dialogB.getByText(/was contacted .* ago/)).toBeVisible()
    await dialogB.getByRole('button', { name: 'Send anyway' }).click()
    await expect(dialogB).toBeHidden()

    sends = await emailActivities(clientEmail)
    expect(sends.length).toBe(2)
    expect(sends.some((s) => (s.metadata as { contact_frequency_override?: boolean }).contact_frequency_override === true)).toBe(true)
  })
})
