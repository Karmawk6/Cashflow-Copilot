import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createE2eAdminClient, E2E_LEAD_DOMAIN } from './db'

// Where auth.setup.ts persists the logged-in state + workspace ids for the run.
export const STORAGE_STATE_PATH = join(process.cwd(), 'e2e/.auth/state.json')
const WORKSPACE_PATH = join(process.cwd(), 'e2e/.auth/workspace.json')

// Authenticated e2e runs create a throwaway workspace in the LIVE shared DB and
// delete it (account included) in teardown. Owner emails use the same
// @duebird-e2e.invalid domain as the lead tests so any leftover is easy to spot
// and sweep. The webServer runs with RESEND_API_KEY empty, and these users are
// admin-created (email_confirm:true) + password-login only, so no email is ever
// sent to them.

export interface E2eWorkspace {
  ownerId: string
  orgId: string
  email: string
  password: string
}

const OWNER_PASSWORD = 'E2eOwner-9f3kd2!pass'

/** Create an auth user + org and onboard the profile into it. */
export async function createE2eWorkspace(runId = `${Date.now()}`): Promise<E2eWorkspace> {
  const admin = createE2eAdminClient()
  const email = `e2e-owner-${runId}@${E2E_LEAD_DOMAIN}`

  const { data: created, error: userError } = await admin.auth.admin.createUser({
    email,
    password: OWNER_PASSWORD,
    email_confirm: true,
  })
  if (userError || !created.user) {
    throw new Error(`e2e workspace: createUser failed: ${userError?.message}`)
  }
  const ownerId = created.user.id

  // handle_new_user() already inserted the profile row on user creation.
  const { data: org, error: orgError } = await admin
    .from('organizations')
    .insert({
      name: 'E2E Duebird test — safe to delete',
      slug: `e2e-${runId}`,
      owner_id: ownerId,
    })
    .select('id')
    .single()
  if (orgError || !org) {
    await admin.auth.admin.deleteUser(ownerId)
    throw new Error(`e2e workspace: org insert failed: ${orgError?.message}`)
  }

  // enforce_profile_org_ownership passes because this user owns the org.
  const { error: profileError } = await admin
    .from('profiles')
    .update({ organization_id: org.id, onboarded: true })
    .eq('id', ownerId)
  if (profileError) {
    await admin.from('organizations').delete().eq('id', org.id)
    await admin.auth.admin.deleteUser(ownerId)
    throw new Error(`e2e workspace: profile onboard failed: ${profileError.message}`)
  }

  // Seed a deterministic invoice-reminder template so template drafting is
  // hermetic — the live DB's global defaults are incomplete, and a fresh org
  // has none of its own. {{amount}} is required by the partial-payment spec.
  const reminderBody =
    'Hi {{contact_name}},\n\nThis is a reminder about Invoice {{invoice_number}} for {{amount}}, due {{due_date}}.\n\n{{#payment_link}}Pay here: {{payment_link}}{{/payment_link}}\n\nThanks,\n{{sender_name}}'
  await admin.from('email_templates').insert([
    {
      organization_id: org.id,
      name: 'E2E Invoice Reminder (Professional)',
      type: 'invoice_reminder',
      tone: 'professional',
      subject: 'Invoice {{invoice_number}} — {{amount}} due {{due_date}}',
      body: reminderBody,
    },
    {
      organization_id: org.id,
      name: 'E2E Invoice Reminder (Friendly)',
      type: 'invoice_reminder',
      tone: 'friendly',
      subject: 'Quick note about Invoice {{invoice_number}}',
      body: reminderBody,
    },
  ])

  return { ownerId, orgId: org.id, email, password: OWNER_PASSWORD }
}

/** Delete the org (cascades all its data) and the auth user (cascades profile). */
export async function destroyE2eWorkspace(workspace: Pick<E2eWorkspace, 'ownerId' | 'orgId'>): Promise<void> {
  const admin = createE2eAdminClient()
  await admin.from('organizations').delete().eq('id', workspace.orgId)
  await admin.auth.admin.deleteUser(workspace.ownerId)
}

/** Sweep any workspaces left behind by crashed runs (owners on the e2e domain). */
export async function sweepOrphanE2eWorkspaces(): Promise<void> {
  const admin = createE2eAdminClient()
  const { data } = await admin.auth.admin.listUsers({ perPage: 200 })
  for (const user of data?.users ?? []) {
    if (user.email?.endsWith(`@${E2E_LEAD_DOMAIN}`)) {
      await admin.auth.admin.deleteUser(user.id)
    }
  }
}

/** Persist / read the run's workspace ids so specs and teardown can find it. */
export function saveE2eWorkspace(workspace: E2eWorkspace): void {
  mkdirSync(dirname(WORKSPACE_PATH), { recursive: true })
  writeFileSync(WORKSPACE_PATH, JSON.stringify(workspace, null, 2))
}

export function readE2eWorkspace(): E2eWorkspace {
  return JSON.parse(readFileSync(WORKSPACE_PATH, 'utf8')) as E2eWorkspace
}

/** Remove the .auth artifacts written during the run. */
export function clearE2eAuthFiles(): void {
  const dir = dirname(STORAGE_STATE_PATH)
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
}
