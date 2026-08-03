import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { admin, IS_REMOTE_TARGET, dateDaysAgo, uniqueEmail } from './helpers/app'
import { createE2eWorkspace, destroyE2eWorkspace } from './helpers/workspace'

// "Delete your account" (owner self-service). Deleting the owner tears down the
// whole workspace, so this spec mints its OWN throwaway tenants and never touches
// the shared run workspace the other app specs depend on. Mutates app data + logs
// in — local demo server only.
test.describe.configure({ mode: 'serial' })

const DELETED_NOTICE = 'Your account and workspace have been permanently deleted.'

/** Populate a workspace with the rows a real user would have, so deleting the org
 *  actually exercises the ON DELETE CASCADE chain. An empty org would delete even
 *  if a child FK weren't cascading — this proves the whole teardown in the LIVE DB
 *  (schema.sql isn't authoritative here per AGENTS.md). */
async function seedWorkspaceData(orgId: string): Promise<void> {
  const { data: client, error: clientErr } = await admin
    .from('clients')
    .insert({ organization_id: orgId, company_name: 'Delete Me Co', contact_name: 'Pat', email: uniqueEmail(), status: 'active' })
    .select('id')
    .single()
  if (clientErr || !client) throw new Error(`seed client failed: ${clientErr?.message}`)

  const { data: invoice, error: invErr } = await admin
    .from('invoices')
    .insert({
      organization_id: orgId,
      client_id: client.id,
      invoice_number: `E2E-DEL-${Date.now()}`,
      amount: 1200,
      amount_paid: 0,
      currency: 'USD',
      issue_date: dateDaysAgo(30),
      due_date: dateDaysAgo(10),
      status: 'sent',
    })
    .select('id')
    .single()
  if (invErr || !invoice) throw new Error(`seed invoice failed: ${invErr?.message}`)

  const { data: proposal, error: propErr } = await admin
    .from('proposals')
    .insert({ organization_id: orgId, client_id: client.id, title: 'Delete Me Proposal', amount: 500, status: 'sent' })
    .select('id')
    .single()
  if (propErr || !proposal) throw new Error(`seed proposal failed: ${propErr?.message}`)

  const { error: eventErr } = await admin.from('follow_up_events').insert({
    organization_id: orgId,
    client_id: client.id,
    invoice_id: invoice.id,
    type: 'invoice_reminder',
    status: 'pending',
  })
  if (eventErr) throw new Error(`seed follow_up_event failed: ${eventErr.message}`)

  const { error: actErr } = await admin.from('activities').insert({
    organization_id: orgId,
    type: 'email_sent',
    description: 'E2E seeded activity',
    metadata: { to: uniqueEmail('recipient') },
  })
  if (actErr) throw new Error(`seed activity failed: ${actErr.message}`)
}

/** Log in as a throwaway owner in a fresh, session-less context (the app project
 *  sets a shared storageState, so force it empty to reach the login form). */
async function loginAs(
  browser: Browser,
  email: string,
  password: string,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto('/login')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL(/\/dashboard/, { timeout: 30_000 })
  return { context, page }
}

test.describe('delete account (owner self-service)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data + logs in — local demo server only')

  test('a solo owner can permanently delete their account and workspace', async ({ browser }) => {
    const ws = await createE2eWorkspace(`del-solo-${Date.now()}`)
    let deleted = false
    let context: BrowserContext | undefined

    try {
      // Real workspaces aren't empty — seed the child rows so the delete has to
      // cascade through clients/invoices/proposals/follow-ups/activities for real.
      await seedWorkspaceData(ws.orgId)

      const session = await loginAs(browser, ws.email, ws.password)
      context = session.context
      const { page } = session

      await page.goto('/settings')

      // Open the confirm dialog (trigger carries an ellipsis; the confirm button
      // inside the dialog does not, so it's unambiguous).
      await page.getByRole('button', { name: 'Delete account…' }).click()
      const dialog = page.getByRole('dialog')
      const confirm = dialog.getByRole('button', { name: 'Delete account', exact: true })

      // The destructive button stays disabled until the exact word is typed.
      await expect(confirm).toBeDisabled()
      await dialog.locator('#confirm-delete').fill('delete') // wrong case
      await expect(confirm).toBeDisabled()
      await dialog.locator('#confirm-delete').fill('DELETE')
      await expect(confirm).toBeEnabled()

      await confirm.click()

      // Session cleared → back on /login with the friendly notice.
      await page.waitForURL(/\/login/, { timeout: 30_000 })
      await expect(page.getByText(DELETED_NOTICE)).toBeVisible()

      // The org, the owner's profile, and the auth user are all gone.
      const { data: orgRow } = await admin.from('organizations').select('id').eq('id', ws.orgId).maybeSingle()
      expect(orgRow).toBeNull()
      // …and so are the seeded child rows — the org delete cascaded through them.
      const { data: leftoverClients } = await admin.from('clients').select('id').eq('organization_id', ws.orgId)
      expect(leftoverClients ?? []).toHaveLength(0)
      const { data: leftoverInvoices } = await admin.from('invoices').select('id').eq('organization_id', ws.orgId)
      expect(leftoverInvoices ?? []).toHaveLength(0)
      const { data: profileRow } = await admin.from('profiles').select('id').eq('id', ws.ownerId).maybeSingle()
      expect(profileRow).toBeNull()
      const { data: userData } = await admin.auth.admin.getUserById(ws.ownerId)
      expect(userData?.user).toBeFalsy()
      deleted = true
    } finally {
      await context?.close()
      // The happy path already deleted the tenant; tolerate a missing org+user.
      if (!deleted) await destroyE2eWorkspace(ws).catch(() => {})
    }
  })

  test('an owner with teammates is blocked from deleting the workspace', async ({ browser }) => {
    const owner = await createE2eWorkspace(`del-owner-${Date.now()}`)
    // A second real user, made a member of the owner's org (the ownership trigger
    // requires an ACCEPTED invitation before a profile may point at the org).
    const teammate = await createE2eWorkspace(`del-mate-${Date.now()}`)
    let context: BrowserContext | undefined

    try {
      await admin.from('invitations').insert({
        organization_id: owner.orgId,
        email: teammate.email,
        role: 'member',
        status: 'accepted',
        invited_by: owner.ownerId,
        accepted_at: new Date().toISOString(),
      })
      const { error: joinError } = await admin
        .from('profiles')
        .update({ organization_id: owner.orgId })
        .eq('id', teammate.ownerId)
      expect(joinError).toBeNull()

      const session = await loginAs(browser, owner.email, owner.password)
      context = session.context
      const { page } = session

      await page.goto('/settings')

      // Danger card renders in its blocked state: guidance shown, button disabled,
      // and no confirm dialog is reachable.
      await expect(
        page.getByText('Remove your teammates in the Team section above before you can delete the workspace.'),
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Delete account', exact: true })).toBeDisabled()

      // The workspace is untouched.
      const { data: orgRow } = await admin.from('organizations').select('id').eq('id', owner.orgId).maybeSingle()
      expect(orgRow).not.toBeNull()
    } finally {
      await context?.close()
      await destroyE2eWorkspace(owner).catch(() => {})
      await destroyE2eWorkspace(teammate).catch(() => {})
    }
  })
})
