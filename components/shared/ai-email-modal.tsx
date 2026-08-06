'use client'

import { Sparkles } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { EmailDraftPanel } from '@/components/shared/email-draft-panel'
import type { EmailContext, Priority } from '@/types/database'

interface AiEmailModalProps {
  open: boolean
  onClose: () => void
  context: EmailContext
  /** Advisory: days since this client was last emailed (contact-frequency). */
  heldDaysAgo?: number
  /** Priority of the underlying item — drives the relationship-aware warning. */
  priority?: Priority
  /** Good-payer info for the client, or null when not a good payer. */
  goodPayer?: { onTimeStreak: number } | null
}

/**
 * The follow-up "Draft email" modal. A thin Dialog shell around the shared
 * EmailDraftPanel, launched from a follow-up item with the client + invoice/
 * proposal already attached. The compose flow (Inbox) reuses the same panel with
 * a client picker instead. Radix unmounts DialogContent on close, so the panel's
 * draft state resets on each open.
 */
export function AiEmailModal({ open, onClose, context, heldDaysAgo, priority, goodPayer }: AiEmailModalProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            Draft Email
          </DialogTitle>
          <DialogDescription>
            Draft a follow-up for {context.clientName} from a saved template, write it yourself, or use AI
          </DialogDescription>
        </DialogHeader>

        <EmailDraftPanel
          context={context}
          allowedSources={['template', 'blank', 'ai']}
          defaultSource="template"
          heldDaysAgo={heldDaysAgo}
          priority={priority}
          goodPayer={goodPayer}
          onSent={onClose}
          onCancel={onClose}
        />
      </DialogContent>
    </Dialog>
  )
}
