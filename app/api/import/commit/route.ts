import { NextResponse } from 'next/server'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { jsonError } from '@/lib/api/http'
import { normalizeCompany, parseAmount } from '@/lib/import/clean'
import { parseDateValue } from '@/lib/import/dates'
import { statusConfig } from '@/lib/import/headers'
import { INSERT_CHUNK, MAX_ROWS } from '@/lib/import/limits'
import type { ImportType } from '@/lib/import/types'

export const runtime = 'nodejs'
export const maxDuration = 60

type Row = Record<string, string>

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

function pickStatus(type: ImportType, raw: string | undefined): string {
  const { allowed, fallback } = statusConfig(type)
  return raw && allowed.includes(raw) ? raw : fallback
}

// Commit approved, already-cleaned rows. The client sends them in chunks (see
// COMMIT_CHUNK) and sums the per-chunk results. This route re-validates
// defensively (a client can't smuggle in bad data), resolves clients via a
// single batched name→id map (kills the old N+1), and inserts in batches.
export async function POST(request: Request) {
  const user = await getUser()
  if (!user) return jsonError('Unauthorized', 401)
  const org = await getOrganization()
  if (!org) return jsonError('No organization', 400)

  const body = (await request.json().catch(() => null)) as {
    type?: ImportType
    rows?: Row[]
  } | null

  const type = body?.type
  const rows = body?.rows
  if (!type || !['clients', 'invoices', 'proposals'].includes(type) || !Array.isArray(rows)) {
    return jsonError('Missing type or rows', 400)
  }
  if (rows.length > MAX_ROWS) return jsonError(`Too many rows (max ${MAX_ROWS})`, 413)

  const supabase = await createClient()

  // One batched client lookup for invoices/proposals (name → id).
  let nameToId: Map<string, string> | null = null
  if (type !== 'clients') {
    const { data: clients } = await supabase
      .from('clients')
      .select('id, company_name')
      .eq('organization_id', org.id)
    nameToId = new Map()
    for (const c of clients ?? []) {
      const k = normalizeCompany(c.company_name)
      if (!nameToId.has(k)) nameToId.set(k, c.id)
    }
  }

  const today = new Date().toISOString().split('T')[0]
  const payloads: Record<string, unknown>[] = []
  let skipped = 0
  const errors: string[] = []
  const note = (msg: string) => {
    if (errors.length < 5 && !errors.includes(msg)) errors.push(msg)
  }

  for (const row of rows) {
    if (type === 'clients') {
      const company = (row.company_name ?? '').trim()
      if (!company) {
        skipped++
        note('A row was missing a company name')
        continue
      }
      payloads.push({
        organization_id: org.id,
        company_name: company,
        contact_name: row.contact_name || null,
        email: row.email || null,
        phone: row.phone || null,
        website: row.website || null,
        status: pickStatus('clients', row.status),
        notes: row.notes || null,
      })
      continue
    }

    // invoices / proposals share client resolution
    const company = (row.company_name ?? '').trim()
    const clientId = company ? nameToId!.get(normalizeCompany(company)) : undefined
    if (!clientId) {
      skipped++
      note(`No client named "${company}" — add it first`)
      continue
    }
    const amount = parseAmount(row.amount)

    if (type === 'invoices') {
      const dueDate = parseDateValue(row.due_date ?? '')
      if (!row.invoice_number || amount == null || !dueDate) {
        skipped++
        note('A row was missing an invoice number, amount, or due date')
        continue
      }
      payloads.push({
        organization_id: org.id,
        client_id: clientId,
        invoice_number: row.invoice_number,
        title: row.title || null,
        amount,
        amount_paid: parseAmount(row.amount_paid) ?? 0,
        issue_date: parseDateValue(row.issue_date ?? '') || today,
        due_date: dueDate,
        status: pickStatus('invoices', row.status),
        notes: row.notes || null,
      })
    } else {
      // proposals
      if (!row.title || amount == null) {
        skipped++
        note('A row was missing a title or amount')
        continue
      }
      payloads.push({
        organization_id: org.id,
        client_id: clientId,
        title: row.title,
        proposal_number: row.proposal_number || null,
        amount,
        sent_date: parseDateValue(row.sent_date ?? '') || null,
        expiration_date: parseDateValue(row.expiration_date ?? '') || null,
        status: pickStatus('proposals', row.status),
        notes: row.notes || null,
      })
    }
  }

  let imported = 0
  let failed = 0
  for (const batch of chunk(payloads, INSERT_CHUNK)) {
    const { error } = await supabase.from(type).insert(batch)
    if (!error) {
      imported += batch.length
      continue
    }
    // A batch failed as a unit — retry row-by-row to salvage the good ones and
    // surface the real DB error only for the offending rows.
    for (const item of batch) {
      const { error: rowErr } = await supabase.from(type).insert(item)
      if (rowErr) {
        failed++
        note(rowErr.message)
      } else {
        imported++
      }
    }
  }

  return NextResponse.json({ imported, skipped, failed, errors })
}
