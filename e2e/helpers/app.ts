import { createE2eAdminClient } from './db'
import { readE2eWorkspace, type E2eWorkspace } from './workspace'
import { sweepOrg } from '@/lib/follow-up-engine/sweep'
import type { ActivityType } from '@/types/database'

// Shared utilities for the authenticated specs. Everything is scoped to the
// run's throwaway org and uses the service-role admin client so tests can seed
// rows and inspect results directly, bypassing RLS. The whole org is deleted in
// global teardown, so per-spec cleanup is about avoiding cross-spec
// interference, not hygiene.
//
// NOTE: the workspace file is written by the setup project, which runs AFTER
// Playwright imports every spec during collection. So the workspace read must
// stay lazy — never read it at module top level.

export const admin = createE2eAdminClient()

let cachedWorkspace: E2eWorkspace | null = null
function workspace(): E2eWorkspace {
  if (!cachedWorkspace) cachedWorkspace = readE2eWorkspace()
  return cachedWorkspace
}
export function orgId(): string {
  return workspace().orgId
}
export function ownerId(): string {
  return workspace().ownerId
}

/**
 * These specs mutate app data and exercise the send path — only ever run them
 * against the local demo-mode server, never a real deployment. Specs guard with
 * `test.skip(IS_REMOTE_TARGET, ...)`.
 */
export const IS_REMOTE_TARGET = Boolean(
  process.env.E2E_BASE_URL &&
    !process.env.E2E_BASE_URL.includes('localhost') &&
    !process.env.E2E_BASE_URL.includes('127.0.0.1')
)

/** YYYY-MM-DD for `n` days before now (negative n = future). */
export function dateDaysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().split('T')[0]
}

export function isoDaysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString()
}

let seq = 0
const runTag = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
/** Unique client email on the e2e domain (guaranteed distinct per call). */
export function uniqueEmail(prefix = 'client'): string {
  seq += 1
  return `e2e-${prefix}-${runTag}-${seq}@duebird-e2e.invalid`
}

export async function setOrgSetting(patch: { min_days_between_contacts?: number }) {
  const { error } = await admin.from('organizations').update(patch).eq('id', orgId())
  if (error) throw new Error(`setOrgSetting failed: ${error.message}`)
}

export async function createClientRow(overrides: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from('clients')
    .insert({
      organization_id: orgId(),
      company_name: 'Acme Co',
      contact_name: 'Pat Client',
      email: uniqueEmail(),
      status: 'active',
      ...overrides,
    })
    .select('*')
    .single()
  if (error || !data) throw new Error(`createClientRow failed: ${error?.message}`)
  return data
}

export async function createInvoiceRow(clientId: string, overrides: Record<string, unknown> = {}) {
  const { data, error } = await admin
    .from('invoices')
    .insert({
      organization_id: orgId(),
      client_id: clientId,
      invoice_number: `E2E-${seq}-${Math.random().toString(36).slice(2, 6)}`,
      amount: 1000,
      amount_paid: 0,
      currency: 'USD',
      issue_date: dateDaysAgo(30),
      due_date: dateDaysAgo(10),
      status: 'sent',
      ...overrides,
    })
    .select('*')
    .single()
  if (error || !data) throw new Error(`createInvoiceRow failed: ${error?.message}`)
  return data
}

/** Run the per-org sweep exactly as the cron would (this org only). */
export function runSweep() {
  return sweepOrg(admin, orgId())
}

export async function pendingFollowUps(filter: { clientId?: string; invoiceId?: string } = {}) {
  let q = admin
    .from('follow_up_events')
    .select('*')
    .eq('organization_id', orgId())
    .eq('status', 'pending')
  if (filter.clientId) q = q.eq('client_id', filter.clientId)
  if (filter.invoiceId) q = q.eq('invoice_id', filter.invoiceId)
  const { data, error } = await q
  if (error) throw new Error(`pendingFollowUps failed: ${error.message}`)
  return data ?? []
}

export async function followUpsForInvoice(invoiceId: string) {
  const { data, error } = await admin
    .from('follow_up_events')
    .select('*')
    .eq('organization_id', orgId())
    .eq('invoice_id', invoiceId)
  if (error) throw new Error(`followUpsForInvoice failed: ${error.message}`)
  return data ?? []
}

export async function emailActivities(toEmail: string) {
  const { data, error } = await admin
    .from('activities')
    .select('*')
    .eq('organization_id', orgId())
    .eq('type', 'email_sent')
    .order('created_at', { ascending: false })
  if (error) throw new Error(`emailActivities failed: ${error.message}`)
  return (data ?? []).filter((a) => {
    const meta = a.metadata as { to?: string } | null
    return meta?.to === toEmail
  })
}

export async function activitiesByType(type: ActivityType, entityId?: string) {
  let q = admin.from('activities').select('*').eq('organization_id', orgId()).eq('type', type)
  if (entityId) q = q.eq('entity_id', entityId)
  const { data, error } = await q
  if (error) throw new Error(`activitiesByType failed: ${error.message}`)
  return data ?? []
}
