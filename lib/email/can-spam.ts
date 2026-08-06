import type { EmailTemplateType } from '@/types/database'

// =============================================================================
// CAN-SPAM CLASSIFICATION
// Proposal nudges, ghosted-lead check-ins, and freeform "Other" (general)
// compose emails are commercial email and need CAN-SPAM treatment (physical
// address + unsubscribe). 'general' is gated conservatively because its content
// is user-authored and can't be classified. Everything else here — invoice
// reminders (incl. second/final), new-invoice notices, and pre-due payment
// heads-ups — is transactional/relationship content and does not.
//
// This is a COMPLIANCE AID that trusts the sender (a workspace owner emailing
// their own clients through their own account), NOT a security boundary — the
// email `type` originates client-side. Don't treat it as one.
// =============================================================================

const COMMERCIAL_TYPES: readonly EmailTemplateType[] = ['proposal_followup', 'ghosted_checkin', 'general']

export function isCommercialEmail(type: EmailTemplateType | undefined | null): boolean {
  return type != null && COMMERCIAL_TYPES.includes(type)
}

/**
 * The footer appended (server-side) to outbound client email. The physical
 * mailing address goes on everything when it's set — it costs nothing and looks
 * professional. The unsubscribe line is added only for commercial email.
 * Returns '' when there's nothing to add.
 */
export function buildEmailFooter({
  businessAddress,
  unsubscribeUrl,
}: {
  businessAddress: string | null | undefined
  /** Present only for commercial email; omit for transactional. */
  unsubscribeUrl?: string
}): string {
  const parts: string[] = []
  const address = businessAddress?.trim()
  if (address) parts.push(address)
  if (unsubscribeUrl) {
    parts.push(`Prefer not to get these? Unsubscribe: ${unsubscribeUrl}`)
  }
  if (parts.length === 0) return ''
  // A visible divider so the footer reads as metadata, not part of the message.
  return `\n\n—\n${parts.join('\n')}`
}
