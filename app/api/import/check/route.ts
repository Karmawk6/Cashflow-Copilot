import { NextResponse } from 'next/server'
import { createClient, getOrganization, getUser } from '@/lib/supabase/server'
import { jsonError } from '@/lib/api/http'
import { dedupKey, normalizeCompany } from '@/lib/import/clean'
import { MAX_ROWS } from '@/lib/import/limits'
import type { DedupCandidate, ImportType, ServerCheck } from '@/lib/import/types'

export const runtime = 'nodejs'
export const maxDuration = 60

// Pre-commit check for the preview: does each candidate's company match an
// existing client, and (invoices only) does it duplicate an invoice already in
// the org? Uses the RLS request-scoped client so org scoping stays
// policy-enforced. One query per table — no N+1.
export async function POST(request: Request) {
  const user = await getUser()
  if (!user) return jsonError('Unauthorized', 401)
  const org = await getOrganization()
  if (!org) return jsonError('No organization', 400)

  const body = (await request.json().catch(() => null)) as {
    type?: ImportType
    candidates?: DedupCandidate[]
  } | null

  const type = body?.type
  const candidates = body?.candidates
  if (!type || !['invoices', 'proposals'].includes(type) || !Array.isArray(candidates)) {
    return jsonError('Missing type or candidates', 400)
  }
  if (candidates.length > MAX_ROWS) return jsonError('Too many rows', 413)

  const supabase = await createClient()

  const { data: clients } = await supabase
    .from('clients')
    .select('id, company_name')
    .eq('organization_id', org.id)

  const nameKeys = new Set<string>()
  const idToName = new Map<string, string>()
  for (const c of clients ?? []) {
    nameKeys.add(normalizeCompany(c.company_name))
    idToName.set(c.id, c.company_name)
  }

  const existingKeys = new Set<string>()
  if (type === 'invoices') {
    const { data: invoices } = await supabase
      .from('invoices')
      .select('client_id, amount, due_date')
      .eq('organization_id', org.id)
    for (const inv of invoices ?? []) {
      const name = idToName.get(inv.client_id)
      if (!name || !inv.due_date) continue
      existingKeys.add(dedupKey(name, Number(inv.amount), inv.due_date))
    }
  }

  const checks: ServerCheck[] = candidates.map((c) => {
    const clientFound = nameKeys.has(normalizeCompany(c.company ?? ''))
    const duplicate =
      type === 'invoices' && clientFound && c.dueDate
        ? existingKeys.has(dedupKey(c.company, Number(c.amount) || 0, c.dueDate))
        : false
    return { clientFound, duplicate }
  })

  return NextResponse.json({ checks })
}
