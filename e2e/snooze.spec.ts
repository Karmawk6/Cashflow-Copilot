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

// Item 15 acceptance: snooze a single queue item (distinct from skip and from
// the client-level pause). The item leaves the working queue, resurfaces on its
// date at the escalated priority if it climbed while away, and can be brought
// back early. Mutates app data — local demo only.
test.describe.configure({ mode: 'serial' })

// Locate the queue card that contains the given company name (Card renders with
// a border-l-4 class), so per-item actions/assertions target the right row even
// when several items are on the page.
function cardFor(page: import('@playwright/test').Page, company: string) {
  return page.getByText(company).locator('xpath=ancestor::div[contains(@class,"border-l-4")]')
}

test.describe('per-item snooze (item 15)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  const createdClientIds: string[] = []

  test.beforeAll(async () => {
    // Isolate from the contact-frequency guardrail (item 6) so every seeded
    // overdue invoice queues a reminder.
    await setOrgSetting({ min_days_between_contacts: 0 })
  })

  test.afterAll(async () => {
    for (const clientId of createdClientIds) {
      await admin.from('follow_up_events').delete().eq('organization_id', orgId()).eq('client_id', clientId)
      await admin.from('invoices').delete().eq('organization_id', orgId()).eq('client_id', clientId)
      await admin.from('clients').delete().eq('id', clientId)
    }
  })

  test('snoozing hides an item, logs it, and it resurfaces on its date', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Snooze A Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, { due_date: dateDaysAgo(10), status: 'sent' })

    await runSweep()
    const [fu] = await pendingFollowUps({ invoiceId: invoice.id })
    expect(fu).toBeTruthy()

    // Snooze this one item for 3 days, straight from the queue card.
    await page.goto('/follow-ups')
    await cardFor(page, 'Snooze A Co').getByRole('button', { name: 'Snooze this item' }).click()
    await page.getByRole('button', { name: '3 days' }).click()
    await page.getByRole('button', { name: 'Snooze', exact: true }).click()
    await expect(page.getByText('Follow-up snoozed')).toBeVisible()

    // It leaves the working queue and drops into the muted Snoozed group with a
    // "Snoozed until" badge and a "Bring back now" control.
    await page.reload()
    const snoozedCard = cardFor(page, 'Snooze A Co')
    await expect(snoozedCard).toContainText('Snoozed until')
    await expect(snoozedCard.getByRole('button', { name: 'Bring back now' })).toBeVisible()

    // The row stays status='pending' (so the sweep dedup + paid triggers keep
    // working) but now carries a snoozed_until in the future.
    const [stillPending] = await pendingFollowUps({ invoiceId: invoice.id })
    expect(stillPending).toBeTruthy()
    expect(stillPending.snoozed_until).not.toBeNull()

    // A sweep WHILE snoozed must not create a duplicate — the item is still
    // status='pending', so the existing dedup guard covers it. This is the whole
    // reason the snooze feature needed no sweep changes.
    await runSweep()
    expect((await pendingFollowUps({ invoiceId: invoice.id })).length).toBe(1)

    // Snooze is audit-logged with actor + duration, and the history disclosure
    // shows the entry.
    const snoozedLog = await activitiesByType('followup_snoozed', fu.id)
    expect(snoozedLog.length).toBeGreaterThanOrEqual(1)
    expect(snoozedLog[0].user_id).toBe(ownerId())
    expect((snoozedLog[0].metadata as { days?: number }).days).toBeGreaterThan(0)
    await snoozedCard.getByRole('button', { name: /History/ }).click()
    await expect(snoozedCard).toContainText('Snoozed 3 days')

    // Simulate the snooze date passing — the item returns to the working queue,
    // now marked with when it was snoozed.
    await admin.from('follow_up_events').update({ snoozed_until: isoDaysAgo(1) }).eq('id', fu.id)
    await page.reload()
    await expect(cardFor(page, 'Snooze A Co')).toContainText('Snoozed on')
  })

  test('a snoozed item reappears at its escalated priority', async ({ page }) => {
    // Two items, both queued while only "medium" (5 days overdue).
    const hiClient = await createClientRow({ company_name: 'Escalate Hi Co' })
    createdClientIds.push(hiClient.id)
    const hiInvoice = await createInvoiceRow(hiClient.id, { due_date: dateDaysAgo(5), status: 'sent' })

    const medClient = await createClientRow({ company_name: 'Stay Med Co' })
    createdClientIds.push(medClient.id)
    await createInvoiceRow(medClient.id, { due_date: dateDaysAgo(5), status: 'sent' })

    await runSweep()
    const [hiFu] = await pendingFollowUps({ invoiceId: hiInvoice.id })
    expect(hiFu.priority).toBe('medium') // frozen snapshot at queue time

    // Snooze the first item, then age its invoice past the high threshold (>7
    // days overdue) and let the snooze lapse — as if it escalated while away.
    await admin
      .from('follow_up_events')
      .update({ snoozed_until: isoDaysAgo(1), snoozed_at: isoDaysAgo(2) })
      .eq('id', hiFu.id)
    await admin.from('invoices').update({ due_date: dateDaysAgo(10) }).eq('id', hiInvoice.id)

    await page.goto('/follow-ups')

    // The resurfaced item shows the escalated tier (High), NOT its frozen medium…
    const hiCard = cardFor(page, 'Escalate Hi Co')
    await expect(hiCard).toContainText('High')
    await expect(hiCard).toContainText('Snoozed on')

    // …and it sorts above the item that stayed medium.
    const hiBox = await page.getByText('Escalate Hi Co').boundingBox()
    const medBox = await page.getByText('Stay Med Co').boundingBox()
    expect(hiBox!.y).toBeLessThan(medBox!.y)
  })

  test('bring back now returns a snoozed item immediately', async ({ page }) => {
    const client = await createClientRow({ company_name: 'Bring Back Co' })
    createdClientIds.push(client.id)
    const invoice = await createInvoiceRow(client.id, { due_date: dateDaysAgo(10), status: 'sent' })

    await runSweep()
    const [fu] = await pendingFollowUps({ invoiceId: invoice.id })
    // Put it in a snoozed state directly, then bring it back via the UI.
    await admin
      .from('follow_up_events')
      .update({ snoozed_until: isoDaysAgo(-5), snoozed_at: isoDaysAgo(0) })
      .eq('id', fu.id)

    await page.goto('/follow-ups')
    await cardFor(page, 'Bring Back Co').getByRole('button', { name: 'Bring back now' }).click()
    await expect(page.getByText('Follow-up brought back')).toBeVisible()

    // snoozed_until is set to now (not null) — the item is back in the working
    // queue, still marked with its snooze history.
    await page.reload()
    const card = cardFor(page, 'Bring Back Co')
    await expect(card).toContainText('Snoozed on')
    await expect(card.getByRole('button', { name: 'Snooze this item' })).toBeVisible()

    const unsnoozedLog = await activitiesByType('followup_unsnoozed', fu.id)
    expect(unsnoozedLog.length).toBeGreaterThanOrEqual(1)
    expect(unsnoozedLog[0].user_id).toBe(ownerId())
  })
})
