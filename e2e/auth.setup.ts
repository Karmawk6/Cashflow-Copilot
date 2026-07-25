import { test as setup, expect } from '@playwright/test'
import {
  createE2eWorkspace,
  saveE2eWorkspace,
  sweepOrphanE2eWorkspaces,
  STORAGE_STATE_PATH,
} from './helpers/workspace'

// Runs before the authenticated specs (see the "app" project in
// playwright.config.ts). Clears crashed-run leftovers, mints one throwaway
// workspace, logs in through the real UI once, and saves the session so the
// specs reuse it (one password login per run keeps Supabase's per-IP auth
// limit happy).
setup('authenticate', async ({ page }) => {
  await sweepOrphanE2eWorkspaces()

  const workspace = await createE2eWorkspace()
  saveE2eWorkspace(workspace)

  await page.goto('/login')
  await page.locator('#email').fill(workspace.email)
  await page.locator('#password').fill(workspace.password)
  await page.getByRole('button', { name: 'Sign in' }).click()

  // Onboarded profile lands on the dashboard.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
  await expect(page).toHaveURL(/\/dashboard/)

  await page.context().storageState({ path: STORAGE_STATE_PATH })
})
