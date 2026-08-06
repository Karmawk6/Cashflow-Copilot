'use client'

import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { EmailDraftPanel, type DraftSource } from '@/components/shared/email-draft-panel'
import { listOpenInvoicesForClient, type ComposeInvoiceOption } from '@/lib/actions/compose'
import { formatCurrency } from '@/lib/utils'
import type { EmailContext, EmailTemplateType } from '@/types/database'

/** Minimal client shape the picker needs — passed down from the Inbox server page. */
export interface ComposeClient {
  id: string
  company_name: string
  contact_name: string | null
  email: string | null
  marketing_opted_out: boolean
  do_not_chase: boolean
}

type Reason = 'reminder' | 'new_invoice' | 'other'

const REASONS: { value: Reason; label: string }[] = [
  { value: 'reminder', label: 'Payment reminder' },
  { value: 'new_invoice', label: 'New invoice' },
  { value: 'other', label: 'Other' },
]

const REASON_TYPE: Record<Reason, EmailTemplateType> = {
  reminder: 'invoice_reminder',
  new_invoice: 'new_invoice',
  other: 'general',
}

// Which drafting methods each reason offers. Reminders have saved templates;
// new-invoice notices and freeform "Other" emails don't, so AI/write-it-yourself
// only. `default` is the method pre-selected.
const REASON_SOURCES: Record<Reason, { allowed: DraftSource[]; default: DraftSource }> = {
  reminder: { allowed: ['template', 'blank', 'ai'], default: 'template' },
  new_invoice: { allowed: ['ai', 'blank'], default: 'ai' },
  other: { allowed: ['ai', 'blank'], default: 'ai' },
}

interface ComposeEmailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  clients: ComposeClient[]
}

export function ComposeEmailDialog({ open, onOpenChange, clients }: ComposeEmailDialogProps) {
  const [step, setStep] = useState<'config' | 'draft'>('config')
  const [clientId, setClientId] = useState('')
  const [reason, setReason] = useState<Reason | ''>('')
  const [invoiceId, setInvoiceId] = useState('')
  const [invoices, setInvoices] = useState<ComposeInvoiceOption[]>([])
  const [loadingInvoices, setLoadingInvoices] = useState(false)

  const client = clients.find((c) => c.id === clientId)
  const hasEmailClients = clients.some((c) => c.email)

  // Fresh slate every time the dialog opens.
  useEffect(() => {
    if (open) {
      setStep('config')
      setClientId('')
      setReason('')
      setInvoiceId('')
      setInvoices([])
    }
  }, [open])

  // Load the chosen client's invoices for the reminder / new-invoice pickers.
  useEffect(() => {
    if (!clientId) {
      setInvoices([])
      setInvoiceId('')
      return
    }
    let active = true
    setLoadingInvoices(true)
    listOpenInvoicesForClient(clientId)
      .then((rows) => {
        if (active) setInvoices(rows)
      })
      .finally(() => {
        if (active) setLoadingInvoices(false)
      })
    return () => {
      active = false
    }
  }, [clientId])

  const onReasonChange = (r: Reason) => {
    setReason(r)
    setInvoiceId('')
  }

  const selectedInvoice = invoices.find((i) => i.id === invoiceId)

  const canContinue =
    !!client?.email && !!reason && (reason !== 'new_invoice' || !!invoiceId)

  const reasonLabel = reason ? REASONS.find((r) => r.value === reason)!.label : ''

  const context: EmailContext | null =
    client && reason
      ? {
          type: REASON_TYPE[reason],
          clientName: client.company_name,
          contactName: client.contact_name,
          clientEmail: client.email,
          clientId: client.id,
          invoiceId: selectedInvoice?.id,
          invoiceNumber: selectedInvoice?.invoice_number,
          amount: selectedInvoice ? selectedInvoice.amount - selectedInvoice.amount_paid : undefined,
          currency: selectedInvoice?.currency,
          dueDate: selectedInvoice?.due_date,
          paymentLink: selectedInvoice?.payment_link,
        }
      : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Draft email
          </DialogTitle>
          <DialogDescription>
            {step === 'config'
              ? 'Send an email to one of your clients — a payment reminder, a new invoice, or anything else.'
              : `To ${client?.company_name} · ${reasonLabel}${selectedInvoice ? ` · #${selectedInvoice.invoice_number}` : ''}`}
          </DialogDescription>
        </DialogHeader>

        {step === 'config' ? (
          <div className="space-y-4">
            {/* Who? */}
            <div className="space-y-1.5">
              <Label>Who is this for?</Label>
              {!hasEmailClients ? (
                <p className="text-sm text-muted-foreground">
                  None of your clients have an email address yet. Add one on a client to email them.
                </p>
              ) : (
                <Select value={clientId} onValueChange={setClientId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a client" />
                  </SelectTrigger>
                  <SelectContent>
                    {clients.map((c) => (
                      <SelectItem key={c.id} value={c.id} disabled={!c.email}>
                        {c.company_name}
                        {!c.email ? ' — no email on file' : ''}
                        {c.do_not_chase ? ' (do-not-chase)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {/* Regarding? — revealed once a client is picked */}
            {client?.email && (
              <div className="space-y-1.5">
                <Label>What's it about?</Label>
                <div className="flex flex-wrap gap-2">
                  {REASONS.map((r) => (
                    <Button
                      key={r.value}
                      type="button"
                      size="sm"
                      variant={reason === r.value ? 'default' : 'outline'}
                      onClick={() => onReasonChange(r.value)}
                    >
                      {r.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {/* Invoice picker for reminder / new invoice */}
            {client?.email && (reason === 'reminder' || reason === 'new_invoice') && (
              <div className="space-y-1.5">
                <Label>
                  {reason === 'new_invoice' ? 'Which invoice?' : 'About which invoice?'}{' '}
                  {reason === 'reminder' && <span className="font-normal text-muted-foreground">(optional)</span>}
                </Label>
                {loadingInvoices ? (
                  <p className="text-sm text-muted-foreground">Loading invoices…</p>
                ) : invoices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No open invoices for this client
                    {reason === 'new_invoice' ? ' — create one first, then come back.' : '.'}
                  </p>
                ) : (
                  <Select
                    value={invoiceId || (reason === 'reminder' ? 'none' : '')}
                    onValueChange={(v) => setInvoiceId(v === 'none' ? '' : v)}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select an invoice" />
                    </SelectTrigger>
                    <SelectContent>
                      {reason === 'reminder' && (
                        <SelectItem value="none">General reminder (no specific invoice)</SelectItem>
                      )}
                      {invoices.map((i) => (
                        <SelectItem key={i.id} value={i.id}>
                          #{i.invoice_number} — {formatCurrency(i.amount - i.amount_paid, i.currency)} · {i.status}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {/* CAN-SPAM heads-up for freeform email to an opted-out contact */}
            {reason === 'other' && client?.marketing_opted_out && (
              <p className="text-xs text-warning">
                {client.company_name} opted out of marketing email, so a general message will be blocked. You can still
                send them a payment reminder or a new invoice.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => setStep('draft')} disabled={!canContinue}>
                Continue
              </Button>
            </div>
          </div>
        ) : (
          context && (
            <EmailDraftPanel
              // Remount with a clean slate if the config behind it changes.
              key={`${clientId}-${reason}-${invoiceId}`}
              context={context}
              allowedSources={REASON_SOURCES[reason as Reason].allowed}
              defaultSource={REASON_SOURCES[reason as Reason].default}
              onSent={() => onOpenChange(false)}
              onCancel={() => setStep('config')}
              cancelLabel="Back"
            />
          )
        )}
      </DialogContent>
    </Dialog>
  )
}
