'use server'

import { getOrgContext } from '@/lib/supabase/guards'

/** A client's invoice as offered in the compose flow's invoice picker. */
export interface ComposeInvoiceOption {
  id: string
  invoice_number: string
  amount: number
  amount_paid: number
  currency: string
  due_date: string
  payment_link: string | null
  status: string
  title: string | null
}

/**
 * Invoices for a client that a user might email about — everything except paid
 * and cancelled (so drafts and sent invoices show up for a "new invoice" notice,
 * and any unpaid one for a reminder). Org-scoped; returns [] when not onboarded
 * or on error, so the picker degrades to "no invoices" rather than throwing.
 */
export async function listOpenInvoicesForClient(clientId: string): Promise<ComposeInvoiceOption[]> {
  const { supabase, org } = await getOrgContext()
  if (!org || !clientId) return []

  const { data } = await supabase
    .from('invoices')
    .select('id, invoice_number, amount, amount_paid, currency, due_date, payment_link, status, title')
    .eq('organization_id', org.id)
    .eq('client_id', clientId)
    .order('due_date', { ascending: true })

  return (data ?? []).filter((i) => i.status !== 'paid' && i.status !== 'cancelled')
}
