import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

// Relationship-aware tone warning (item 8). Heuristic, no ML: a "good payer"
// has 3+ paid invoices AND their last 3 were each paid within 5 days of the due
// date. A null paid_at (a legacy row the backfill couldn't resolve) breaks the
// streak — a false negative is safe (the warning just doesn't fire).

const ON_TIME_GRACE_DAYS = 5
const MIN_PAID_INVOICES = 3

export interface GoodPayerInfo {
  isGoodPayer: boolean
  onTimeStreak: number
}

interface PaidInvoice {
  due_date: string
  paid_at: string | null
}

function paidOnTime(invoice: PaidInvoice): boolean {
  if (!invoice.paid_at) return false
  const dueCutoff = new Date(`${invoice.due_date}T00:00:00Z`).getTime() + ON_TIME_GRACE_DAYS * 86_400_000
  return new Date(invoice.paid_at).getTime() <= dueCutoff
}

export function computeGoodPayer(paid: PaidInvoice[]): GoodPayerInfo {
  // Most recently paid first; nulls sort last so they can't masquerade as fresh.
  const ordered = [...paid].sort((a, b) => {
    const at = a.paid_at ? new Date(a.paid_at).getTime() : 0
    const bt = b.paid_at ? new Date(b.paid_at).getTime() : 0
    return bt - at
  })

  let onTimeStreak = 0
  for (const invoice of ordered) {
    if (paidOnTime(invoice)) onTimeStreak++
    else break
  }

  return {
    isGoodPayer: paid.length >= MIN_PAID_INVOICES && onTimeStreak >= MIN_PAID_INVOICES,
    onTimeStreak,
  }
}

/** One batched query → per-client good-payer info (avoids N+1 on the queue). */
export async function getGoodPayerByClient(
  supabase: SupabaseClient<Database>,
  orgId: string,
  clientIds: string[]
): Promise<Map<string, GoodPayerInfo>> {
  const result = new Map<string, GoodPayerInfo>()
  const ids = [...new Set(clientIds.filter(Boolean))]
  if (ids.length === 0) return result

  const { data } = await supabase
    .from('invoices')
    .select('client_id, due_date, paid_at')
    .eq('organization_id', orgId)
    .eq('status', 'paid')
    .in('client_id', ids)

  const byClient = new Map<string, PaidInvoice[]>()
  for (const row of data ?? []) {
    if (!row.client_id) continue
    const list = byClient.get(row.client_id) ?? []
    list.push({ due_date: row.due_date, paid_at: row.paid_at })
    byClient.set(row.client_id, list)
  }

  for (const [clientId, invoices] of byClient) {
    result.set(clientId, computeGoodPayer(invoices))
  }
  return result
}
