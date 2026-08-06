import { defineConfig } from '@playwright/test'
import { STORAGE_STATE_PATH } from './e2e/helpers/workspace'

// System Chrome via channel — no downloaded browsers, matching the repo's
// verify workflow. Port 3001 avoids the dev server that usually holds :3000.
//
// RESEND_API_KEY is forced empty for the test server so sendEmail() takes its
// existing demo short-circuit: e2e runs never send real email (process env
// beats .env.local). Set E2E_BASE_URL to target an already-running server
// (e.g. https://duebird.io for the read-only landing spec) — that skips the
// local webServer entirely.
//
// Projects:
//  - public: marketing-page specs, no auth (safe against prod).
//  - setup:  mints a throwaway workspace + logs in once; teardown deletes it.
//  - app:    authenticated specs, reuse the saved session, share one org
//            (workers: 1). These mutate app data + exercise sends, so they run
//            ONLY against the local demo-mode server.
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  // Authenticated specs share a single throwaway workspace — never parallel.
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3001',
    channel: 'chrome',
  },
  projects: [
    {
      name: 'public',
      testMatch: ['landing.spec.ts', 'lead-capture.spec.ts'],
    },
    {
      name: 'setup',
      testMatch: ['auth.setup.ts'],
      teardown: 'cleanup',
    },
    {
      name: 'cleanup',
      testMatch: ['global.teardown.ts'],
    },
    {
      name: 'app',
      testMatch: ['client-pause.spec.ts', 'contact-frequency.spec.ts', 'mark-paid.spec.ts', 'tone-warning.spec.ts', 'quickbooks.spec.ts', 'csv-import.spec.ts', 'do-not-chase.spec.ts', 'admin-allowlist.spec.ts', 'weekly-digest.spec.ts', 'can-spam.spec.ts', 'snooze.spec.ts', 'onboarding-checklist.spec.ts', 'compose-email.spec.ts', 'delete-account.spec.ts'],
      dependencies: ['setup'],
      use: { storageState: STORAGE_STATE_PATH },
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run build && RESEND_API_KEY= PORT=3001 npm start',
        url: 'http://localhost:3001/login',
        reuseExistingServer: true,
        timeout: 240_000,
      },
})
