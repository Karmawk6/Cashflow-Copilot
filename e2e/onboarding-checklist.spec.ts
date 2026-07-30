import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { admin, IS_REMOTE_TARGET, uniqueEmail } from './helpers/app'
import { E2E_LEAD_DOMAIN } from './helpers/db'

// Item 16 acceptance: the first-run onboarding checklist. It's owner-only and
// auto-completes each step from real workspace state, so this spec mints its
// OWN throwaway workspace + login (the shared run workspace is pre-seeded with
// templates and mutated by other specs, so it can never show "all incomplete").
// Mutates app data + logs in — local demo server only.
test.describe.configure({ mode: 'serial' })

type OnboardingMeta = {
  templates_reviewed_at?: string | null
  dismissed_at?: string | null
  dismissed_reason?: string
}
type OrgSettings = { default_payment_link?: string | null; onboarding?: OnboardingMeta }

test.describe('first-run onboarding checklist (item 16)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data + logs in — local demo server only')

  const password = 'E2eOnboard-7h2ks9!pass'
  let ownerId = ''
  let orgId = ''
  let context: BrowserContext
  let page: Page

  async function readSettings(): Promise<OrgSettings> {
    const { data } = await admin.from('organizations').select('settings').eq('id', orgId).single()
    return (data?.settings as unknown as OrgSettings | null) ?? {}
  }

  // Header text of the full (incomplete) checklist card.
  const CARD_TITLE = 'Finish setting up your workspace'

  test.beforeAll(async ({ browser }) => {
    const runId = `onboard-${Date.now()}`
    const email = `e2e-owner-${runId}@${E2E_LEAD_DOMAIN}`

    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    })
    if (error || !created.user) throw new Error(`createUser failed: ${error?.message}`)
    ownerId = created.user.id

    const { data: org, error: orgErr } = await admin
      .from('organizations')
      .insert({ name: 'E2E Onboarding — safe to delete', slug: `e2e-${runId}`, owner_id: ownerId })
      .select('id')
      .single()
    if (orgErr || !org) throw new Error(`org insert failed: ${orgErr?.message}`)
    orgId = org.id

    // Onboard the profile into the org. Deliberately seed NO clients, invoices,
    // or org templates so every checklist step starts incomplete.
    const { error: profileErr } = await admin
      .from('profiles')
      .update({ organization_id: orgId, onboarded: true })
      .eq('id', ownerId)
    if (profileErr) throw new Error(`profile onboard failed: ${profileErr.message}`)

    // Fresh, isolated browser context with NO session — the app project sets a
    // shared storageState, so force it empty to actually reach the login form.
    context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    page = await context.newPage()
    await page.goto('/login')
    await page.locator('#email').fill(email)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 })
  })

  test.afterAll(async () => {
    await context?.close()
    if (orgId) await admin.from('organizations').delete().eq('id', orgId)
    if (ownerId) await admin.auth.admin.deleteUser(ownerId)
  })

  test('a fresh workspace shows all four steps, each auto-completing from real state', async () => {
    await page.goto('/dashboard')

    // The card renders for the owner with nothing done yet.
    await expect(page.getByText(CARD_TITLE)).toBeVisible()
    await expect(page.getByText('0 of 4 done')).toBeVisible()
    await expect(page.getByText('Import or add your first clients')).toBeVisible()
    await expect(page.getByText('Add your payment link')).toBeVisible()
    await expect(page.getByText('Review your email templates')).toBeVisible()
    await expect(page.getByText('Send your first follow-up')).toBeVisible()

    // Incomplete steps deep-link to the right screens.
    await expect(page.getByRole('link', { name: /Import or add your first clients/ })).toHaveAttribute('href', '/clients')
    await expect(page.getByRole('link', { name: /Add your payment link/ })).toHaveAttribute('href', '/settings')
    await expect(page.getByRole('link', { name: /Review your email templates/ })).toHaveAttribute('href', '/templates')
    await expect(page.getByRole('link', { name: /Send your first follow-up/ })).toHaveAttribute('href', '/follow-ups')

    // Step 1 — add a client.
    await admin
      .from('clients')
      .insert({ organization_id: orgId, company_name: 'Onboard Client Co', email: uniqueEmail(), status: 'active' })
    await page.reload()
    await expect(page.getByText('1 of 4 done')).toBeVisible()

    // Step 2 — set the workspace default payment link through the real Settings
    // UI (exercises the saveDefaultPaymentLink server action + JSONB merge).
    await page.goto('/settings')
    await page.locator('#default_payment_link').fill('https://pay.example/onboard')
    await page.getByRole('button', { name: 'Save organization' }).click()
    await expect(page.getByText('Organization updated')).toBeVisible()
    await expect.poll(async () => (await readSettings()).default_payment_link).toBe('https://pay.example/onboard')

    await page.goto('/dashboard')
    await expect(page.getByText('2 of 4 done')).toBeVisible()

    // Step 3 — visiting templates marks them reviewed (MarkTemplatesReviewed).
    await page.goto('/templates')
    await expect.poll(async () => (await readSettings()).onboarding?.templates_reviewed_at, { timeout: 10_000 }).toBeTruthy()
    await page.goto('/dashboard')
    await expect(page.getByText('3 of 4 done')).toBeVisible()

    // Step 4 — first outbound email (the authoritative 'email_sent' signal).
    await admin.from('activities').insert({
      organization_id: orgId,
      type: 'email_sent',
      description: 'E2E seeded send',
      metadata: { to: uniqueEmail('recipient') },
    })
    await page.reload()

    // All four done → the card auto-dismisses itself for good (reason 'completed').
    await expect.poll(async () => (await readSettings()).onboarding?.dismissed_reason, { timeout: 10_000 }).toBe('completed')
    await page.reload()
    await expect(page.getByText(CARD_TITLE)).toHaveCount(0)
    await expect(page.getByText("You're all set")).toHaveCount(0)
  })

  test('the owner can dismiss the card manually, and it stays gone', async () => {
    // Reset to a partially-complete, not-yet-dismissed state so the full card
    // (with its X control) renders again: keep the payment link, drop the
    // templates-reviewed + dismissed flags, and remove the send signal.
    await admin.from('activities').delete().eq('organization_id', orgId).eq('type', 'email_sent')
    await admin
      .from('organizations')
      .update({ settings: { default_payment_link: 'https://pay.example/onboard' } as unknown as never })
      .eq('id', orgId)

    await page.goto('/dashboard')
    await expect(page.getByText(CARD_TITLE)).toBeVisible()

    await page.getByRole('button', { name: 'Dismiss checklist' }).click()
    await expect(page.getByText(CARD_TITLE)).toHaveCount(0)
    await expect.poll(async () => (await readSettings()).onboarding?.dismissed_reason, { timeout: 10_000 }).toBe('dismissed')

    await page.reload()
    await expect(page.getByText(CARD_TITLE)).toHaveCount(0)
  })
})
