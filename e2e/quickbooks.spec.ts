import { test, expect } from '@playwright/test'
import { admin, orgId, createClientRow, uniqueEmail, IS_REMOTE_TARGET, dateDaysAgo, runSweep } from './helpers/app'
import { createE2eAnonClient } from './helpers/db'
import { createE2eWorkspace, destroyE2eWorkspace } from './helpers/workspace'

// The QBO token-encryption key is read from process.env at call time. Set a
// deterministic test key before any encrypt/decrypt runs (seed encrypts, sync
// decrypts — same process, same key). Real runs supply it via env.
process.env.QUICKBOOKS_TOKEN_KEY ||= 'e2e-quickbooks-token-key-do-not-use-in-prod'

import { syncQuickbooksOrg } from '@/lib/quickbooks/sync'
import { encryptToken } from '@/lib/quickbooks/crypto'
import type { QboCustomer, QboFetcher, QboInvoice } from '@/lib/quickbooks/client'

// Fixture-based sync: no live Intuit, no network mocks — we inject a QboFetcher
// and seed the connection row directly, then exercise the same syncQuickbooksOrg
// the cron and "Sync now" call. Only ever run against the local demo server.
test.describe.configure({ mode: 'serial' })

const REALM = 'e2e-realm-9999'

let n = 0
const uid = (p: string) => `${p}-${++n}`

function fetcherFor(invoices: QboInvoice[], customers: QboCustomer[]): QboFetcher {
  return {
    fetchInvoices: async () => invoices,
    fetchCustomers: async () => customers,
  }
}

async function seedConnection() {
  const { error } = await admin.from('quickbooks_connections').upsert(
    {
      organization_id: orgId(),
      realm_id: REALM,
      access_token: encryptToken('e2e-access-token'),
      refresh_token: encryptToken('e2e-refresh-token'),
      token_expires_at: new Date(Date.now() + 3_600_000).toISOString(), // far future → no refresh
      status: 'active',
    },
    { onConflict: 'organization_id' }
  )
  if (error) throw new Error(`seedConnection failed: ${error.message}`)
}

async function invoiceByQboId(qboId: string) {
  const { data } = await admin
    .from('invoices')
    .select('*')
    .eq('organization_id', orgId())
    .eq('qbo_realm_id', REALM)
    .eq('qbo_id', qboId)
  return data ?? []
}

async function linkByCustomer(qboCustomerId: string) {
  const { data } = await admin
    .from('quickbooks_customer_links')
    .select('*')
    .eq('organization_id', orgId())
    .eq('realm_id', REALM)
    .eq('qbo_customer_id', qboCustomerId)
    .maybeSingle()
  return data
}

test.describe('QuickBooks read-only sync (item 9)', () => {
  // Must live at describe scope, not inside beforeAll — Playwright's conditional
  // skip only registers from a test body or a describe/beforeEach hook.
  test.skip(IS_REMOTE_TARGET, 'QBO sync specs mutate data — local demo server only')

  test.beforeAll(async () => {
    await seedConnection()
  })

  test('imports matched invoices and routes unmatched customers to review', async () => {
  const matchEmail = uniqueEmail('qbo-match')
  const client = await createClientRow({ email: matchEmail, company_name: `Matchable ${uid('co')}` })

  const custMatch = uid('cust-match')
  const custUnmatched = uid('cust-unmatched')
  const invMatched = uid('inv')
  const invUnmatched = uid('inv')

  const customers: QboCustomer[] = [
    { Id: custMatch, DisplayName: 'Anything', PrimaryEmailAddr: { Address: matchEmail } },
    { Id: custUnmatched, DisplayName: `Stranger ${uid('name')}`, PrimaryEmailAddr: { Address: uniqueEmail('nomatch') } },
  ]
  const invoices: QboInvoice[] = [
    { Id: invMatched, DocNumber: 'Q-100', TxnDate: dateDaysAgo(20), DueDate: dateDaysAgo(-10), TotalAmt: 500, Balance: 500, CustomerRef: { value: custMatch } },
    { Id: invUnmatched, DocNumber: 'Q-101', TxnDate: dateDaysAgo(20), DueDate: dateDaysAgo(-10), TotalAmt: 250, Balance: 250, CustomerRef: { value: custUnmatched } },
  ]

  const result = await syncQuickbooksOrg(admin, orgId(), { fetcher: fetcherFor(invoices, customers) })

  expect(result.connected).toBe(true)
  expect(result.imported).toBe(1)
  expect(result.pendingCustomers).toBeGreaterThanOrEqual(1)
  expect(result.skippedInvoices).toBeGreaterThanOrEqual(1)

  const imported = await invoiceByQboId(invMatched)
  expect(imported).toHaveLength(1)
  expect(imported[0].source).toBe('quickbooks')
  expect(imported[0].status).toBe('sent') // open → sent; engine derives overdue later
  expect(Number(imported[0].amount)).toBe(500)
  expect(imported[0].client_id).toBe(client.id)

  // Unmatched customer becomes a pending link; its invoice is NOT imported.
  const pending = await linkByCustomer(custUnmatched)
  expect(pending?.status).toBe('pending')
  expect(pending?.client_id).toBeNull()
  expect(await invoiceByQboId(invUnmatched)).toHaveLength(0)

  // Matched customer's link resolves to our client.
  const matchedLink = await linkByCustomer(custMatch)
  expect(matchedLink?.status).toBe('matched')
  expect(matchedLink?.client_id).toBe(client.id)
})

test('partial payment syncs down on re-sync', async () => {
  const email = uniqueEmail('qbo-partial')
  await createClientRow({ email, company_name: `Partial ${uid('co')}` })
  const cust = uid('cust')
  const inv = uid('inv')
  const customer: QboCustomer = { Id: cust, DisplayName: 'X', PrimaryEmailAddr: { Address: email } }

  // First sync: open invoice, nothing paid.
  await syncQuickbooksOrg(admin, orgId(), {
    fetcher: fetcherFor(
      [{ Id: inv, DocNumber: 'Q-200', TxnDate: dateDaysAgo(20), DueDate: dateDaysAgo(-5), TotalAmt: 1000, Balance: 1000, CustomerRef: { value: cust } }],
      [customer]
    ),
  })
  expect((await invoiceByQboId(inv))[0].status).toBe('sent')

  // Balance drops to 400 in QBO → partial payment of 600.
  await syncQuickbooksOrg(admin, orgId(), {
    fetcher: fetcherFor(
      [{ Id: inv, DocNumber: 'Q-200', TxnDate: dateDaysAgo(20), DueDate: dateDaysAgo(-5), TotalAmt: 1000, Balance: 400, CustomerRef: { value: cust } }],
      [customer]
    ),
  })

  const rows = await invoiceByQboId(inv)
  expect(rows).toHaveLength(1) // no duplicate
  expect(rows[0].status).toBe('partially_paid')
  expect(Number(rows[0].amount_paid)).toBe(600)
})

test('idempotent re-sync preserves user edits and derived overdue', async () => {
  const email = uniqueEmail('qbo-idem')
  await createClientRow({ email, company_name: `Idem ${uid('co')}` })
  const cust = uid('cust')
  const inv = uid('inv')
  const customer: QboCustomer = { Id: cust, DisplayName: 'Y', PrimaryEmailAddr: { Address: email } }
  // Open invoice, already PAST due so the engine will derive 'overdue'.
  const fetcher = fetcherFor(
    [{ Id: inv, DocNumber: 'Q-300', TxnDate: dateDaysAgo(40), DueDate: dateDaysAgo(15), TotalAmt: 800, Balance: 800, CustomerRef: { value: cust } }],
    [customer]
  )

  await syncQuickbooksOrg(admin, orgId(), { fetcher })
  const importedId = (await invoiceByQboId(inv))[0].id

  // Engine derives overdue from the past due date (source-agnostic).
  await runSweep()
  expect((await invoiceByQboId(inv))[0].status).toBe('overdue')

  // Simulate the user editing Duebird-side fields the sync must never clobber.
  await admin
    .from('invoices')
    .update({ priority: 'critical', priority_manual: true, notes: 'call the CFO', payment_link: 'https://pay.example/x' })
    .eq('id', importedId)

  // Re-sync twice — the open invoice's status/priority/notes must all survive.
  await syncQuickbooksOrg(admin, orgId(), { fetcher })
  await syncQuickbooksOrg(admin, orgId(), { fetcher })

  const rows = await invoiceByQboId(inv)
  expect(rows).toHaveLength(1) // no duplicate row
  expect(rows[0].status).toBe('overdue') // derived status NOT reset to 'sent'
  expect(rows[0].priority).toBe('critical') // user priority preserved
  expect(rows[0].priority_manual).toBe(true)
  expect(rows[0].notes).toBe('call the CFO')
  expect(rows[0].payment_link).toBe('https://pay.example/x')
})

test('a second workspace cannot read this one’s QuickBooks data (cross-tenant RLS)', async () => {
  // Seed QBO data owned by the run's org (admin bypasses RLS).
  const email = uniqueEmail('qbo-rls')
  await createClientRow({ email, company_name: `RLS ${uid('co')}` })
  const cust = uid('cust')
  const inv = uid('inv')
  await syncQuickbooksOrg(admin, orgId(), {
    fetcher: fetcherFor(
      [{ Id: inv, DocNumber: 'Q-RLS', TxnDate: dateDaysAgo(10), DueDate: dateDaysAgo(-5), TotalAmt: 700, Balance: 700, CustomerRef: { value: cust } }],
      [{ Id: cust, DisplayName: 'X', PrimaryEmailAddr: { Address: email } }]
    ),
  })
  expect(await invoiceByQboId(inv)).toHaveLength(1) // sanity: admin sees it

  // A different tenant, signed in under RLS, must see none of it.
  const other = await createE2eWorkspace(`rls-${Date.now()}`)
  const anon = createE2eAnonClient()
  try {
    const { error: signInError } = await anon.auth.signInWithPassword({ email: other.email, password: other.password })
    expect(signInError).toBeNull()

    expect((await anon.from('quickbooks_connections').select('*')).data ?? []).toHaveLength(0)
    expect((await anon.from('quickbooks_customer_links').select('*')).data ?? []).toHaveLength(0)
    expect((await anon.from('invoices').select('*').eq('qbo_realm_id', REALM)).data ?? []).toHaveLength(0)
  } finally {
    await anon.auth.signOut()
    await destroyE2eWorkspace(other)
  }
})
})
