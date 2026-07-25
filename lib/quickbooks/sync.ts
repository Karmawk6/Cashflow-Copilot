import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { getFreshAccessToken } from './connection'
import { createQboClient, type QboCustomer, type QboFetcher } from './client'
import { isTerminalQboStatus, mapQboInvoice } from './mapping'

export interface QboSyncResult {
  connected: boolean
  imported: number // new invoices inserted
  updated: number // existing imported invoices refreshed
  pendingCustomers: number // unmatched customers awaiting review
  skippedInvoices: number // invoices whose customer isn't matched yet
}

const EMPTY: QboSyncResult = {
  connected: false,
  imported: 0,
  updated: 0,
  pendingCustomers: 0,
  skippedInvoices: 0,
}

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
const displayNameOf = (c: QboCustomer | undefined) => c?.DisplayName || c?.CompanyName || null
const emailOf = (c: QboCustomer | undefined) => c?.PrimaryEmailAddr?.Address ?? null

/**
 * The per-org QuickBooks sync: import invoices one-way from QBO. Sweep-style
 * (no next/* imports) so it's callable from the daily cron (service-role, all
 * enabled orgs), the on-demand "Sync now" action, and tests (fixture fetcher +
 * seeded connection) alike.
 *
 * Customers are auto-matched to Duebird clients by email then exact name;
 * unmatched ones become 'pending' customer links for the review screen — never
 * auto-created. Only invoices whose customer is matched are imported. Imports
 * are reconciled idempotently on (org, realm, qbo_id): insert-if-absent, else
 * update ONLY the QBO-owned columns (amount/amount_paid/due_date/currency, and
 * status only for terminal QBO states) — priority/payment_link/notes and the
 * engine's sent<->overdue derivation are never touched.
 */
export async function syncQuickbooksOrg(
  supabase: SupabaseClient<Database>,
  orgId: string,
  opts: { fetcher?: QboFetcher } = {}
): Promise<QboSyncResult> {
  const { data: connection } = await supabase
    .from('quickbooks_connections')
    .select('*')
    .eq('organization_id', orgId)
    .maybeSingle()
  if (!connection) return EMPTY

  const realm = connection.realm_id
  const accessToken = await getFreshAccessToken(supabase, connection)
  const fetcher = opts.fetcher ?? createQboClient()

  const [qboInvoices, qboCustomers] = await Promise.all([
    fetcher.fetchInvoices(realm, accessToken),
    fetcher.fetchCustomers(realm, accessToken),
  ])
  const customerById = new Map(qboCustomers.map((c) => [c.Id, c]))

  // ---- Reconcile customer links for every customer referenced by an invoice --
  const referencedCustomerIds = new Set(
    qboInvoices.map((i) => i.CustomerRef?.value).filter((v): v is string => Boolean(v))
  )

  const { data: existingLinks } = await supabase
    .from('quickbooks_customer_links')
    .select('*')
    .eq('organization_id', orgId)
    .eq('realm_id', realm)
  const linkByCustomer = new Map((existingLinks ?? []).map((l) => [l.qbo_customer_id, l]))

  const { data: clients } = await supabase
    .from('clients')
    .select('id, email, company_name')
    .eq('organization_id', orgId)
  const clientByEmail = new Map<string, string>()
  const clientByName = new Map<string, string>()
  for (const c of clients ?? []) {
    if (c.email) clientByEmail.set(norm(c.email), c.id)
    clientByName.set(norm(c.company_name), c.id)
  }

  const matchedClient = new Map<string, string>() // qbo_customer_id -> client_id
  let pendingCustomers = 0

  for (const custId of referencedCustomerIds) {
    const qboCust = customerById.get(custId)
    const displayName = displayNameOf(qboCust)
    const email = emailOf(qboCust)
    const existing = linkByCustomer.get(custId)

    if (existing) {
      if (existing.status === 'matched' && existing.client_id) {
        matchedClient.set(custId, existing.client_id)
      } else if (existing.status !== 'ignored') {
        pendingCustomers++
      }
      // Keep the denormalized QBO name/email fresh for the review screen.
      if (existing.qbo_display_name !== displayName || existing.qbo_email !== email) {
        await supabase
          .from('quickbooks_customer_links')
          .update({ qbo_display_name: displayName, qbo_email: email })
          .eq('id', existing.id)
      }
      continue
    }

    // No link yet — auto-match by email, then exact name (case-insensitive).
    const clientId =
      (email ? clientByEmail.get(norm(email)) : undefined) ??
      (displayName ? clientByName.get(norm(displayName)) : undefined) ??
      null

    await supabase.from('quickbooks_customer_links').insert({
      organization_id: orgId,
      realm_id: realm,
      qbo_customer_id: custId,
      qbo_display_name: displayName,
      qbo_email: email,
      client_id: clientId,
      status: clientId ? 'matched' : 'pending',
    })
    if (clientId) matchedClient.set(custId, clientId)
    else pendingCustomers++
  }

  // ---- Reconcile invoices whose customer is matched -------------------------
  const today = new Date().toISOString().slice(0, 10)
  let imported = 0
  let updated = 0
  let skippedInvoices = 0

  for (const raw of qboInvoices) {
    const mapped = mapQboInvoice(raw)
    const clientId = mapped.qbo_customer_id ? matchedClient.get(mapped.qbo_customer_id) : undefined
    if (!clientId) {
      skippedInvoices++
      continue
    }

    const { data: existing } = await supabase
      .from('invoices')
      .select('id')
      .eq('organization_id', orgId)
      .eq('qbo_realm_id', realm)
      .eq('qbo_id', mapped.qbo_id)
      .maybeSingle()

    if (!existing) {
      await supabase.from('invoices').insert({
        organization_id: orgId,
        client_id: clientId,
        invoice_number: mapped.invoice_number,
        amount: mapped.amount,
        amount_paid: mapped.amount_paid,
        currency: mapped.currency,
        issue_date: mapped.issue_date ?? today,
        due_date: mapped.due_date ?? mapped.issue_date ?? today,
        status: mapped.status,
        source: 'quickbooks',
        qbo_id: mapped.qbo_id,
        qbo_realm_id: realm,
      })
      imported++
    } else {
      // Update ONLY QBO-owned columns. status is written solely for terminal QBO
      // states; open ('sent') is left to the engine's sent<->overdue derivation.
      // priority / payment_link / notes are never touched, so user edits survive.
      const patch: Database['public']['Tables']['invoices']['Update'] = {
        amount: mapped.amount,
        amount_paid: mapped.amount_paid,
        due_date: mapped.due_date ?? mapped.issue_date ?? today,
        currency: mapped.currency,
      }
      if (isTerminalQboStatus(mapped.status)) patch.status = mapped.status
      await supabase.from('invoices').update(patch).eq('id', existing.id)
      updated++
    }
  }

  await supabase
    .from('quickbooks_connections')
    .update({ last_synced_at: new Date().toISOString() })
    .eq('id', connection.id)

  return { connected: true, imported, updated, pendingCustomers, skippedInvoices }
}
