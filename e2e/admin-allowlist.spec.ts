import { test, expect } from '@playwright/test'
import {
  admin,
  ownerId,
  IS_REMOTE_TARGET,
  uniqueEmail,
} from './helpers/app'

// Item 11 acceptance: the founder-only allowlist admin page. Non-admins can't
// reach it (server-side gate, not just a hidden link); the founder can add,
// search, and revoke emails; every change is audit-logged; and the signup
// source of truth (approved_emails) is what add/revoke mutate. Local demo only.
test.describe.configure({ mode: 'serial' })

test.describe('admin allowlist (item 11)', () => {
  test.skip(IS_REMOTE_TARGET, 'mutates app data — local demo server only')

  const email = uniqueEmail('allow')

  test.afterAll(async () => {
    await admin.from('approved_emails').delete().eq('email', email)
    await admin.from('approved_email_audit').delete().eq('target_email', email)
    // Return the shared workspace owner to a non-admin.
    await admin.from('profiles').update({ is_platform_admin: false }).eq('id', ownerId())
  })

  test('non-admins get a 404, not the page', async ({ page }) => {
    await admin.from('profiles').update({ is_platform_admin: false }).eq('id', ownerId())
    const res = await page.goto('/admin')
    expect(res?.status()).toBe(404)
    await expect(page.getByRole('heading', { name: 'Signup allowlist' })).toHaveCount(0)
  })

  test('founder can add, search, and revoke — and it drives approved_emails', async ({ page }) => {
    await admin.from('profiles').update({ is_platform_admin: true }).eq('id', ownerId())

    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: 'Signup allowlist' })).toBeVisible()

    // Add an email.
    await page.locator('#email').fill(email)
    await page.locator('#note').fill('Paid invoice — e2e')
    await page.getByRole('button', { name: /add to allowlist/i }).click()
    await expect(page.getByText('Email approved')).toBeVisible()

    // It's now in the allowlist table and in approved_emails (with the actor).
    await expect(page.getByText(email).first()).toBeVisible()
    const { data: added } = await admin
      .from('approved_emails')
      .select('email, added_by')
      .eq('email', email)
      .maybeSingle()
    expect(added?.email).toBe(email)
    expect(added?.added_by).toBe(ownerId())

    // The add is in the audit trail with the acting founder.
    const { data: addAudit } = await admin
      .from('approved_email_audit')
      .select('actor_id, action')
      .eq('target_email', email)
      .eq('action', 'added')
      .maybeSingle()
    expect(addAudit?.actor_id).toBe(ownerId())

    // Search filters the list (a nonsense query shows the empty message).
    const search = page.getByPlaceholder('Search emails…')
    await search.fill('zzz-definitely-no-match-zzz')
    await expect(page.getByText(/No emails match/i)).toBeVisible()
    await search.fill('')

    // Revoke it (confirmation dialog).
    await page.getByRole('button', { name: `Revoke ${email}` }).click()
    await page.getByRole('dialog').getByRole('button', { name: /revoke access/i }).click()
    await expect(page.getByText(`Revoked ${email}`)).toBeVisible()

    // Hard delete: gone from the signup source of truth.
    const { data: afterRevoke } = await admin
      .from('approved_emails')
      .select('email')
      .eq('email', email)
      .maybeSingle()
    expect(afterRevoke).toBeNull()

    // ...and the revoke is audit-logged.
    const { data: revokeAudit } = await admin
      .from('approved_email_audit')
      .select('actor_id, action')
      .eq('target_email', email)
      .eq('action', 'revoked')
      .maybeSingle()
    expect(revokeAudit?.actor_id).toBe(ownerId())
  })
})
