import { test, expect } from '@playwright/test'
import { admin, orgId, IS_REMOTE_TARGET, createClientRow, uniqueEmail, setOrgSetting } from './helpers/app'
import { buildEmailFooter, isCommercialEmail } from '@/lib/email/can-spam'
import type { EmailTemplateType } from '@/types/database'

// Item 14 acceptance. Pure classifier/footer checks, then the send gate,
// unsubscribe endpoint, and opt-out enforcement through the authenticated API.
// Mutates app data + exercises sends — local demo server only.
test.describe.configure({ mode: 'serial' })

test.describe('CAN-SPAM handling (item 14)', () => {
  test('classifies commercial vs transactional and builds the right footer', () => {
    expect(isCommercialEmail('proposal_followup')).toBe(true)
    expect(isCommercialEmail('ghosted_checkin')).toBe(true)
    for (const t of ['invoice_reminder', 'second_reminder', 'final_nudge', 'payment_upcoming'] as EmailTemplateType[]) {
      expect(isCommercialEmail(t)).toBe(false)
    }
    expect(isCommercialEmail(undefined)).toBe(false)

    const commercial = buildEmailFooter({
      businessAddress: '123 Main St, Austin TX',
      unsubscribeUrl: 'https://duebird.io/api/unsubscribe?token=abc-123',
    })
    expect(commercial).toContain('123 Main St, Austin TX')
    expect(commercial).toContain('Unsubscribe')
    expect(commercial).toContain('token=abc-123')

    const transactional = buildEmailFooter({ businessAddress: '123 Main St, Austin TX' })
    expect(transactional).toContain('123 Main St, Austin TX')
    expect(transactional).not.toContain('Unsubscribe')

    expect(buildEmailFooter({ businessAddress: null })).toBe('')
  })

  test.describe('send gate + unsubscribe', () => {
    test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

    let clientId: string
    let clientEmail: string
    let unsubscribeToken: string

    test.beforeAll(async () => {
      await setOrgSetting({ min_days_between_contacts: 0 }) // disable the contact-frequency hold
      await admin.from('organizations').update({ business_address: null }).eq('id', orgId())
      const client = await createClientRow({ company_name: 'CanSpam Co', email: uniqueEmail('canspam') })
      clientId = client.id
      clientEmail = client.email
      unsubscribeToken = client.unsubscribe_token
    })

    test.afterAll(async () => {
      await admin.from('clients').delete().eq('id', clientId)
      await admin.from('organizations').update({ business_address: null }).eq('id', orgId())
    })

    const send = (page: import('@playwright/test').Page, type: EmailTemplateType) =>
      page.request.post('/api/emails/send', {
        data: { to: clientEmail, subject: 'Hello', body: 'Just checking in.', context: { type, clientId } },
      })

    test('blocks a proposal nudge until the business address is set (via Settings)', async ({ page }) => {
      // No address yet → commercial send is blocked.
      const blocked = await send(page, 'proposal_followup')
      expect(blocked.status()).toBe(409)
      expect((await blocked.json()).needsBusinessAddress).toBe(true)

      // Fill the address through the Settings UI (exercises the new field).
      await page.goto('/settings')
      await page.locator('#business_address').fill('CanSpam Co\n500 Congress Ave\nAustin, TX 78701')
      await page.getByRole('button', { name: 'Save organization' }).click()
      await expect(page.getByText('Organization updated')).toBeVisible()
      const { data: org } = await admin.from('organizations').select('business_address').eq('id', orgId()).single()
      expect(org?.business_address).toContain('500 Congress Ave')

      // Now the same send goes through (demo mode — nothing delivered).
      const ok = await send(page, 'proposal_followup')
      expect(ok.status()).toBe(200)
    })

    test('the unsubscribe endpoint confirms then records the opt-out', async ({ page }) => {
      // GET renders a confirmation page and does NOT opt out (prefetch-safe).
      const getRes = await page.request.get(`/api/unsubscribe?token=${unsubscribeToken}`)
      expect(getRes.status()).toBe(200)
      expect(await getRes.text()).toContain('Confirm unsubscribe')
      let { data: before } = await admin.from('clients').select('marketing_opted_out').eq('id', clientId).single()
      expect(before?.marketing_opted_out).toBe(false)

      // POST performs the opt-out.
      const postRes = await page.request.post('/api/unsubscribe', {
        form: { token: unsubscribeToken },
      })
      expect(postRes.status()).toBe(200)
      expect(await postRes.text()).toContain('unsubscribed')
      const { data: after } = await admin
        .from('clients')
        .select('marketing_opted_out, marketing_opted_out_at')
        .eq('id', clientId)
        .single()
      expect(after?.marketing_opted_out).toBe(true)
      expect(after?.marketing_opted_out_at).toBeTruthy()
    })

    test('opted-out clients are blocked from nudges but still get invoice reminders', async ({ page }) => {
      const nudge = await send(page, 'proposal_followup')
      expect(nudge.status()).toBe(409)
      expect((await nudge.json()).optedOut).toBe(true)

      const reminder = await send(page, 'invoice_reminder')
      expect(reminder.status()).toBe(200)
    })

    test('shows the opted-out badge on the client', async ({ page }) => {
      await page.goto(`/clients/${clientId}`)
      await expect(page.getByText('Opted out of marketing')).toBeVisible()
    })

    test('an invalid unsubscribe token is handled gracefully', async ({ page }) => {
      const res = await page.request.get('/api/unsubscribe?token=not-a-real-token')
      expect(res.status()).toBe(404)
      expect(await res.text()).toContain('isn’t valid')
    })
  })
})
