import type { InvoiceStatus } from '@/types/database'
import type { QboInvoice } from './client'

export interface MappedQboInvoice {
  qbo_id: string
  qbo_customer_id: string | null
  invoice_number: string
  amount: number
  amount_paid: number
  currency: string
  issue_date: string | null
  due_date: string | null
  status: InvoiceStatus
}

/**
 * paid / partially_paid / cancelled are owned outright by QBO and written down
 * on every sync. 'sent' means "open" — we set it on first import and then leave
 * the sent<->overdue axis to the follow-up engine (isPastDue derives overdue
 * from due_date), so a re-sync of an open invoice must NOT rewrite status.
 */
export function isTerminalQboStatus(status: InvoiceStatus): boolean {
  return status === 'paid' || status === 'partially_paid' || status === 'cancelled'
}

// A QBO void zeroes the invoice out and notes "Voided"; hard deletions arrive via
// the Change Data Capture feed. Exact detection is confirmed against Intuit's API
// during live sandbox testing; this heuristic is deliberately conservative.
function looksVoided(inv: QboInvoice): boolean {
  return (inv.TotalAmt ?? 0) === 0 && /voided/i.test(inv.PrivateNote ?? '')
}

export function mapQboInvoice(inv: QboInvoice): MappedQboInvoice {
  const total = inv.TotalAmt ?? 0
  const balance = inv.Balance ?? total

  let status: InvoiceStatus
  let amountPaid = 0
  if (looksVoided(inv)) {
    status = 'cancelled'
  } else if (total > 0 && balance <= 0) {
    status = 'paid'
    amountPaid = total
  } else if (balance > 0 && balance < total) {
    status = 'partially_paid'
    amountPaid = total - balance
  } else {
    // Nothing paid (balance === total, or a $0 invoice) — open. The engine
    // derives overdue from due_date.
    status = 'sent'
  }

  return {
    qbo_id: inv.Id,
    qbo_customer_id: inv.CustomerRef?.value ?? null,
    invoice_number: inv.DocNumber || inv.Id,
    amount: total,
    amount_paid: amountPaid,
    currency: inv.CurrencyRef?.value || 'USD',
    issue_date: inv.TxnDate ?? null,
    due_date: inv.DueDate ?? null,
    status,
  }
}
